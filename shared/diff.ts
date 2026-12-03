export type DiffLineKind = "context" | "add" | "remove" | "hunk";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
}

export interface TextSpan {
  text: string;
  changed: boolean;
}

export interface ReplacementChunk {
  oldText: string;
  newText: string;
  startLine?: number;
}

export interface EditToolData {
  name: string;
  status: string;
  callId?: string;
  filePath?: string;
  oldString?: string;
  newString?: string;
  unifiedDiff?: string;
  chunks?: ReplacementChunk[];
  error?: string;
  phase?: "streaming" | "complete";
}

const EDIT_TOOL_NAMES = new Set([
  "edit",
  "edit_file",
  "file_edit",
  "str_replace_editor",
  "str_replace_based_edit_tool",
  "replace_file_content",
  "multi_replace_file_content",
  "apply_patch",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown> | undefined, ...keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.length > 0) return val;
  }
  return undefined;
}

function anyStringField(record: Record<string, unknown> | undefined, ...keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string") return val;
  }
  return undefined;
}

function extractPatchFilePath(patch: string): string | undefined {
  const applyMatch = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+(.+)$/m.exec(patch);
  if (applyMatch?.[1]) return applyMatch[1].trim();
  const plusMatch = /^\+\+\+\s+(?:b\/)?([^\t\r\n]+)/m.exec(patch);
  if (plusMatch?.[1] && plusMatch[1] !== "/dev/null") return plusMatch[1].trim();
  const minusMatch = /^---\s+(?:a\/)?([^\t\r\n]+)/m.exec(patch);
  if (minusMatch?.[1] && minusMatch[1] !== "/dev/null") return minusMatch[1].trim();
  return undefined;
}

function looksLikeDiff(text: string): boolean {
  return (
    /^@@\s+-\d+/m.test(text) ||
    (/^\*\*\*\s+(?:Update|Add|Delete)\s+File:/m.test(text) && /^[+-]/m.test(text)) ||
    (/^---\s+/m.test(text) && /^\+\+\+\s+/m.test(text))
  );
}

function extractOutputText(output: unknown): string | undefined {
  if (typeof output === "string" && output.length > 0) return output;
  if (!isRecord(output)) return undefined;
  return stringField(output, "diff", "unifiedDiff", "stdout", "text", "content");
}

function extractReplacementChunks(input: Record<string, unknown> | undefined): ReplacementChunk[] | undefined {
  const raw = input?.ReplacementChunks ?? input?.replacementChunks ?? input?.chunks;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const chunks: ReplacementChunk[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const oldText = anyStringField(entry, "TargetContent", "targetContent", "oldString", "old_string") ?? "";
    const newText = anyStringField(entry, "ReplacementContent", "replacementContent", "newString", "new_string") ?? "";
    const startLine = typeof entry.StartLine === "number" && Number.isFinite(entry.StartLine)
      ? Math.max(1, Math.floor(entry.StartLine))
      : typeof entry.startLine === "number" && Number.isFinite(entry.startLine)
        ? Math.max(1, Math.floor(entry.startLine))
        : undefined;
    chunks.push({ oldText, newText, ...(startLine !== undefined ? { startLine } : {}) });
  }
  return chunks.length > 0 ? chunks : undefined;
}

export function isEditToolCall(item: unknown): boolean {
  if (!isRecord(item) || item.type !== "tool_call") return false;
  const detail = isRecord(item.detail) ? item.detail : undefined;
  if (detail?.type === "edit") return true;
  if (detail?.type && detail.type !== "unknown") return false;
  const rawName = typeof item.name === "string" ? item.name.toLowerCase() : "";
  const bareName = rawName.includes("__") ? rawName.split("__").pop() ?? rawName : rawName;
  if (EDIT_TOOL_NAMES.has(bareName)) return true;
  if (bareName.endsWith("_edit") || bareName.endsWith("_edit_file")) return true;
  return false;
}

