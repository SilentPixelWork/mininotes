// Local-first IndexedDB storage for mininotes.
// Nothing leaves the device until the user explicitly triggers Sync.

import * as records from "./records.js";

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

/**
 * Read the record at `path`, let `decide(cur)` pick a transition from records.js, and apply it —
 * all inside one readwrite transaction so no other write can slip in between.
 * Resolves to the record written (or null when deleted / left untouched).
 */
function updateFile(path, decide) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction("files", "readwrite");
        const store = t.objectStore("files");
        let out = null;
        const get = store.get(path);
        get.onsuccess = () => {
          try {
            const action = decide(get.result || null);
            if (action && action.put) {
              store.put(action.put);
              out = action.put;
            } else if (action && action.del) {
              store.delete(path);
            }
          } catch (err) {
            t.abort();
            reject(err);
          }
        };
        t.oncomplete = () => resolve(out);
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

export function saveLocalFile(path, content) {
  return updateFile(path, (cur) => records.localSave(cur, path, content));
}

export function deleteLocalFile(path) {
  return updateFile(path, (cur) => records.localDelete(cur));
}

/** Unconditional write of a synced file (e.g. imports). Sync itself uses the guarded variants below. */
export function putSyncedFile(path, content, sha) {
  return updateFile(path, (cur) => ({ put: records.syncedRecord(path, content, sha, cur) }));
}

/** Pull: write remote content only if the local record is still `expected` (null = didn't exist). */
export function applyRemoteFile(path, content, sha, expected) {
  return updateFile(path, (cur) => records.applyRemote(cur, expected, path, content, sha));
}

/** Push succeeded: mark clean, or rebase a record that was edited while the push was in flight. */
export function markPushedFile(path, content, sha, expected) {
  return updateFile(path, (cur) => records.markPushed(cur, expected, path, content, sha));
}

/** The file is gone from GitHub: drop it locally unless it was edited meanwhile. */
export function markRemoteDeletedFile(path, expected) {
  return updateFile(path, (cur) => records.markRemoteDeleted(cur, expected));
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
        rev: 1,
        updatedAt: Date.now(),
      })
    );
  }
}
