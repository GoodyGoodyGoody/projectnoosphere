import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLabels } from "./labels.ts";

test("ordinary multi-label", () => {
  assert.deepEqual(parseLabels("bug,docs,ui"), ["bug", "docs", "ui"]);
});

test("empty input returns no labels", () => {
  assert.deepEqual(parseLabels(""), []);
});

test("whitespace-only input returns no labels", () => {
  assert.deepEqual(parseLabels(" \t "), []);
});