export function extractEditPayload(
  item: unknown,
  phase?: "streaming" | "complete",
): EditToolData | null {
  if (!isEditToolCall(item) || !isRecord(item)) return null;

  const name = typeof item.name === "string" ? item.name : "edit";
  const status = typeof item.status === "string" ? item.status : "completed";
  const callId = typeof item.callId === "string" ? item.callId : undefined;
  const detail = isRecord(item.detail) ? item.detail : undefined;
  const input = isRecord(detail?.input) ? detail.input : undefined;

  let unifiedDiff =
    stringField(detail, "unifiedDiff", "diff") ??
    stringField(input, "unifiedDiff", "diff", "patch");

  if (!unifiedDiff) {
    const patchInput = stringField(input, "input");
    if (patchInput && looksLikeDiff(patchInput)) {
      unifiedDiff = patchInput;
    } else {
      const outputText = extractOutputText(detail?.output);
      if (outputText && looksLikeDiff(outputText)) {
        unifiedDiff = outputText;
      }
    }
  }

  const oldString =
    anyStringField(detail, "oldString") ??
    anyStringField(input, "oldString", "old_string", "old_str", "TargetContent", "oldText");
  const newString =
    anyStringField(detail, "newString") ??
    anyStringField(input, "newString", "new_string", "new_str", "ReplacementContent", "newText");
  const chunks = extractReplacementChunks(input);

  const filePath =
    stringField(detail, "filePath", "path") ??
    stringField(input, "filePath", "file_path", "path", "TargetFile", "target_file") ??
    (unifiedDiff ? extractPatchFilePath(unifiedDiff) : undefined);

  let error: string | undefined;
  if (item.error !== null && item.error !== undefined) {
    if (typeof item.error === "string") {
      error = item.error;
    } else if (isRecord(item.error) && typeof item.error.message === "string") {
      error = item.error.message;
    } else {
      try {
        error = JSON.stringify(item.error);
      } catch {
        error = String(item.error);
      }
    }
  }

  return {
    name,
    status,
    ...(callId ? { callId } : {}),
    ...(filePath ? { filePath } : {}),
    ...(oldString !== undefined ? { oldString } : {}),
    ...(newString !== undefined ? { newString } : {}),
    ...(unifiedDiff ? { unifiedDiff } : {}),
    ...(chunks ? { chunks } : {}),
    ...(error ? { error } : {}),
    ...(phase ? { phase } : {}),
  };
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

export function parseUnifiedDiff(raw: string): DiffResult {
  const lines: DiffLine[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let oldLine = 1;
  let newLine = 1;
  let inHunk = false;

  const rawLines = raw.replace(/\r\n/g, "\n").split("\n");
  // Trim single trailing empty string from trailing newline
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  for (const line of rawLines) {
    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("*** Begin Patch") ||
      line.startsWith("*** End Patch") ||
      line.startsWith("*** Update File:") ||
      line.startsWith("*** Add File:") ||
      line.startsWith("*** Delete File:")
    ) {
      continue;
    }
    if (!inHunk && (line.startsWith("--- ") || line.startsWith("+++ "))) {
      continue;
    }

    const hunkMatch = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/.exec(line);
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1] ?? "1", 10);
      newLine = Number.parseInt(hunkMatch[2] ?? "1", 10);
      inHunk = true;
      lines.push({ kind: "hunk", text: line, oldLine: null, newLine: null });
      continue;
    }

    if (line.startsWith("@@")) {
      inHunk = true;
      lines.push({ kind: "hunk", text: line, oldLine: null, newLine: null });
      continue;
    }

    if (line === "\\ No newline at end of file") {
      continue;
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      addedCount += 1;
      lines.push({ kind: "add", text: line.slice(1), oldLine: null, newLine });
      newLine += 1;
      continue;
    }

    if (line.startsWith("-") && !line.startsWith("---")) {
      removedCount += 1;
      lines.push({ kind: "remove", text: line.slice(1), oldLine, newLine: null });
      oldLine += 1;
      continue;
    }

    if (line.startsWith(" ")) {
      lines.push({ kind: "context", text: line.slice(1), oldLine, newLine });
      oldLine += 1;
      newLine += 1;
      continue;
    }

    if (inHunk) {
      lines.push({ kind: "context", text: line, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { lines, addedCount, removedCount };
}

interface RawOp {
  kind: "context" | "add" | "remove";
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

const MAX_LCS_CELLS = 250_000;

function computeRawOps(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number,
): RawOp[] {
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({
      kind: "context",
      text: oldLines[i] ?? "",
      oldLine: oldOffset + i,
      newLine: newOffset + i,
    });
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);
  const m = oldMid.length;
  const n = newMid.length;

  if (m === 0 && n === 0) {
    return ops;
  }

  if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      ops.push({
        kind: "add",
        text: newMid[j] ?? "",
        oldLine: null,
        newLine: newOffset + prefix + j,
      });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      ops.push({
        kind: "remove",
        text: oldMid[i] ?? "",
        oldLine: oldOffset + prefix + i,
        newLine: null,
      });
    }
  } else if (m * n > MAX_LCS_CELLS) {
    // Safety fallback for huge edits so the UI stays responsive.
    for (let i = 0; i < m; i += 1) {
      ops.push({
        kind: "remove",
        text: oldMid[i] ?? "",
        oldLine: oldOffset + prefix + i,
        newLine: null,
      });
    }
    for (let j = 0; j < n; j += 1) {
      ops.push({
        kind: "add",
        text: newMid[j] ?? "",
        oldLine: null,
        newLine: newOffset + prefix + j,
      });
    }
  } else {
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i -= 1) {
      const rowStart = i * cols;
      const nextRowStart = (i + 1) * cols;
      const oldLineText = oldMid[i];
      for (let j = n - 1; j >= 0; j -= 1) {
        if (oldLineText === newMid[j]) {
          dp[rowStart + j] = (dp[nextRowStart + j + 1] ?? 0) + 1;
        } else {
          const down = dp[nextRowStart + j] ?? 0;
          const right = dp[rowStart + j + 1] ?? 0;
          dp[rowStart + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldMid[i] === newMid[j]) {
        ops.push({
          kind: "context",
          text: oldMid[i] ?? "",
          oldLine: oldOffset + prefix + i,
          newLine: newOffset + prefix + j,
        });
        i += 1;
        j += 1;
      } else {
        const down = dp[(i + 1) * cols + j] ?? 0;
        const right = dp[i * cols + (j + 1)] ?? 0;
        if (down >= right) {
          ops.push({
            kind: "remove",
            text: oldMid[i] ?? "",
            oldLine: oldOffset + prefix + i,
            newLine: null,
          });
          i += 1;
        } else {
          ops.push({
            kind: "add",
            text: newMid[j] ?? "",
            oldLine: null,
            newLine: newOffset + prefix + j,
          });
          j += 1;
        }
      }
    }
    while (i < m) {
      ops.push({
        kind: "remove",
        text: oldMid[i] ?? "",
        oldLine: oldOffset + prefix + i,
        newLine: null,
      });
      i += 1;
    }
    while (j < n) {
      ops.push({
        kind: "add",
        text: newMid[j] ?? "",
        oldLine: null,
        newLine: newOffset + prefix + j,
      });
      j += 1;
    }
  }

  for (let k = 0; k < suffix; k += 1) {
    const oldIdx = oldLines.length - suffix + k;
    const newIdx = newLines.length - suffix + k;
    ops.push({
      kind: "context",
      text: oldLines[oldIdx] ?? "",
      oldLine: oldOffset + oldIdx,
      newLine: newOffset + newIdx,
    });
  }

  return ops;
}

function groupOpsIntoHunks(ops: RawOp[], contextLines: number): DiffResult {
  const changeIndices: number[] = [];
  let addedCount = 0;
  let removedCount = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (!op) continue;
    if (op.kind === "add") {
      addedCount += 1;
      changeIndices.push(i);
    } else if (op.kind === "remove") {
      removedCount += 1;
      changeIndices.push(i);
    }
  }

  if (changeIndices.length === 0) {
    return {
      lines: ops.map((op) => ({ ...op })),
      addedCount: 0,
      removedCount: 0,
    };
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const lines: DiffLine[] = [];
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end + 1);
    let oldStart = 0;
    let newStart = 0;
    let oldCount = 0;
    let newCount = 0;
    for (const op of slice) {
      if (op.oldLine !== null) {
        if (oldStart === 0) oldStart = op.oldLine;
        oldCount += 1;
      }
      if (op.newLine !== null) {
        if (newStart === 0) newStart = op.newLine;
        newCount += 1;
      }
    }
    if (oldStart === 0) oldStart = 1;
    if (newStart === 0) newStart = 1;
    lines.push({
      kind: "hunk",
      text: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      oldLine: null,
      newLine: null,
    });
    for (const op of slice) {
      lines.push(op);
    }
  }

  return { lines, addedCount, removedCount };
}

