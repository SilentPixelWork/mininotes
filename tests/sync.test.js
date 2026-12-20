// End-to-end sync tests: the real syncWithGitHub against an in-memory GitHub (mocked fetch)
// and an in-memory db that applies the same records.js transitions db.js runs in IndexedDB.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as records from "../src/records.js";
import { syncWithGitHub } from "../src/github.js";

// ---------- in-memory db with the db.js API ----------
function createFakeDb() {
  const files = new Map();
  let config = { lastCommitSha: "", lastSyncedAt: null };
  const update = async (path, decide) => {
    const action = decide(files.has(path) ? structuredClone(files.get(path)) : null);
    if (action?.put) files.set(path, structuredClone(action.put));
    else if (action?.del) files.delete(path);
    return action?.put ?? null;
  };
  return {
    files,
    getConfig: async () => ({ ...config }),
    saveConfig: async (p) => (config = { ...config, ...p }),
    getAllFiles: async () => [...files.values()].map((f) => structuredClone(f)),
    getDirtyFiles: async () => [...files.values()].filter((f) => f.dirty).map((f) => structuredClone(f)),
    saveLocalFile: (path, content) => update(path, (cur) => records.localSave(cur, path, content)),
    deleteLocalFile: (path) => update(path, (cur) => records.localDelete(cur)),
    applyRemoteFile: (path, c, sha, exp) => update(path, (cur) => records.applyRemote(cur, exp, path, c, sha)),
    markPushedFile: (path, c, sha, exp) => update(path, (cur) => records.markPushed(cur, exp, path, c, sha)),
    markRemoteDeletedFile: (path, exp) => update(path, (cur) => records.markRemoteDeleted(cur, exp)),
  };
}

// ---------- in-memory GitHub (Git Data API subset) ----------
function createFakeGitHub(initial = {}) {
  let n = 0;
  const blobs = new Map(); // sha -> content
  const blobByContent = new Map();
  const trees = new Map(); // sha -> Map(path -> blobSha)
  const commits = new Map(); // sha -> treeSha
  const putBlob = (content) => {
    if (!blobByContent.has(content)) {
      const sha = `blob${++n}`;
      blobs.set(sha, content);
      blobByContent.set(content, sha);
    }
    return blobByContent.get(content);
  };
  const putTree = (map) => {
    const sha = `tree${++n}`;
    trees.set(sha, map);
    return sha;
  };
  const putCommit = (treeSha) => {
    const sha = `commit${++n}`;
    commits.set(sha, treeSha);
    return sha;
  };
  const gh = {
    head: putCommit(putTree(new Map(Object.entries(initial).map(([p, c]) => [p, putBlob(c)])))),
    truncated: false,
    hooks: { beforeBlobPost: null, beforeBlobGet: null },
    /** Simulate a push from Neovim. */
    commitRemote(changes) {
      const map = new Map(trees.get(commits.get(gh.head)));
      for (const [p, c] of Object.entries(changes)) {
        if (c === null) map.delete(p);
        else map.set(p, putBlob(c));
      }
      gh.head = putCommit(putTree(map));
    },
    contentAtHead(path) {
      const sha = trees.get(commits.get(gh.head)).get(path);
      return sha ? blobs.get(sha) : undefined;
    },
  };

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

  gh.fetch = async (url, { method = "GET", body } = {}) => {
    const path = new URL(url).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    const data = body ? JSON.parse(body) : null;
    let m;
    if (method === "GET" && path === "/git/ref/heads/main") return json({ object: { sha: gh.head } });
    if (method === "GET" && (m = path.match(/^\/git\/commits\/(.+)$/))) return json({ tree: { sha: commits.get(m[1]) } });
    if (method === "GET" && (m = path.match(/^\/git\/trees\/(.+)$/))) {
      const tree = [...trees.get(m[1])].map(([p, sha]) => ({ path: p, type: "blob", sha }));
      return json({ tree, truncated: gh.truncated });
    }
    if (method === "GET" && (m = path.match(/^\/git\/blobs\/(.+)$/))) {
      if (gh.hooks.beforeBlobGet) await gh.hooks.beforeBlobGet(m[1]);
      return json({ content: Buffer.from(blobs.get(m[1]), "utf8").toString("base64") });
    }
    if (method === "POST" && path === "/git/blobs") {
      if (gh.hooks.beforeBlobPost) await gh.hooks.beforeBlobPost(data.content);
      return json({ sha: putBlob(data.content) });
    }
    if (method === "POST" && path === "/git/trees") {
      const map = new Map(trees.get(data.base_tree));
      for (const e of data.tree) {
        if (e.sha === null) map.delete(e.path);
        else map.set(e.path, e.sha);
      }
      return json({ sha: putTree(map) });
    }
    if (method === "POST" && path === "/git/commits") return json({ sha: putCommit(data.tree) });
    if (method === "PATCH" && path === "/git/refs/heads/main") {
      gh.head = data.sha;
      return json({ object: { sha: data.sha } });
    }
    return json({ message: `unhandled ${method} ${path}` }, 500);
  };
  return gh;
}

