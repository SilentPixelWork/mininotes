import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown, toggleCheckboxInBody } from "../src/markdown.js";
import { parseTodoNote, serializeTodoNote } from "../src/td.js";
import { addMicroTask, parseMicroTasks, toggleMicroTask } from "../src/tdm.js";
import { addHabit, parseHabitsNote, toggleHabitToday } from "../src/habits.js";

test("markdown escapes raw HTML and only links http(s) URLs", () => {
  const html = renderMarkdown('<img src=x onerror="alert(1)"> [x](javascript:alert(1)) https://a.com/?q="b"');
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /href="javascript/);
  assert.match(html, /href="https:\/\/a\.com\/\?q=&quot;b&quot;"/);
});

test("checkbox toggling targets the exact body line", () => {
  const body = "# T\n- [ ] one\n- [x] two";
  const html = renderMarkdown(body);
  assert.match(html, /data-line="1"/);
  assert.equal(toggleCheckboxInBody(body, 1), "# T\n- [x] one\n- [x] two");
  assert.equal(toggleCheckboxInBody(body, 2), "# T\n- [ ] one\n- [ ] two");
});

const TODO = [
  "---",
  "id: 8b",
  "modified: 2026-01-01 10:00",
  "---",
  "",
  "# todo system",
  "",
  "- 1 || QUEUED || H || work,deep || proj || write report || created 01/12/2026 09:00 || est 2h00m",
  "- 2 || DONE || M || home || house || fix sink || created 01/12/2026 09:00 || clock 01/12/2026 09:00-10:30, 11:00-11:45 || done 01/12/2026 11:45",
  "",
  "## micro tasks",
  "",
  "- [ ] 1 || buy tape || task 2 || created 01/12/2026 09:05",
].join("\n");

test("td parse -> serialize round-trips task lines byte for byte", () => {
  const { lines, tasks, span } = parseTodoNote(TODO);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[1].clock.length, 2);
  const out = serializeTodoNote(lines, tasks, span);
  const strip = (s) => s.replace(/^modified: .*$/m, "modified: M");
  assert.equal(strip(out), strip(TODO));
});

test("tdm add and toggle keep the rest of the file intact", () => {
  const added = addMicroTask(TODO, "second", { noLink: true });
  const { micros } = parseMicroTasks(added);
  assert.deepEqual(micros.map((m) => [m.id, m.text, m.task]), [
    [1, "buy tape", 2],
    [2, "second", null],
  ]);
  const toggled = toggleMicroTask(added, 2);
  assert.equal(parseMicroTasks(toggled).micros[1].done, true);
  assert.equal(parseTodoNote(toggled).tasks.length, 2);
});

test("habits add + toggle today", () => {
  const base = "---\nmodified: x\n---\n\n# habits\n";
  const withHabit = addHabit(base, "read");
  const { habits } = parseHabitsNote(withHabit);
  assert.equal(habits.length, 1);
  const done = toggleHabitToday(withHabit, 1);
  assert.equal(parseHabitsNote(done).habits[0].tracks, "1");
  assert.throws(() => addHabit(withHabit, "READ"));
});
