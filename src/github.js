// Explicit manual GitHub sync via REST + Git Data API.
// Fast 1-call no-op check, concurrent blob pool (6x faster pulls/pushes), conflict safety, single commit.

import { formatTime } from "./td.js";

const API = "https://api.github.com";
const CONCURRENCY = 6;

function decodeBase64Utf8(b64) {
  const clean = (b64 || "").replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export function normalizeRepoConfig(cfg) {
  let owner = (cfg.owner || "").trim();
  let repo = (cfg.repo || "").trim();
  const branch = (cfg.branch || "main").trim() || "main";
  const token = (cfg.token || "")
    .trim()
    .replace(/^(?:bearer|token)\s+/i, "")
    .replace(/^['"]|['"]$/g, "")
    .trim();

  const urlCandidate = owner.includes("github.com") ? owner : repo.includes("github.com") ? repo : null;
  if (urlCandidate) {
    const m = urlCandidate.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i);
    if (m) {
      owner = m[1];
      repo = m[2].replace(/\.git$/i, "");
    }
  } else if (repo.includes("/") && !owner) {
    const [o, r] = repo.split("/");
    owner = o.trim();
    repo = r.replace(/\.git$/i, "").trim();
  }

  return { owner, repo, branch, token };
}

async function gh(cfg, endpoint, { method = "GET", body = null } = {}) {
  const clean = normalizeRepoConfig(cfg);
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (clean.token) headers.Authorization = `Bearer ${clean.token}`;
  if (body) headers["Content-Type"] = "application/json";

  const res = await fetch(`${API}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg = json?.message || `HTTP ${res.status}`;
    let hint = "";
    if (res.status === 401) {
      hint =
        " — Use a valid GitHub Personal Access Token (starts with github_pat_ or ghp_), not your account password, and verify it isn't expired.";
    } else if (res.status === 403 || res.status === 404) {
      hint = " — Verify the token has access to this repo with Contents: Read and write.";
    }
    const err = new Error(`GitHub API error (${res.status}): ${msg}${hint}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

export async function verifyRepo(cfg) {
  const clean = normalizeRepoConfig(cfg);
  const { owner, repo, branch, token } = clean;
  if (!owner || !repo || !token) {
    throw new Error("Please enter GitHub owner, repo name, and fine-grained token.");
  }
  const info = await gh(clean, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  const targetBranch = branch || info.default_branch || "main";
  await gh(
    clean,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(targetBranch)}`
  );
  return { owner, repo, branch: targetBranch, fullName: info.full_name };
}

async function fetchBlobText(cfg, sha) {
  const clean = normalizeRepoConfig(cfg);
  const owner = encodeURIComponent(clean.owner);
  const repo = encodeURIComponent(clean.repo);
  const blob = await gh(clean, `/repos/${owner}/${repo}/git/blobs/${sha}`);
  return decodeBase64Utf8(blob.content);
}

/**
 * Full manual sync:
 * 0. 1-call fast path: if remote HEAD matches lastCommitSha and no local dirty files exist, stop immediately.
 * 1. Fetch remote tree and pull all clean updates in parallel (concurrency 6).
 * 2. Resolve any conflicts sequentially so modals never stack.
 * 3. Upload dirty blobs in parallel and commit all changes in a single commit.
 */
export async function syncWithGitHub(cfg, db, { resolveConflict, onProgress = () => {} }) {
  const clean = normalizeRepoConfig(cfg);
  const owner = encodeURIComponent(clean.owner);
  const repo = encodeURIComponent(clean.repo);
  const branch = encodeURIComponent(clean.branch);

  onProgress("Checking remote repository…");
  const ref = await gh(clean, `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
  const remoteCommitSha = ref.object.sha;

  const [savedCfg, localFiles] = await Promise.all([db.getConfig(), db.getAllFiles()]);
  const hasDirty = localFiles.some((f) => f.dirty);

  // Fast path: 1 API call when remote HEAD is unchanged and nothing is dirty locally.
  if (savedCfg.lastCommitSha && remoteCommitSha === savedCfg.lastCommitSha && !hasDirty && localFiles.length > 0) {
    await db.saveConfig({ lastSyncedAt: Date.now() });
    return { aborted: false, pulled: 0, pushed: 0, removed: 0 };
  }

  const commit = await gh(clean, `/repos/${owner}/${repo}/git/commits/${remoteCommitSha}`);
  const remoteTreeSha = commit.tree.sha;
  const treeRes = await gh(clean, `/repos/${owner}/${repo}/git/trees/${remoteTreeSha}?recursive=1`);
  if (treeRes.truncated) {
    // A partial listing would make every missing path look deleted on GitHub.
    throw new Error(
      "GitHub returned a truncated file list (repository too large for one tree request) — sync stopped, nothing changed."
    );
  }

  const remoteMap = new Map();
  for (const item of treeRes.tree || []) {
    if (item.type === "blob" && item.path.endsWith(".md")) {
      remoteMap.set(item.path, item.sha);
    }
  }

  const localMap = new Map(localFiles.map((f) => [f.path, f]));

  let pulled = 0;
  let pushed = 0;
  let removed = 0;

  const cleanPulls = [];
  const conflicts = [];
  const keepLocal = new Set(); // conflicts the user resolved with "Keep Local"
  const allPaths = new Set([...remoteMap.keys(), ...localMap.keys()]);

  for (const path of allPaths) {
    const remoteSha = remoteMap.get(path) || null;
    const local = localMap.get(path) || null;

    if (remoteSha && !local) {
      cleanPulls.push({ path, remoteSha, local: null });
    } else if (!remoteSha && local) {
      if (!local.dirty) {
        if (local.baseSha) {
          await db.markRemoteDeletedFile(path, local);
          removed++;
        }
      } else if (local.deleted) {
        await db.markRemoteDeletedFile(path, local);
      } else if (local.baseSha) {
        conflicts.push({ path, local, remoteSha: null });
      }
    } else if (remoteSha && local) {
      if (!local.dirty) {
        if (remoteSha !== local.baseSha) cleanPulls.push({ path, remoteSha, local });
      } else if (remoteSha !== local.baseSha) {
        conflicts.push({ path, local, remoteSha });
      }
    }
  }

  // Step 1: Parallel pull of all non-conflicting remote files
  if (cleanPulls.length) {
    let done = 0;
    onProgress(`Pulling ${cleanPulls.length} file${cleanPulls.length > 1 ? "s" : ""}…`);
    await runPool(cleanPulls, CONCURRENCY, async ({ path, remoteSha, local }) => {
      const text = await fetchBlobText(clean, remoteSha);
      // Skipped if edited during the download; the next sync then reports a conflict.
      const written = await db.applyRemoteFile(path, text, remoteSha, local);
      if (written) pulled++;
      done++;
      onProgress(`Pulled ${done}/${cleanPulls.length}…`);
    });
  }

  // Step 2: Handle conflicts sequentially
  for (const { path, local, remoteSha } of conflicts) {
    if (!remoteSha) {
      const choice = await resolveConflict({
        path,
        localContent: local.content,
        remoteContent: null,
        localDeleted: false,
        remoteDeleted: true,
      });
      if (choice === "abort") return { aborted: true, pulled, pushed, removed };
      if (choice === "remote") {
        await db.markRemoteDeletedFile(path, local);
        removed++;
      } else {
        keepLocal.add(path);
      }
    } else {
      const remoteText = await fetchBlobText(clean, remoteSha);
      if (!local.deleted && remoteText === local.content) {
        await db.applyRemoteFile(path, remoteText, remoteSha, local);
        continue;
      }
      const choice = await resolveConflict({
        path,
        localContent: local.content,
        remoteContent: remoteText,
        localDeleted: Boolean(local.deleted),
        remoteDeleted: false,
      });
      if (choice === "abort") return { aborted: true, pulled, pushed, removed };
      if (choice === "remote") {
        if (await db.applyRemoteFile(path, remoteText, remoteSha, local)) pulled++;
      } else {
        keepLocal.add(path);
      }
    }
  }

  // Step 3: Upload all remaining dirty files in parallel & create one commit
  // Only push files based on the remote version we just read (or explicitly kept). A file whose
  // pull was skipped because it was edited mid-sync is left dirty: the next sync shows the conflict
  // instead of silently overwriting the remote change.
  const dirtyFiles = await db.getDirtyFiles();
  const upToDate = (f) => keepLocal.has(f.path) || (f.baseSha || null) === (remoteMap.get(f.path) || null);
  const toPush = dirtyFiles.filter((f) => !(f.deleted && !remoteMap.has(f.path)) && upToDate(f));

  if (toPush.length > 0) {
    onProgress(`Pushing ${toPush.length} change${toPush.length > 1 ? "s" : ""}…`);
    const newShas = new Map();
    const toUpload = toPush.filter((f) => !f.deleted);

    await runPool(toUpload, CONCURRENCY, async (f) => {
      const blob = await gh(clean, `/repos/${owner}/${repo}/git/blobs`, {
        method: "POST",
        body: { content: f.content, encoding: "utf-8" },
      });
      newShas.set(f.path, blob.sha);
    });

    const treeEntries = toPush.map((f) =>
      f.deleted
        ? { path: f.path, mode: "100644", type: "blob", sha: null }
        : { path: f.path, mode: "100644", type: "blob", sha: newShas.get(f.path) }
    );

    const newTree = await gh(clean, `/repos/${owner}/${repo}/git/trees`, {
      method: "POST",
      body: { base_tree: remoteTreeSha, tree: treeEntries },
    });

    const msg = `${formatTime(new Date())} (pwa)`;
    const newCommit = await gh(clean, `/repos/${owner}/${repo}/git/commits`, {
      method: "POST",
      body: { message: msg, tree: newTree.sha, parents: [remoteCommitSha] },
    });

    await gh(clean, `/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
      method: "PATCH",
      body: { sha: newCommit.sha, force: false },
    });

    // `f` is the snapshot that was pushed: anything edited since keeps its newer content.
    for (const f of toPush) {
      if (f.deleted) {
        await db.markRemoteDeletedFile(f.path, f);
      } else {
        await db.markPushedFile(f.path, f.content, newShas.get(f.path), f);
      }
      pushed++;
    }

    await db.saveConfig({ lastCommitSha: newCommit.sha, lastSyncedAt: Date.now() });
  } else {
    for (const f of dirtyFiles) {
      if (f.deleted) await db.markRemoteDeletedFile(f.path, f);
    }
    await db.saveConfig({ lastCommitSha: remoteCommitSha, lastSyncedAt: Date.now() });
  }

  return { aborted: false, pulled, pushed, removed };
}
