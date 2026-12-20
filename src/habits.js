// Exact port of ~/.config/quickshell/scripts/habits for *habit*.md inside notes_hub.

import { formatFrontmatterStamp } from "./zettel.js";

const LINE_RE = /^\s*-\s*(.+?)\s*\|\|(.*)$/;

export function todayDate() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function formatDay(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function parseDay(s) {
  const m = (s || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function findHabitsFile(files) {
  const hits = files
    .filter((f) => !f.deleted && /(^|\/)[^/]*[Hh]abit[^/]*\.md$/.test(f.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  return hits[0] || null;
}

export function parseHabitsNote(content) {
  const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
  const habits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LINE_RE);
    if (!m) continue;
    const parts = {};
    for (const p of m[2].split("||")) {
      const trimmed = p.trim();
      if (!trimmed) continue;
      const sp = trimmed.indexOf(" ");
      const k = sp === -1 ? trimmed : trimmed.slice(0, sp);
      const v = sp === -1 ? "" : trimmed.slice(sp + 1);
      parts[k] = v;
    }
    const start = parseDay(parts.start || "");
    if (!start) continue;
    const stopped = parts.stopped ? parseDay(parts.stopped) : null;
    const tracks = ((parts.tracks || "").trim().match(/^[01]*/) || [""])[0];
    habits.push({
      id: habits.length + 1,
      name: m[1].trim(),
      start,
      tracks,
      stopped,
      line: i,
    });
  }
  return { lines, habits };
}

export function serializeHabitLine(h) {
  let out = `- ${h.name} || start ${formatDay(h.start)} || tracks`;
  if (h.tracks) out += ` ${h.tracks}`;
  if (h.stopped) out += ` || stopped ${formatDay(h.stopped)}`;
  return out;
}

export function dayIndex(h, day = todayDate()) {
  const utcA = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  const utcB = Date.UTC(h.start.getFullYear(), h.start.getMonth(), h.start.getDate());
  return Math.round((utcA - utcB) / 86400000);
}

export function isDoneAt(h, i) {
  return i >= 0 && i < h.tracks.length && h.tracks[i] === "1";
}

function lastDay(h, today = todayDate()) {
  if (h.stopped && h.stopped < today) return h.stopped;
  return today;
}

export function currentRun(h, today = todayDate()) {
  let i = dayIndex(h, lastDay(h, today));
  if (!isDoneAt(h, i)) i -= 1;
  let n = 0;
  while (isDoneAt(h, i)) {
    n += 1;
    i -= 1;
  }
  return n;
}

export function bestRun(h, today = todayDate()) {
  const maxIdx = dayIndex(h, lastDay(h, today));
  if (maxIdx < 0) return 0;
  const slice = h.tracks.slice(0, maxIdx + 1);
  return slice.split("0").reduce((m, s) => Math.max(m, s.length), 0);
}

export function last14Strip(h, today = todayDate()) {
  const idx = dayIndex(h, today);
  const cells = [];
  for (let k = idx - 13; k <= idx; k++) {
    if (k < 0) cells.push("empty");
    else if (isDoneAt(h, k)) cells.push("done");
    else cells.push("miss");
  }
  return cells;
}

function finalize(lines) {
  return lines.join("\n").replace(/^modified: .*$/m, "modified: " + formatFrontmatterStamp());
}

export function toggleHabitToday(content, id) {
  const { lines, habits } = parseHabitsNote(content);
  const h = habits.find((x) => x.id === id);
  if (!h || h.stopped) return content;
  const i = dayIndex(h, todayDate());
  if (i < 0) return content;
  const on = !isDoneAt(h, i);
  const padded = h.tracks.padEnd(i + 1, "0");
  h.tracks = padded.slice(0, i) + (on ? "1" : "0") + padded.slice(i + 1);
  const next = [...lines];
  next[h.line] = serializeHabitLine(h);
  return finalize(next);
}

export function addHabit(content, name) {
  const clean = (name || "").replace(/\|\|/g, "|").trim();
  if (!clean) return content;
  const { lines, habits } = parseHabitsNote(content);
  if (habits.some((h) => !h.stopped && h.name.toLowerCase() === clean.toLowerCase())) {
    throw new Error(`A running habit is already called "${clean}"`);
  }
  const h = { id: habits.length + 1, name: clean, start: todayDate(), tracks: "", stopped: null };
  const next = [...lines];
  if (habits.length) {
    const at = Math.max(...habits.map((x) => x.line)) + 1;
    next.splice(at, 0, serializeHabitLine(h));
  } else {
    const fmEnd = next[0] === "---" ? next.indexOf("---", 1) : -1;
    const hIdx = next.findIndex((l, idx) => idx > fmEnd && l.startsWith("# "));
    const at = hIdx >= 0 ? hIdx + 1 : next.length;
    next.splice(at, 0, "", serializeHabitLine(h));
  }
  return finalize(next);
}

export function setHabitStopped(content, id, stop) {
  const { lines, habits } = parseHabitsNote(content);
  const h = habits.find((x) => x.id === id);
  if (!h) return content;
  h.stopped = stop ? todayDate() : null;
  const next = [...lines];
  next[h.line] = serializeHabitLine(h);
  return finalize(next);
}
