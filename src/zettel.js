// Exact port of zettel.nvim/lua/zettel/init.lua for Luhmann folgezettel notes.

export const INBOX_PATH = "0-inbox.md";
export const DEFAULT_TAGS = ["common"];

export function formatFrontmatterStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * "57b12" -> ["57", "b", "12"]; null if not a valid folgezettel id.
 */
export function segments(id) {
  if (typeof id !== "string" || id === "") return null;
  const segs = [];
  let pos = 0;
  while (pos < id.length) {
    const wantNum = segs.length % 2 === 0;
    const re = wantNum ? /^\d+/ : /^[a-z]+/;
    const m = id.slice(pos).match(re);
    if (!m) return null;
    segs.push(m[0]);
    pos += m[0].length;
  }
  return segs;
}

function isNum(seg) {
  return /^\d/.test(seg);
}

function segCompare(a, b) {
  if (isNum(a)) return Number(a) - Number(b);
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Folgezettel order comparator: parents before children, 2 before 10, b before aa.
 */
export function compareIds(a, b) {
  const sa = segments(a) || [];
  const sb = segments(b) || [];
  const len = Math.min(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    if (sa[i] !== sb[i]) return segCompare(sa[i], sb[i]);
  }
  return sa.length - sb.length;
}

function incLetters(s) {
  const codes = Array.from(s, (c) => c.charCodeAt(0));
  for (let i = codes.length - 1; i >= 0; i--) {
    if (codes[i] < 122) {
      codes[i] += 1;
      return String.fromCharCode(...codes);
    }
    codes[i] = 97;
  }
  return "a" + String.fromCharCode(...codes);
}

function incSeg(seg) {
  return isNum(seg) ? String(Number(seg) + 1) : incLetters(seg);
}

export function takenSet(ids) {
  const set = new Set();
  for (const id of ids) {
    const segs = segments(id);
    if (!segs) continue;
    let prefix = "";
    for (const s of segs) {
      prefix += s;
      set.add(prefix);
    }
  }
  return set;
}

function nextUnder(prefix, ids) {
  const depth = prefix === "" ? 1 : segments(prefix).length + 1;
  const wantNum = depth % 2 === 1;
  let max = null;
  for (const id of takenSet(ids)) {
    const segs = segments(id);
    // Compare whole segments: "12a" is not a child of "1" even though it starts with "1".
    if (segs && segs.length === depth && segs.slice(0, -1).join("") === prefix) {
      const last = segs[depth - 1];
      if (max === null || segCompare(max, last) < 0) {
        max = last;
      }
    }
  }
  if (max === null) return prefix + (wantNum ? "1" : "a");
  return prefix + incSeg(max);
}

export function nextTop(ids) {
  return nextUnder("", ids);
}

export function nextSibling(id, ids) {
  const segs = segments(id);
  if (!segs) return nextTop(ids);
  segs.pop();
  return nextUnder(segs.join(""), ids);
}

export function nextChild(id, ids) {
  return nextUnder(id, ids);
}

export function validateCustomId(id, notes) {
  const clean = (id || "").trim();
  const segs = segments(clean);
  if (!segs) return { ok: false, error: `Not a valid id: ${clean || "?"} (e.g. 12, 12a, 12a3)` };
  if (notes.some((n) => n.id === clean)) return { ok: false, error: `${clean} already exists` };
  const ids = notes.filter((n) => n.id).map((n) => n.id);
  const taken = takenSet(ids);
  if (!taken.has(clean)) {
    const parent = segs.slice(0, -1).join("");
    if (parent !== "" && !taken.has(parent)) {
      return { ok: false, error: `Parent ${parent} doesn't exist` };
    }
  }
  return { ok: true, id: clean };
}

/**
 * Parse YAML frontmatter matching zettel.nvim's read_frontmatter.
 */
export function parseFrontmatter(content) {
  const normalized = (content || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const fm = { id: null, title: null, tags: [], created: null, modified: null, hasFrontmatter: false };
  if (lines[0]?.trim() !== "---") {
    return { fm, body: normalized, fmEndLine: -1 };
  }

  let endIdx = -1;
  let inTags = false;
  const addTag = (raw) => {
    const t = raw.trim().replace(/^['"]|['"]$/g, "").replace(/^#/, "");
    if (t && !fm.tags.includes(t)) fm.tags.push(t);
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "---") {
      endIdx = i;
      break;
    }
    if (/^tags:\s*$/.test(line)) {
      inTags = true;
    } else if (/^tags:\s*\S/.test(line)) {
      const inline = line.replace(/^tags:\s*/, "").trim().replace(/^\[|\]$/g, "");
      for (const item of inline.split(",")) addTag(item);
      inTags = false;
    } else if (inTags && /^\s*-/.test(line)) {
      addTag(line.replace(/^\s*-\s*/, ""));
    } else {
      inTags = false;
      const m = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
      if (m) {
        const key = m[1].toLowerCase();
        const val = m[2].trim().replace(/^['"]|['"]$/g, "");
        if (key === "id" && val) fm.id = val;
        else if (key === "title" && val) fm.title = val;
        else if (key === "created" && val) fm.created = val;
        else if (key === "modified" && val) fm.modified = val;
      }
    }
  }

  if (endIdx === -1) {
    return { fm: { ...fm, hasFrontmatter: false }, body: normalized, fmEndLine: -1 };
  }

  fm.hasFrontmatter = true;
  const body = lines.slice(endIdx + 1).join("\n").replace(/^\n/, "");
  return { fm, body, fmEndLine: endIdx };
}

function frontmatterEnd(lines) {
  if (lines[0]?.trim() !== "---") return -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") return i;
  }
  return -1;
}

/** Bump `modified:` inside the frontmatter only (never a `modified:` line in the body). */
export function touchModifiedField(content) {
  const lines = String(content || "").split("\n");
  const end = frontmatterEnd(lines);
  if (end === -1) return content;
  const stamp = formatFrontmatterStamp();
  for (let i = 1; i < end; i++) {
    if (/^modified:/.test(lines[i])) {
      lines[i] = lines[i].replace(/^modified:.*?(\r?)$/, `modified: ${stamp}$1`);
      break;
    }
  }
  return lines.join("\n");
}

/**
 * Change `title` and/or `tags` by editing those lines in place, keeping every other frontmatter
 * key, its order, and the tags style (inline `[a, b]` or a `- a` list) exactly as they were.
 * Content without frontmatter is returned unchanged.
 */
export function updateFrontmatterFields(content, { title, tags } = {}) {
  const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
  const end = frontmatterEnd(lines);
  if (end === -1) return content;
  const fm = lines.slice(1, end);
  const findKey = (key) => fm.findIndex((l) => new RegExp(`^${key}:`).test(l));

  if (title !== undefined) {
    const line = `title: ${title}`;
    const at = findKey("title");
    if (at >= 0) fm[at] = line;
    else fm.splice(findKey("id") + 1, 0, line);
  }

  if (tags !== undefined) {
    const at = findKey("tags");
    if (at >= 0 && /^tags:\s*\S/.test(fm[at])) {
      fm[at] = `tags: [${tags.join(", ")}]`;
    } else {
      let indent = "  ";
      let count = 0;
      if (at >= 0) {
        while (at + 1 + count < fm.length && /^\s*-/.test(fm[at + 1 + count])) {
          if (count === 0) indent = fm[at + 1].match(/^(\s*)/)[1];
          count++;
        }
      }
      const block = ["tags:", ...tags.map((t) => `${indent}- ${t}`)];
      if (at >= 0) {
        fm.splice(at, count + 1, ...block);
      } else {
        const before = fm.findIndex((l) => /^(created|modified):/.test(l));
        fm.splice(before >= 0 ? before : fm.length, 0, ...block);
      }
    }
  }

  return touchModifiedField([lines[0], ...fm, ...lines.slice(end)].join("\n"));
}

/**
 * Replace only the markdown body while preserving the exact existing frontmatter bytes,
 * updating only `modified:`. Prevents accidental frontmatter diffs when editing text.
 */
export function replaceBodyPreservingFrontmatter(originalContent, newBody) {
  const norm = (originalContent || "").replace(/\r\n/g, "\n");
  const lines = norm.split("\n");
  if (lines[0]?.trim() !== "---") return newBody;
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) return newBody;
  const hasBlankSep = lines[endIdx + 1] === "";
  const fmText = lines.slice(0, endIdx + 1).join("\n");
  const rebuilt = fmText + (hasBlankSep ? "\n\n" : "\n") + newBody;
  return touchModifiedField(rebuilt);
}

export function noteTemplate(id, title, tags) {
  const stamp = formatFrontmatterStamp();
  const cleanTags = tags && tags.length ? tags : [...DEFAULT_TAGS];
  const lines = ["---", `id: ${id}`, `title: ${title}`, "tags:"];
  for (const tag of cleanTags) lines.push(`  - ${tag}`);
  lines.push(`created: ${stamp}`, `modified: ${stamp}`, "---", "", `# ${title}`, "", "", "---", "## References", "", "---");
  return lines.join("\n");
}

export function noteFilename(id, title) {
  const clean = `${id}-${title.trim()}`.replace(/[/\\]/g, "-");
  return `${clean}.md`;
}

export function parseNoteFile(file) {
  const path = file.path;
  const base = path.split("/").pop() || path;
  const name = base.replace(/\.md$/i, "");
  let id = null;
  let rest = null;
  const m = name.match(/^(\d[a-zA-Z0-9]*)-(.*)$/);
  if (m && segments(m[1])) {
    id = m[1];
    rest = m[2];
  }
  const { fm, body } = parseFrontmatter(file.content || "");
  const title = fm.title || rest || name;
  // Build clean Apple-Notes snippet (skip first # title heading and divider lines).
  const snippetLine = body
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("# ") && l !== "---" && !l.startsWith("## References"));
  const snippet = (snippetLine || "")
    .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
    .slice(0, 110);

  return {
    path,
    name,
    id: id || (fm.id && segments(String(fm.id)) ? String(fm.id) : null),
    depth: id ? segments(id).length : 0,
    title,
    tags: fm.tags || [],
    created: fm.created || "",
    modified: fm.modified || "",
    hasFrontmatter: fm.hasFrontmatter,
    fm,
    body,
    content: file.content || "",
    dirty: Boolean(file.dirty),
    snippet,
  };
}

export function sortNotesFolgezettel(notes) {
  return [...notes].sort((a, b) => {
    if (a.id && b.id) return compareIds(a.id, b.id);
    if (a.id || b.id) return a.id ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function sortNotesRecent(notes) {
  return [...notes].sort((a, b) => {
    const ma = a.modified || a.created || "";
    const mb = b.modified || b.created || "";
    if (ma !== mb) return mb.localeCompare(ma);
    return a.name.localeCompare(b.name);
  });
}

export function allTags(notes) {
  const set = new Set();
  for (const n of notes) {
    for (const t of n.tags) set.add(t);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function lookupWikilink(notes, rawTarget) {
  const target = (rawTarget || "").replace(/\|.*$/, "").replace(/#.*$/, "").trim();
  if (!target) return null;
  for (const n of notes) {
    if (n.name === target || n.id === target) return n;
  }
  const lower = target.toLowerCase();
  const idMatch = target.match(/^(\d[a-zA-Z0-9]*)-/);
  const targetId = idMatch ? idMatch[1] : null;
  for (const n of notes) {
    if (n.name.toLowerCase() === lower || (targetId && n.id === targetId)) return n;
  }
  return null;
}

export function findBacklinks(notes, targetNote) {
  if (!targetNote) return [];
  const results = [];
  const linkRe = /\[\[([^\]]+)\]\]/g;
  for (const n of notes) {
    if (n.path === targetNote.path) continue;
    let matched = false;
    let m;
    linkRe.lastIndex = 0;
    while ((m = linkRe.exec(n.content)) !== null) {
      const resolved = lookupWikilink(notes, m[1]);
      if (resolved && resolved.path === targetNote.path) {
        matched = true;
        break;
      }
    }
    if (matched) results.push(n);
  }
  return results;
}

export function filterNotes(notes, query) {
  const q = (query || "").trim();
  if (!q) return notes;
  if (segments(q)) {
    return notes.filter((n) => n.id && n.id.startsWith(q));
  }
  const low = q.toLowerCase();
  return notes.filter((n) => {
    const hay = `${n.id || ""} ${n.title} ${n.tags.join(" ")} ${n.body}`.toLowerCase();
    return low.split(/\s+/).every((word) => hay.includes(word));
  });
}

export function ensureInboxContent(existing) {
  if (existing && existing.trim()) return existing;
  const stamp = formatFrontmatterStamp();
  return [
    "---",
    "id: 0",
    "title: inbox",
    "tags:",
    "  - inbox",
    `created: ${stamp}`,
    `modified: ${stamp}`,
    "---",
    "",
    "# Inbox",
    "",
  ].join("\n");
}

export function appendInboxCapture(existing, text) {
  const clean = (text || "").trim();
  if (!clean) return existing;
  const base = ensureInboxContent(existing).replace(/\n+$/, "");
  const line = `- ${formatFrontmatterStamp()} — ${clean}`;
  return touchModifiedField(`${base}\n${line}\n`);
}
