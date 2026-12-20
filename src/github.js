// Explicit manual GitHub sync via REST + Git Data API.
// Pulls remote changes, detects conflicts cleanly, and pushes all local changes in a single commit.

import { formatTime } from "./td.js";

const API = "https://api.github.com";

function decodeBase64Utf8(b64) {
  const clean = (b64 || "").replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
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

  // If the user pasted a full GitHub URL into either field, split it cleanly.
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
      hint = " — Use a valid GitHub Personal Access Token (starts with github_pat_ or ghp_), not your account password, and verify it isn't expired.";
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
  await gh(clean, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(targetBranch)}`);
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
 * 1. Fetch remote head commit & recursive tree of .md files.
 * 2. Pull remote additions/updates/deletions for clean local files.
 * 3. Detect conflicts when both local & remote changed since baseSha.
 * 4. Push remaining local dirty additions/edits/deletions in a single commit.
 */
export async function syncWithGitHub(cfg, db, { resolveConflict, onProgress = () => {} }) {
  const clean = normalizeRepoConfig(cfg);
  const owner = encodeURIComponent(clean.owner);
  const repo = encodeURIComponent(clean.repo);
  const branch = encodeURIComponent(clean.branch);

  onProgress("Checking remote repository…");
  const ref = await gh(clean, `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
  const remoteCommitSha = ref.object.sha;
  const commit = await gh(clean, `/repos/${owner}/${repo}/git/commits/${remoteCommitSha}`);
  const remoteTreeSha = commit.tree.sha;
  const treeRes = await gh(clean, `/repos/${owner}/${repo}/git/trees/${remoteTreeSha}?recursive=1`);

  // Track all root-level and nested markdown files in the repo.
  const remoteMap = new Map();
  for (const item of treeRes.tree || []) {
    if (item.type === "blob" && item.path.endsWith(".md")) {
      remoteMap.set(item.path, item.sha);
    }
  }

  const localFiles = await db.getAllFiles();
  const localMap = new Map(localFiles.map((f) => [f.path, f]));

  let pulled = 0;
  let pushed = 0;
  let removed = 0;

  // Step 1: Pull remote-only files & handle remote updates/conflicts
  const allPaths = new Set([...remoteMap.keys(), ...localMap.keys()]);
  for (const path of allPaths) {
    const remoteSha = remoteMap.get(path) || null;
    const local = localMap.get(path) || null;

    if (remoteSha && !local) {
      onProgress(`Pulling ${path}…`);
      const text = await fetchBlobText(clean, remoteSha);
      await db.putSyncedFile(path, text, remoteSha);
      pulled++;
      continue;
    }

    if (!remoteSha && local) {
      if (!local.dirty) {
        if (local.baseSha) {
          // Deleted remotely and untouched locally.
          await db.hardDeleteFile(path);
          removed++;
        }
        // If local.baseSha is null and not dirty (e.g., local demo import), leave untouched unless edited.
        continue;
      }
      if (local.deleted) {
        // Deleted both locally and remotely.
        await db.hardDeleteFile(path);
        continue;
      }
      if (local.baseSha) {
        // Edited locally, deleted remotely -> conflict.
        const choice = await resolveConflict({
          path,
          localContent: local.content,
          remoteContent: null,
          localDeleted: false,
          remoteDeleted: true,
        });
        if (choice === "abort") return { aborted: true, pulled, pushed, removed };
        if (choice === "remote") {
          await db.hardDeleteFile(path);
          removed++;
        }
        // choice === "local" keeps dirty=true so it will be pushed back.
      }
      continue;
    }

    if (remoteSha && local) {
      if (!local.dirty) {
        if (remoteSha !== local.baseSha) {
          onProgress(`Updating ${path}…`);
          const text = await fetchBlobText(clean, remoteSha);
          await db.putSyncedFile(path, text, remoteSha);
          pulled++;
        }
        continue;
      }

      // Local is dirty. Check if remote also changed since our baseSha.
      if (remoteSha !== local.baseSha) {
        const remoteText = await fetchBlobText(clean, remoteSha);
        if (!local.deleted && remoteText === local.content) {
          // Identical edits on both sides — mark clean.
          await db.putSyncedFile(path, remoteText, remoteSha);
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
          await db.putSyncedFile(path, remoteText, remoteSha);
          pulled++;
        }
        // choice === "local" keeps local dirty so it overwrites remote in the commit below.
      }
    }
  }

  // Step 2: Push all remaining dirty files in a single commit
  const dirtyFiles = await db.getDirtyFiles();
  const toPush = dirtyFiles.filter((f) => !(f.deleted && !remoteMap.has(f.path)));

  if (toPush.length > 0) {
    onProgress(`Pushing ${toPush.length} change${toPush.length > 1 ? "s" : ""}…`);
    const treeEntries = [];
    const newShas = new Map();

    for (const f of toPush) {
      if (f.deleted) {
        treeEntries.push({ path: f.path, mode: "100644", type: "blob", sha: null });
      } else {
        const blob = await gh(clean, `/repos/${owner}/${repo}/git/blobs`, {
          method: "POST",
          body: { content: f.content, encoding: "utf-8" },
        });
        newShas.set(f.path, blob.sha);
        treeEntries.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
      }
    }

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

    for (const f of toPush) {
      if (f.deleted) {
        await db.hardDeleteFile(f.path);
      } else {
        await db.putSyncedFile(f.path, f.content, newShas.get(f.path));
      }
      pushed++;
    }

    await db.saveConfig({ lastCommitSha: newCommit.sha, lastSyncedAt: Date.now() });
  } else {
    // Clean up any locally deleted files that never existed remotely.
    for (const f of dirtyFiles) {
      if (f.deleted) await db.hardDeleteFile(f.path);
    }
    await db.saveConfig({ lastCommitSha: remoteCommitSha, lastSyncedAt: Date.now() });
  }

  return { aborted: false, pulled, pushed, removed };
}