export function buildLineDiff(
  oldText: string,
  newText: string,
  contextLines = 3,
  oldOffset = 1,
  newOffset = 1,
): DiffResult {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const ops = computeRawOps(oldLines, newLines, oldOffset, newOffset);
  return groupOpsIntoHunks(ops, contextLines);
}

export function buildDiffFromPayload(data: EditToolData): DiffResult | null {
  if (data.unifiedDiff) {
    const parsed = parseUnifiedDiff(data.unifiedDiff);
    if (parsed.lines.length > 0) return parsed;
  }

  if (data.chunks && data.chunks.length > 0) {
    const lines: DiffLine[] = [];
    let addedCount = 0;
    let removedCount = 0;
    for (const chunk of data.chunks) {
      const start = chunk.startLine ?? 1;
      const chunkDiff = buildLineDiff(chunk.oldText, chunk.newText, 3, start, start);
      lines.push(...chunkDiff.lines);
      addedCount += chunkDiff.addedCount;
      removedCount += chunkDiff.removedCount;
    }
    return lines.length > 0 ? { lines, addedCount, removedCount } : null;
  }

  if (data.oldString !== undefined || data.newString !== undefined) {
    const built = buildLineDiff(data.oldString ?? "", data.newString ?? "");
    return built.lines.length > 0 ? built : null;
  }

  return null;
}

