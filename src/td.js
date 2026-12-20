// Exact port of ~/.config/quickshell/scripts/td for *todo*.md inside notes_hub.

import { formatFrontmatterStamp } from "./zettel.js";

export const PRIOS = { H: 0, M: 1, L: 2 };
export const TAG_COLORS = [
  "blue",
  "green",
  "yellow",
  "magenta",
  "cyan",
  "red",
  "brightBlue",
  "brightGreen",
  "brightYellow",
  "brightMagenta",
  "brightCyan",
  "brightRed",
];

export function nowMinute() {
  const d = new Date();
  d.setSeconds(0, 0);
  return d;
}

export function formatTime(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateOnly(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function formatHM(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseTime(s) {
  const m = (s || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseDur(s) {
  const m = (s || "").toLowerCase().match(/^\s*(?:(\d+)\s*h)?\s*(\d+)?\s*m?\s*$/);
  if (!m || (!m[1] && !m[2])) return null;
  return Number(m[1] || 0) * 60 + Number(m[2] || 0);
}

export function dur(minutes) {
  const mins = Math.max(0, Math.round(minutes || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

export function findTodoFile(files) {
  const hits = files
    .filter((f) => !f.deleted && /(^|\/)[^/]*[Tt]odo[^/]*\.md$/.test(f.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  return hits[0] || null;
}

function newTask(id) {
  return {
    id,
    desc: "",
    tag: "",
    project: "",
    priority: "M",
    state: "QUEUED",
    created: null,
    started: null,
    done: null,
    deleted: null,
    estimate: null,
    clock: [],
  };
}

export function parseClocks(v) {
  const out = [];
  let day = null;
  for (const raw of (v || "").split(",")) {
    const part = raw.trim();
    const m = part.match(
      /^(?:(\d{1,2}\/\d{1,2}\/\d{4})\s+)?(\d{1,2}:\d{2})\s*-\s*(?:(\d{1,2}\/\d{1,2}\/\d{4})\s+)?(\d{1,2}:\d{2})?$/
    );
    if (!m) continue;
    day = m[1] || day;
    if (!day) continue;
    const start = parseTime(`${day} ${m[2]}`);
    let end = null;
    if (m[4]) {
      end = parseTime(`${m[3] || day} ${m[4]}`);
      if (end && start && end < start && !m[3]) {
        end = new Date(end.getTime() + 86400000);
      }
    }
    if (start) {
      out.push([start, end]);
      day = formatDateOnly(end || start);
    }
  }
  return out;
}

const LINE_RE = /^- (\d+) \|\|(.*)$/;
const TASK_RE = /^- task (\d+):\s*(.*)$/;
const FIELD_RE = /^\s+- ([a-z-]+):\s*(.*)$/;

function parseLine(id, rest) {
  const t = newTask(id);
  const parts = rest.split("||").map((p) => p.trim());
  t.state = (parts[0] || "QUEUED").toUpperCase();
  t.priority = (parts[1] || "M").toUpperCase();
  t.tag = parts[2] || "";
  t.project = parts[3] || "";
  t.desc = parts[4] || "";
  for (const p of parts.slice(5)) {
    const sp = p.indexOf(" ");
    const k = sp === -1 ? p : p.slice(0, sp);
    const v = sp === -1 ? "" : p.slice(sp + 1);
    if (k === "created" || k === "done" || k === "deleted") {
      t[k] = parseTime(v);
    } else if (k === "est") {
      t.estimate = parseDur(v);
    } else if (k === "clock") {
      t.clock = parseClocks(v);
    }
  }
  t.started = t.clock.length ? t.clock[0][0] : null;
  return t;
}

export function parseTodoNote(content) {
  const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
  const tasks = [];
  let span = [null, null];
  let cur = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m = line.match(LINE_RE);
    if (m) {
      tasks.push(parseLine(Number(m[1]), m[2]));
      span = [span[0] !== null ? span[0] : i, i];
      cur = null;
      continue;
    }
    m = line.match(TASK_RE);
    if (m) {
      cur = newTask(Number(m[1]));
      cur.desc = m[2].trim();
      tasks.push(cur);
      span = [span[0] !== null ? span[0] : i, i];
      continue;
    }
    const f = cur ? line.match(FIELD_RE) : null;
    if (f) {
      const k = f[1];
      const v = f[2].trim();
      if (k === "clock") {
        const [a, b] = v.replace("->", "→").split("→");
        const s = parseTime(a);
        const eStr = (b || "").trim();
        const e = eStr ? parseTime(eStr) || (s ? parseTime(`${formatDateOnly(s)} ${eStr}`) : null) : null;
        if (s) cur.clock.push([s, e]);
      } else if (["created", "started", "done", "deleted"].includes(k)) {
        cur[k] = parseTime(v);
      } else if (k === "estimate") {
        cur.estimate = parseDur(v);
      } else if (["tag", "project", "priority", "state"].includes(k)) {
        cur[k] = k === "priority" || k === "state" ? v.toUpperCase() : v;
      }
      span[1] = i;
    } else if (line.trim()) {
      cur = null;
    }
  }
  return { lines, tasks, span };
}

function sameCalendarDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function serializeTaskLine(t) {
  const parts = [`- ${t.id}`, t.state, t.priority, t.tag, t.project, (t.desc || "").replace(/\|\|/g, "|")];
  if (t.created) parts.push("created " + formatTime(t.created));
  if (t.estimate) parts.push("est " + dur(t.estimate).replace(/\s+/g, ""));
  if (t.clock && t.clock.length) {
    const out = [];
    let day = null;
    for (const [st, e] of t.clock) {
      const d = formatDateOnly(st);
      const a = d === day ? formatHM(st) : formatTime(st);
      let b = "";
      if (e) {
        const nextDay = new Date(st.getFullYear(), st.getMonth(), st.getDate() + 1);
        if (sameCalendarDay(e, st) || (e - st < 86400000 && sameCalendarDay(e, nextDay))) {
          b = formatHM(e);
        } else {
          b = formatTime(e);
        }
      }
      out.push(`${a}-${b}`);
      day = formatDateOnly(e || st);
    }
    parts.push("clock " + out.join(", "));
  }
  for (const k of ["done", "deleted"]) {
    if (t[k]) parts.push(`${k} ${formatTime(t[k])}`);
  }
  return parts.join(" || ");
}

export function serializeTodoNote(lines, tasks, span) {
  const body = [...tasks].sort((a, b) => a.id - b.id).map(serializeTaskLine);
  let nextLines;
  if (span[0] !== null) {
    const keep = lines
      .slice(span[0], span[1] + 1)
      .filter((l) => l.trim() && !TASK_RE.test(l) && !FIELD_RE.test(l) && !LINE_RE.test(l));
    nextLines = [
      ...lines.slice(0, span[0]),
      ...body,
      ...(keep.length ? ["", ...keep] : []),
      ...lines.slice(span[1] + 1),
    ];
  } else {
    const headingIdx = lines.findIndex((l) => l.startsWith("# "));
    const at = headingIdx >= 0 ? headingIdx + 1 : lines.length;
    nextLines = [...lines.slice(0, at), "", ...body, ...lines.slice(at)];
  }
  const text = nextLines.join("\n");
  return text.replace(/^modified: .*$/m, "modified: " + formatFrontmatterStamp(nowMinute()));
}

export function taskTags(t) {
  return (t.tag || "").split(",").map((x) => x.trim()).filter(Boolean);
}

export function normTags(v) {
  const items = Array.isArray(v) ? v : String(v || "").split(/[,\s]+/);
  const out = [];
  for (let x of items) {
    x = x.trim().replace(/^-+/, "").toLowerCase();
    if (x && !out.includes(x)) out.push(x);
  }
  return out.join(",");
}

export function ranked(tasks, key, project = null) {
  const count = {};
  const last = {};
  for (const t of tasks) {
    if (project !== null && t.project !== project) continue;
    const vals = key === "tag" ? taskTags(t) : t[key] ? [t[key]] : [];
    for (const v of vals) {
      count[v] = (count[v] || 0) + 1;
      last[v] = Math.max(last[v] || 0, t.id);
    }
  }
  return Object.keys(count).sort((a, b) => count[b] - count[a] || last[b] - last[a]);
}

export function tagColorMap(tasks) {
  const order = [];
  for (const t of [...tasks].sort((a, b) => a.id - b.id)) {
    for (const x of taskTags(t)) {
      if (!order.includes(x)) order.push(x);
    }
  }
  const map = {};
  order.forEach((tag, i) => {
    map[tag] = TAG_COLORS[i % TAG_COLORS.length];
  });
  return map;
}

export function workedMinutes(t, start = null, end = null) {
  const endTs = (end || new Date()).getTime();
  const startTs = start ? start.getTime() : null;
  let total = 0;
  for (const [s, e] of t.clock || []) {
    const a = startTs !== null ? Math.max(s.getTime(), startTs) : s.getTime();
    const b = Math.min((e || new Date()).getTime(), endTs);
    if (b > a) total += (b - a) / 60000;
  }
  return total;
}

export function wallMinutes(tasks, start = null, end = null) {
  const endTs = (end || new Date()).getTime();
  const startTs = start ? start.getTime() : null;
  const spans = [];
  for (const t of tasks) {
    for (const [s, e] of t.clock || []) {
      const a = startTs !== null ? Math.max(s.getTime(), startTs) : s.getTime();
      const b = Math.min((e || new Date()).getTime(), endTs);
      if (b > a) spans.push([a, b]);
    }
  }
  spans.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur = null;
  for (const [a, b] of spans) {
    if (cur && a <= cur[1]) {
      cur[1] = Math.max(cur[1], b);
    } else {
      if (cur) total += (cur[1] - cur[0]) / 60000;
      cur = [a, b];
    }
  }
  if (cur) total += (cur[1] - cur[0]) / 60000;
  return total;
}

export function periodBounds(name = "day") {
  const n = new Date();
  const midnight = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 0, 0, 0, 0);
  if (name === "day" || name === "today") return { start: midnight, end: n, label: "Today" };
  if (name === "yesterday") {
    return { start: new Date(midnight.getTime() - 86400000), end: midnight, label: "Yesterday" };
  }
  if (name === "week") {
    const dow = (midnight.getDay() + 6) % 7; // Monday = 0
    return { start: new Date(midnight.getTime() - dow * 86400000), end: n, label: "This week" };
  }
  if (name === "month") {
    return { start: new Date(n.getFullYear(), n.getMonth(), 1, 0, 0, 0, 0), end: n, label: "This month" };
  }
  return { start: null, end: n, label: "All time" };
}

export function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    const wa = a.state === "WIP" ? 0 : 1;
    const wb = b.state === "WIP" ? 0 : 1;
    if (wa !== wb) return wa - wb;
    const pa = PRIOS[a.priority] ?? 1;
    const pb = PRIOS[b.priority] ?? 1;
    if (pa !== pb) return pa - pb;
    return a.id - b.id;
  });
}

export function addTask(tasks, { tag, project, priority = "M", desc }) {
  let text = (desc || "").trim();
  let est = null;
  const m = text.match(/(?:^|\s)~(\S+)/);
  if (m && parseDur(m[1])) {
    est = parseDur(m[1]);
    text = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim();
  }
  const nextId = tasks.reduce((max, x) => Math.max(max, x.id), 0) + 1;
  const t = newTask(nextId);
  t.desc = text;
  t.tag = normTags(tag);
  t.project = (project || "").trim().toLowerCase();
  t.priority = (priority || "M").toUpperCase();
  t.created = nowMinute();
  t.estimate = est;
  tasks.push(t);
  return t;
}

function stopClock(t) {
  if (t.clock.length && t.clock[t.clock.length - 1][1] === null) {
    const end = nowMinute();
    const start = t.clock[t.clock.length - 1][0];
    const mins = (end.getTime() - start.getTime()) / 60000;
    if (mins < 1) {
      t.clock.pop();
      return 0;
    }
    t.clock[t.clock.length - 1][1] = end;
    return mins;
  }
  return 0;
}

export function startTask(t) {
  if (t.state === "DONE" || t.state === "DELETED" || t.state === "WIP") return false;
  const n = nowMinute();
  t.clock.push([n, null]);
  t.state = "WIP";
  t.started = t.started || n;
  return true;
}

export function stopTask(t) {
  if (t.state !== "WIP") return 0;
  const mins = stopClock(t);
  t.state = "QUEUED";
  return mins;
}

export function doneTask(t) {
  if (t.state === "DONE" || t.state === "DELETED") return false;
  stopClock(t);
  t.state = "DONE";
  t.done = nowMinute();
  return true;
}

export function deleteTask(t) {
  stopClock(t);
  t.state = "DELETED";
  t.deleted = nowMinute();
  return true;
}

export function queueTask(t) {
  stopClock(t);
  t.state = "QUEUED";
  t.done = null;
  t.deleted = null;
  return true;
}
