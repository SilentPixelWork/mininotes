// Exact port of ~/.config/quickshell/scripts/tdm for ## micro tasks in *todo*.md.

import { formatFrontmatterStamp } from "./zettel.js";
import { formatTime, nowMinute, parseTime, parseTodoNote } from "./td.js";

const MICRO_RE = /^- \[( |x|X)\] (\d+) \|\|(.*)$/;
const HEADING = "## micro tasks";

export function parseMicroTasks(content) {
  const { lines, tasks, span } = parseTodoNote(content);
  const micros = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(MICRO_RE);
    if (!m) continue;
    const parts = m[3].split("||").map((p) => p.trim());
    const keyed = {};
    for (const p of parts.slice(1)) {
      if (!p) continue;
      const sp = p.indexOf(" ");
      const k = sp === -1 ? p : p.slice(0, sp);
      const v = sp === -1 ? "" : p.slice(sp + 1);
      keyed[k] = v;
    }
    const taskRaw = (keyed.task || "").replace(/^#/, "");
    micros.push({
      id: Number(m[2]),
      done: m[1] !== " ",
      text: parts[0] || "",
      task: /^\d+$/.test(taskRaw) ? Number(taskRaw) : null,
      created: parseTime(keyed.created || ""),
      finished: parseTime(keyed.done || ""),
      line: i,
    });
  }
  return { lines, tasks, span, micros };
}

export function serializeMicroLine(m) {
  const parts = [`- [${m.done ? "x" : " "}] ${m.id}`, (m.text || "").replace(/\|\|/g, "|")];
  if (m.task) parts.push(`task ${m.task}`);
  if (m.created) parts.push("created " + formatTime(m.created));
  if (m.done && m.finished) parts.push("done " + formatTime(m.finished));
  return parts.join(" || ");
}

export function runningTask(tasks) {
  const wip = tasks.filter((t) => t.state === "WIP" && t.clock && t.clock.length);
  if (!wip.length) return null;
  return wip.reduce((best, cur) =>
    cur.clock[cur.clock.length - 1][0] > best.clock[best.clock.length - 1][0] ? cur : best
  );
}

function finalizeLines(lines) {
  return lines.join("\n").replace(/^modified: .*$/m, "modified: " + formatFrontmatterStamp(nowMinute()));
}

export function addMicroTask(content, text, { noLink = false, taskId = null } = {}) {
  const clean = (text || "").replace(/\|\|/g, "|").trim();
  if (!clean) return content;
  const { lines, tasks, span, micros } = parseMicroTasks(content);
  const linked = noLink ? null : taskId ?? runningTask(tasks)?.id ?? null;
  const m = {
    id: micros.reduce((max, x) => Math.max(max, x.id), 0) + 1,
    done: false,
    text: clean,
    task: linked,
    created: nowMinute(),
    finished: null,
  };
  const next = [...lines];
  if (micros.length) {
    const at = Math.max(...micros.map((x) => x.line)) + 1;
    next.splice(at, 0, serializeMicroLine(m));
  } else {
    const at = span[1] !== null ? span[1] + 1 : next.length;
    next.splice(at, 0, "", HEADING, "", serializeMicroLine(m));
  }
  return finalizeLines(next);
}

export function toggleMicroTask(content, id) {
  const { lines, micros } = parseMicroTasks(content);
  const m = micros.find((x) => x.id === id);
  if (!m) return content;
  m.done = !m.done;
  m.finished = m.done ? nowMinute() : null;
  const next = [...lines];
  next[m.line] = serializeMicroLine(m);
  return finalizeLines(next);
}

export function linkMicroTask(content, id, taskId) {
  const { lines, micros } = parseMicroTasks(content);
  const m = micros.find((x) => x.id === id);
  if (!m) return content;
  m.task = taskId || null;
  const next = [...lines];
  next[m.line] = serializeMicroLine(m);
  return finalizeLines(next);
}

export function removeMicroTask(content, id) {
  const { lines, micros } = parseMicroTasks(content);
  const m = micros.find((x) => x.id === id);
  if (!m) return content;
  const next = lines.filter((_, idx) => idx !== m.line);
  return finalizeLines(next);
}

export function clearDoneMicroTasks(content) {
  const { lines, micros } = parseMicroTasks(content);
  const drop = new Set(micros.filter((m) => m.done).map((m) => m.line));
  if (!drop.size) return content;
  const next = lines.filter((_, idx) => !drop.has(idx));
  return finalizeLines(next);
}