export function formatDiffAsUnifiedText(diff: DiffResult, filePath?: string): string {
  const header = filePath ? [`--- a/${filePath}`, `+++ b/${filePath}`] : [];
  const body = diff.lines.map((line) => {
    switch (line.kind) {
      case "hunk":
        return line.text;
      case "add":
        return `+${line.text}`;
      case "remove":
        return `-${line.text}`;
      case "context":
        return ` ${line.text}`;
    }
  });
  return [...header, ...body].join("\n");
}

export function computeIntralineSpans(
  removed: string,
  added: string,
): { removedSpans: TextSpan[]; addedSpans: TextSpan[] } {
  if (removed === added || removed.length > 400 || added.length > 400) {
    return {
      removedSpans: [{ text: removed, changed: false }],
      addedSpans: [{ text: added, changed: false }],
    };
  }

  let prefix = 0;
  while (prefix < removed.length && prefix < added.length && removed[prefix] === added[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < removed.length - prefix &&
    suffix < added.length - prefix &&
    removed[removed.length - 1 - suffix] === added[added.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  // Only highlight intraline changes if there's meaningful unchanged context
  if (prefix === 0 && suffix === 0) {
    return {
      removedSpans: [{ text: removed, changed: false }],
      addedSpans: [{ text: added, changed: false }],
    };
  }

  const buildSpans = (text: string): TextSpan[] => {
    const spans: TextSpan[] = [];
    if (prefix > 0) spans.push({ text: text.slice(0, prefix), changed: false });
    const midEnd = text.length - suffix;
    if (midEnd > prefix) spans.push({ text: text.slice(prefix, midEnd), changed: true });
    if (suffix > 0) spans.push({ text: text.slice(midEnd), changed: false });
    return spans;
  };

  return {
    removedSpans: buildSpans(removed),
    addedSpans: buildSpans(added),
  };
}
