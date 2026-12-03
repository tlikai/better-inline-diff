import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDiffFromPayload,
  buildLineDiff,
  computeIntralineSpans,
  extractEditPayload,
  formatDiffAsUnifiedText,
  parseUnifiedDiff,
} from "../shared/diff.ts";

test("parseUnifiedDiff parses headers, hunks, and line numbers", () => {
  const raw = [
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -10,4 +10,5 @@ export function run() {",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 3;",
    "+const c = 4;",
    " return a + b;",
  ].join("\n");

  const diff = parseUnifiedDiff(raw);
  assert.equal(diff.addedCount, 2);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.lines.length, 6);
  assert.deepEqual(diff.lines[0], {
    kind: "hunk",
    text: "@@ -10,4 +10,5 @@ export function run() {",
    oldLine: null,
    newLine: null,
  });
  assert.deepEqual(diff.lines[1], { kind: "context", text: "const a = 1;", oldLine: 10, newLine: 10 });
  assert.deepEqual(diff.lines[2], { kind: "remove", text: "const b = 2;", oldLine: 11, newLine: null });
  assert.deepEqual(diff.lines[3], { kind: "add", text: "const b = 3;", oldLine: null, newLine: 11 });
  assert.deepEqual(diff.lines[4], { kind: "add", text: "const c = 4;", oldLine: null, newLine: 12 });
  assert.deepEqual(diff.lines[5], { kind: "context", text: "return a + b;", oldLine: 12, newLine: 13 });
});

test("buildLineDiff computes hunks from oldString and newString", () => {
  const oldText = ["line 1", "line 2", "line 3", "line 4", "line 5", "line 6", "line 7", "line 8", "line 9"].join("\n");
  const newText = ["line 1", "line 2", "line 3", "line 4 updated", "line 5", "line 6", "line 7", "line 8", "line 9"].join("\n");

  const diff = buildLineDiff(oldText, newText, 2);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.lines[0]?.kind, "hunk");
  assert.equal(diff.lines[0]?.text, "@@ -2,5 +2,5 @@");
  assert.equal(diff.lines.some((l) => l.kind === "remove" && l.text === "line 4" && l.oldLine === 4), true);
  assert.equal(diff.lines.some((l) => l.kind === "add" && l.text === "line 4 updated" && l.newLine === 4), true);
});

test("extractEditPayload handles Paseo native edit detail and skips non-edit tools", () => {
  const readItem = {
    type: "tool_call",
    callId: "c1",
    name: "read",
    status: "completed",
    error: null,
    detail: { type: "read", filePath: "/repo/a.ts", content: "hello" },
  };
  assert.equal(extractEditPayload(readItem, "complete"), null);

  const editItem = {
    type: "tool_call",
    callId: "c2",
    name: "edit",
    status: "completed",
    error: null,
    detail: {
      type: "edit",
      filePath: "/repo/a.ts",
      oldString: "const x = 1;",
      newString: "const x = 2;",
    },
  };
  const payload = extractEditPayload(editItem, "complete");
  assert.ok(payload);
  assert.equal(payload.filePath, "/repo/a.ts");
  assert.equal(payload.oldString, "const x = 1;");
  assert.equal(payload.newString, "const x = 2;");
  assert.equal(payload.phase, "complete");

  const diff = buildDiffFromPayload(payload);
  assert.ok(diff);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 1);
  assert.match(formatDiffAsUnifiedText(diff, payload.filePath), /\+const x = 2;/);
});

test("extractEditPayload supports unknown detail with ReplacementChunks and apply_patch", () => {
  const multiEdit = {
    type: "tool_call",
    callId: "c3",
    name: "multi_replace_file_content",
    status: "completed",
    error: null,
    detail: {
      type: "unknown",
      input: {
        TargetFile: "/repo/b.ts",
        ReplacementChunks: [
          { StartLine: 5, TargetContent: "foo()", ReplacementContent: "bar()" },
        ],
      },
      output: "ok",
    },
  };
  const payload = extractEditPayload(multiEdit, "complete");
  assert.ok(payload);
  assert.equal(payload.filePath, "/repo/b.ts");
  const diff = buildDiffFromPayload(payload);
  assert.ok(diff);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.lines.find((l) => l.kind === "remove")?.oldLine, 5);

  const applyPatch = {
    type: "tool_call",
    callId: "c4",
    name: "apply_patch",
    status: "completed",
    error: null,
    detail: {
      type: "unknown",
      input: {
        input: [
          "*** Begin Patch",
          "*** Update File: src/index.ts",
          "@@ -1,2 +1,2 @@",
          "-oldLine()",
          "+newLine()",
          "*** End Patch",
        ].join("\n"),
      },
      output: null,
    },
  };
  const patchPayload = extractEditPayload(applyPatch, "complete");
  assert.ok(patchPayload);
  assert.equal(patchPayload.filePath, "src/index.ts");
  const patchDiff = buildDiffFromPayload(patchPayload);
  assert.ok(patchDiff);
  assert.equal(patchDiff.addedCount, 1);
  assert.equal(patchDiff.removedCount, 1);
});

test("computeIntralineSpans isolates changed middle segment", () => {
  const { removedSpans, addedSpans } = computeIntralineSpans(
    "const timeoutMs = 1000;",
    "const timeoutMs = 5000;",
  );
  assert.deepEqual(removedSpans, [
    { text: "const timeoutMs = ", changed: false },
    { text: "1", changed: true },
    { text: "000;", changed: false },
  ]);
  assert.deepEqual(addedSpans, [
    { text: "const timeoutMs = ", changed: false },
    { text: "5", changed: true },
    { text: "000;", changed: false },
  ]);
});
