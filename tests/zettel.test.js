import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nextChild,
  nextSibling,
  nextTop,
  parseFrontmatter,
  replaceBodyPreservingFrontmatter,
  touchModifiedField,
  updateFrontmatterFields,
  validateCustomId,
} from "../src/zettel.js";

const STAMP = /^modified: \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/m;

test("nextChild only counts real children, not ids that merely share a string prefix", () => {
  assert.equal(nextChild("1", ["1", "1a", "12", "12c"]), "1b");
  assert.equal(nextChild("1a", ["1", "1a", "1a1", "1aa", "1aa5"]), "1a2");
  assert.equal(nextChild("2", ["1", "2", "21a"]), "2a");
});

test("nextSibling and nextTop", () => {
  assert.equal(nextSibling("1a1", ["1", "1a", "1a1", "1aa", "1aa5"]), "1a2");
  assert.equal(nextSibling("1z", ["1", "1z"]), "1aa");
  assert.equal(nextTop(["1", "2", "10", "10a"]), "11");
  assert.equal(nextTop([]), "1");
});

test("validateCustomId", () => {
  const notes = [{ id: "1" }, { id: "1a" }];
  assert.equal(validateCustomId("1b", notes).ok, true);
  assert.equal(validateCustomId("1a", notes).ok, false);
  assert.equal(validateCustomId("3a", notes).ok, false);
  assert.equal(validateCustomId("x1", notes).ok, false);
});

const NOTE = [
  "---",
  "id: 1a",
  "title: Old title",
  "aliases: [first, second]",
  "tags:",
  "    - alpha",
  "    - beta",
  "source: https://example.com",
  "created: 2026-01-01 10:00",
  "modified: 2026-01-01 10:00",
  "---",
  "",
  "# Old title",
  "",
  "modified: this body line must never change",
].join("\n");

test("updateFrontmatterFields keeps unknown keys, order and list indent", () => {
  const out = updateFrontmatterFields(NOTE, { tags: ["alpha", "gamma"] });
  const lines = out.split("\n");
  assert.deepEqual(lines.slice(0, 9), [
    "---",
    "id: 1a",
    "title: Old title",
    "aliases: [first, second]",
    "tags:",
    "    - alpha",
    "    - gamma",
    "source: https://example.com",
    "created: 2026-01-01 10:00",
  ]);
  assert.match(lines[9], STAMP);
  assert.equal(lines.at(-1), "modified: this body line must never change");
  assert.deepEqual(parseFrontmatter(out).fm.tags, ["alpha", "gamma"]);
});

test("updateFrontmatterFields edits the title line and keeps inline tag style", () => {
  const inline = NOTE.replace("tags:\n    - alpha\n    - beta", "tags: [alpha, beta]");
  const out = updateFrontmatterFields(inline, { title: "New title", tags: [] });
  assert.match(out, /^title: New title$/m);
  assert.match(out, /^tags: \[\]$/m);
  assert.match(out, /^aliases: \[first, second\]$/m);
  assert.match(out, /^source: https:\/\/example.com$/m);
});

test("updateFrontmatterFields inserts missing title/tags and ignores notes without frontmatter", () => {
  const bare = "---\nid: 3\ncreated: 2026-01-01 10:00\n---\nbody";
  const out = updateFrontmatterFields(bare, { title: "T", tags: ["x"] });
  assert.equal(out, "---\nid: 3\ntitle: T\ntags:\n  - x\ncreated: 2026-01-01 10:00\n---\nbody");
  assert.equal(updateFrontmatterFields("# just text", { title: "T" }), "# just text");
});

test("touchModifiedField only touches the frontmatter", () => {
  const noModified = "---\nid: 1\n---\nmodified: keep me";
  assert.equal(touchModifiedField(noModified), noModified);
  const out = touchModifiedField(NOTE);
  assert.match(out.split("\n")[9], STAMP);
  assert.equal(out.split("\n").at(-1), "modified: this body line must never change");
});

test("replaceBodyPreservingFrontmatter round-trips the body", () => {
  const { body } = parseFrontmatter(NOTE);
  const out = replaceBodyPreservingFrontmatter(NOTE, body);
  assert.equal(out.replace(STAMP, "M"), NOTE.replace(STAMP, "M"));
});
