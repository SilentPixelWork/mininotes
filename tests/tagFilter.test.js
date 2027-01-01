import { test } from "node:test";
import assert from "node:assert/strict";
import { countTags, createTagFilter, matchesTagFilter, pruneTagFilter } from "../src/ui/tagFilter.js";

test("tag filter: off, any, all", () => {
  const f = createTagFilter();
  assert.equal(matchesTagFilter([], f), true);
  f.tags = new Set(["a", "b"]);
  assert.equal(matchesTagFilter(["a"], f), true);
  assert.equal(matchesTagFilter(["c"], f), false);
  assert.equal(matchesTagFilter([], f), false);
  f.mode = "all";
  assert.equal(matchesTagFilter(["a"], f), false);
  assert.equal(matchesTagFilter(["b", "a", "c"], f), true);
});

test("tag filter: forgets tags that no longer exist, counts tags", () => {
  const f = createTagFilter();
  f.tags = new Set(["a", "gone"]);
  pruneTagFilter(f, ["a", "b"]);
  assert.deepEqual([...f.tags], ["a"]);
  assert.deepEqual([...countTags([["a", "b"], ["a"], []])], [["a", 2], ["b", 1]]);
});