const CFG = { owner: "o", repo: "r", branch: "main", token: "t" };
let db;
let gh;

async function sync(resolveConflict = async () => "abort") {
  globalThis.fetch = gh.fetch;
  return syncWithGitHub(CFG, db, { resolveConflict });
}

beforeEach(async () => {
  db = createFakeDb();
  gh = createFakeGitHub({ "a.md": "A1", "b.md": "B1" });
  await sync(); // initial pull
});

test("initial pull and push of a new file", async () => {
  assert.equal(db.files.get("a.md").content, "A1");
  await db.saveLocalFile("c.md", "C1");
  const res = await sync();
  assert.equal(res.pushed, 1);
  assert.equal(gh.contentAtHead("c.md"), "C1");
  assert.equal(db.files.get("c.md").dirty, false);
});

test("an edit made while the push is in flight is kept and stays dirty", async () => {
  await db.saveLocalFile("a.md", "A2");
  gh.hooks.beforeBlobPost = async () => {
    gh.hooks.beforeBlobPost = null;
    await db.saveLocalFile("a.md", "A3 typed during sync");
  };
  await sync();
  assert.equal(gh.contentAtHead("a.md"), "A2");
  const rec = db.files.get("a.md");
  assert.equal(rec.content, "A3 typed during sync");
  assert.equal(rec.dirty, true);
  assert.equal(rec.baseContent, "A2"); // rebased onto what is now on GitHub

  const res = await sync(async () => assert.fail("no conflict expected"));
  assert.equal(res.pushed, 1);
  assert.equal(gh.contentAtHead("a.md"), "A3 typed during sync");
  assert.equal(db.files.get("a.md").dirty, false);
});

test("an edit made while a pull is downloading is not overwritten; next sync asks", async () => {
  gh.commitRemote({ "a.md": "A-remote" });
  gh.hooks.beforeBlobGet = async () => {
    gh.hooks.beforeBlobGet = null;
    await db.saveLocalFile("a.md", "A-local");
  };
  await sync();
  assert.equal(db.files.get("a.md").content, "A-local");
  assert.equal(db.files.get("a.md").dirty, true);

  let asked = null;
  await sync(async (c) => {
    asked = c;
    return "remote";
  });
  assert.equal(asked.path, "a.md");
  assert.equal(asked.remoteContent, "A-remote");
  assert.equal(db.files.get("a.md").content, "A-remote");
});

test("a file recreated while its delete is being pushed is kept as a new file", async () => {
  await db.deleteLocalFile("b.md");
  await db.saveLocalFile("c.md", "C1");
  gh.hooks.beforeBlobPost = async () => {
    gh.hooks.beforeBlobPost = null;
    await db.saveLocalFile("b.md", "B recreated during sync");
  };
  await sync();
  assert.equal(gh.contentAtHead("b.md"), undefined);
  const rec = db.files.get("b.md");
  assert.equal(rec.content, "B recreated during sync");
  assert.equal(rec.dirty, true);
  assert.equal(rec.baseSha, null); // now a new file, pushed next time
  await sync();
  assert.equal(gh.contentAtHead("b.md"), "B recreated during sync");
});

test("remote deletion of a clean file removes it locally", async () => {
  gh.commitRemote({ "b.md": null });
  const res = await sync();
  assert.equal(res.removed, 1);
  assert.equal(db.files.has("b.md"), false);
});

test("a truncated tree aborts without touching local files", async () => {
  gh.commitRemote({ "a.md": "A2" });
  gh.truncated = true;
  const before = structuredClone([...db.files]);
  await assert.rejects(sync(), /truncated/);
  assert.deepEqual([...db.files], before);
});

test("Keep Local on a real conflict pushes the local version", async () => {
  gh.commitRemote({ "a.md": "A-remote" });
  await db.saveLocalFile("a.md", "A-local");
  await sync(async () => "local");
  assert.equal(gh.contentAtHead("a.md"), "A-local");
  assert.equal(db.files.get("a.md").dirty, false);
});
