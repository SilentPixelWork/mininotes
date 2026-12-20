// Local-first IndexedDB storage for mininotes.
// Nothing leaves the device until the user explicitly triggers Sync.

const DB_NAME = "mininotes_v1";
const DB_VERSION = 1;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("files")) {
        db.createObjectStore("files", { keyPath: "path" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeName, mode);
        const store = t.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        t.oncomplete = () => resolve(result && "result" in result ? result.result : result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error("IndexedDB transaction aborted"));
      })
  );
}

export async function getAllFiles() {
  return tx("files", "readonly", (s) => s.getAll());
}

export async function getFile(path) {
  return tx("files", "readonly", (s) => s.get(path));
}

function stripFrontmatterModified(text) {
  const norm = String(text || "").replace(/\r\n/g, "\n");
  if (!norm.startsWith("---\n")) return norm;
  const end = norm.indexOf("\n---", 4);
  if (end === -1) return norm;
  const fm = norm.slice(0, end).replace(/^modified:.*$/m, "modified: __IGNORED__");
  return fm + norm.slice(end);
}

export async function saveLocalFile(path, content) {
  const existing = await getFile(path);
  const baseContent = existing ? existing.baseContent : null;
  const baseSha = existing ? existing.baseSha : null;

  // If the edit reverted back to the synced content (ignoring auto-bumped `modified:`),
  // restore the exact baseContent and clear dirty so Sync doesn't prompt for a no-op change.
  let finalContent = content;
  let dirty = baseSha === null;
  if (baseContent !== null) {
    const unchanged =
      content === baseContent || stripFrontmatterModified(content) === stripFrontmatterModified(baseContent);
    if (unchanged) {
      finalContent = baseContent;
      dirty = false;
    } else {
      dirty = true;
    }
  }

  const rec = {
    path,
    content: finalContent,
    baseContent,
    baseSha,
    dirty,
    deleted: false,
    updatedAt: Date.now(),
  };
  await tx("files", "readwrite", (s) => s.put(rec));
  return rec;
}

export async function deleteLocalFile(path) {
  const existing = await getFile(path);
  if (!existing) return;
  if (!existing.baseSha) {
    // Never synced to GitHub — safe to remove completely.
    await tx("files", "readwrite", (s) => s.delete(path));
    return;
  }
  const rec = {
    ...existing,
    deleted: true,
    dirty: true,
    updatedAt: Date.now(),
  };
  await tx("files", "readwrite", (s) => s.put(rec));
}

export async function putSyncedFile(path, content, sha) {
  const rec = {
    path,
    content,
    baseContent: content,
    baseSha: sha,
    dirty: false,
    deleted: false,
    updatedAt: Date.now(),
  };
  await tx("files", "readwrite", (s) => s.put(rec));
  return rec;
}

export async function hardDeleteFile(path) {
  await tx("files", "readwrite", (s) => s.delete(path));
}

export async function clearAllFiles() {
  await tx("files", "readwrite", (s) => s.clear());
}

export async function getDirtyFiles() {
  const all = await getAllFiles();
  return all.filter((f) => f.dirty);
}

export async function getMeta(key, fallback = null) {
  const rec = await tx("meta", "readonly", (s) => s.get(key));
  return rec ? rec.value : fallback;
}

export async function setMeta(key, value) {
  await tx("meta", "readwrite", (s) => s.put({ key, value }));
}

export async function getConfig() {
  const cfg = await getMeta("github_config", {});
  return {
    owner: cfg.owner || "SilentPixelWork",
    repo: cfg.repo || "notes_hub",
    branch: cfg.branch || "main",
    token: cfg.token || "",
    lastCommitSha: cfg.lastCommitSha || "",
    lastSyncedAt: cfg.lastSyncedAt || null,
  };
}

export async function saveConfig(partial) {
  const cur = await getConfig();
  const next = { ...cur, ...partial };
  await setMeta("github_config", next);
  return next;
}

/**
 * Load a local folder of .md files into IndexedDB (handy for offline/demo testing).
 */
export async function importMarkdownFiles(entries) {
  await clearAllFiles();
  for (const { path, content } of entries) {
    await tx("files", "readwrite", (s) =>
      s.put({
        path,
        content,
        baseContent: content,
        baseSha: null,
        dirty: false,
        deleted: false,
        updatedAt: Date.now(),
      })
    );
  }
}
