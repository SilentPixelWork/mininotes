// Pure record-transition rules for the `files` store.
// Each function receives the record currently stored for a path (or null) and returns
// { put: record } | { del: true } | null (leave untouched). db.js applies them inside a single
// IndexedDB transaction, so a read-decide-write can never interleave with another write.
//
// Every write bumps `rev`. Sync remembers the rev it planned against and only overwrites a record
// whose rev is unchanged, so edits made while a sync is in flight are never silently lost.

function stripFrontmatterModified(text) {
  const norm = String(text || "").replace(/\r\n/g, "\n");
  if (!norm.startsWith("---\n")) return norm;
  const end = norm.indexOf("\n---", 4);
  if (end === -1) return norm;
  const fm = norm.slice(0, end).replace(/^modified:.*$/m, "modified: __IGNORED__");
  return fm + norm.slice(end);
}

function nextRev(cur) {
  return ((cur && cur.rev) || 0) + 1;
}

/** True when `cur` is still the exact version `expected` was read from. */
export function sameVersion(cur, expected) {
  if (!cur || !expected) return !cur && !expected;
  return cur.rev === expected.rev && cur.updatedAt === expected.updatedAt;
}

export function syncedRecord(path, content, sha, cur) {
  return {
    path,
    content,
    baseContent: content,
    baseSha: sha,
    dirty: false,
    deleted: false,
    rev: nextRev(cur),
    updatedAt: Date.now(),
  };
}

/** A local edit. Reverting to the synced content (ignoring `modified:`) clears dirty. */
export function localSave(cur, path, content) {
  const baseContent = cur ? cur.baseContent ?? null : null;
  const baseSha = cur ? cur.baseSha ?? null : null;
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
  return {
    put: {
      path,
      content: finalContent,
      baseContent,
      baseSha,
      dirty,
      deleted: false,
      rev: nextRev(cur),
      updatedAt: Date.now(),
    },
  };
}

/** A local delete: drop never-synced files, tombstone synced ones. */
export function localDelete(cur) {
  if (!cur) return null;
  if (!cur.baseSha) return { del: true };
  return { put: { ...cur, deleted: true, dirty: true, rev: nextRev(cur), updatedAt: Date.now() } };
}

/**
 * Apply a pulled remote file, but only if the local record is still what sync planned against.
 * If the user touched it meanwhile, leave it alone: its old baseSha makes the next sync raise a
 * proper conflict instead of overwriting either side.
 */
export function applyRemote(cur, expected, path, content, sha) {
  if (!sameVersion(cur, expected)) return null;
  return { put: syncedRecord(path, content, sha, cur) };
}

/**
 * After a successful push of `content` as blob `sha`. If the record changed during the push,
 * keep the newer local content (still dirty) but rebase it onto what is now on GitHub.
 */
export function markPushed(cur, expected, path, content, sha) {
  if (sameVersion(cur, expected)) return { put: syncedRecord(path, content, sha, cur) };
  if (!cur) {
    // Deleted locally while being pushed (it had no baseSha yet, so it was dropped outright):
    // it now exists on GitHub, so keep a tombstone to delete it there on the next sync.
    return {
      put: {
        path,
        content,
        baseContent: content,
        baseSha: sha,
        dirty: true,
        deleted: true,
        rev: 1,
        updatedAt: Date.now(),
      },
    };
  }
  const dirty = cur.deleted || cur.content !== content;
  return { put: { ...cur, baseContent: content, baseSha: sha, dirty, rev: nextRev(cur) } };
}

/**
 * The file no longer exists on GitHub (deleted remotely, or our delete was pushed).
 * Drop it unless the user edited it meanwhile; then keep it as a new, unsynced file.
 */
export function markRemoteDeleted(cur, expected) {
  if (!cur) return null;
  if (sameVersion(cur, expected) || cur.deleted) return { del: true };
  return { put: { ...cur, baseContent: null, baseSha: null, dirty: true, rev: nextRev(cur) } };
}
