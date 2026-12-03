import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useAgent, useSettings, useTranslation } from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { z } from "zod";
import {
  buildDiffFromPayload,
  computeIntralineSpans,
  formatDiffAsUnifiedText,
  type DiffLine,
  type DiffResult,
  type TextSpan,
} from "../shared/diff";
import { EDIT_DIFF_DEFAULTS, editDiffSettings } from "../shared/settings";
import { messages } from "./i18n";

const replacementChunkSchema = z.object({
  oldText: z.string(),
  newText: z.string(),
  startLine: z.number().int().positive().optional(),
});

export const editDiffItemSchema = z.object({
  name: z.string(),
  status: z.string(),
  callId: z.string().optional(),
  filePath: z.string().optional(),
  oldString: z.string().optional(),
  newString: z.string().optional(),
  unifiedDiff: z.string().optional(),
  chunks: z.array(replacementChunkSchema).optional(),
  error: z.string().optional(),
  phase: z.enum(["streaming", "complete"]).optional(),
});

export type EditDiffItemData = z.infer<typeof editDiffItemSchema>;

type Theme = PluginTimelineItemProps<EditDiffItemData>["theme"];

const WEB_MONO_STACK =
  "SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\"";
const MONO_FONT = Platform.OS === "web" ? WEB_MONO_STACK : Platform.OS === "ios" ? "Menlo" : "monospace";

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(color: string): RgbaColor | null {
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    let hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = [...hex].map((ch) => ch + ch).join("");
    }
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return null;
    const byteAt = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16);
    return {
      r: byteAt(0),
      g: byteAt(2),
      b: byteAt(4),
      a: hex.length === 8 ? byteAt(6) / 255 : 1,
    };
  }
  const match = /^rgba?\(([^)]+)\)$/i.exec(trimmed)?.[1];
  if (!match) return null;
  const parts = match
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  const [r, g, b, a = 1] = parts;
  if (r === undefined || g === undefined || b === undefined || [r, g, b, a].some(Number.isNaN)) {
    return null;
  }
  return { r, g, b, a };
}

function withAlpha(color: string, alpha: number, fallback: string): string {
  const parsed = parseColor(color);
  if (!parsed) return fallback;
  const nextAlpha = Number((parsed.a * alpha).toFixed(3));
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${nextAlpha})`;
}

function mixColor(colorA: string, colorB: string, ratio: number): string {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  if (!a || !b) return colorA;
  const ch = (x: number, y: number) =>
    Math.round(x + (y - x) * ratio)
      .toString(16)
      .padStart(2, "0");
  return `#${ch(a.r, b.r)}${ch(a.g, b.g)}${ch(a.b, b.b)}`;
}

function isDarkColor(color: string): boolean {
  const parsed = parseColor(color);
  if (!parsed) return true;
  return (0.299 * parsed.r + 0.587 * parsed.g + 0.114 * parsed.b) / 255 < 0.5;
}

function formatDisplayPath(filePath: string | undefined, cwd: string | null): string {
  if (!filePath) return "edit";
  const normalizedFile = filePath.replace(/\\/g, "/");
  if (!cwd) return normalizedFile;
  const normalizedCwd = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalizedCwd && normalizedFile.startsWith(`${normalizedCwd}/`)) {
    return normalizedFile.slice(normalizedCwd.length + 1);
  }
  return normalizedFile;
}

function buildIntralineMap(lines: DiffLine[], enabled: boolean): Map<number, TextSpan[]> {
  const map = new Map<number, TextSpan[]>();
  if (!enabled) return map;

  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind !== "remove") {
      index += 1;
      continue;
    }
    const removeStart = index;
    while (index < lines.length && lines[index]?.kind === "remove") index += 1;
    const removeEnd = index;

    const addStart = index;
    while (index < lines.length && lines[index]?.kind === "add") index += 1;
    const addEnd = index;

    const removeCount = removeEnd - removeStart;
    const addCount = addEnd - addStart;
    if (removeCount > 0 && removeCount === addCount) {
      for (let offset = 0; offset < removeCount; offset += 1) {
        const remLine = lines[removeStart + offset];
        const addLine = lines[addStart + offset];
        if (!remLine || !addLine) continue;
        const { removedSpans, addedSpans } = computeIntralineSpans(remLine.text, addLine.text);
        map.set(removeStart + offset, removedSpans);
        map.set(addStart + offset, addedSpans);
      }
    }
  }
  return map;
}

/**
 * Color tokens aligned with Better Paseo's `r0()` and `qte()` so edit rows
 * blend seamlessly with adjacent read/write/shell rows.
 */
interface BetterPaseoTokens {
  isDark: boolean;
  rowHoverBg: string;
  outputBg: string;
  iconQuiet: string;
  iconActive: string;
  targetQuiet: string;
  targetActive: string;
  metaQuiet: string;
  metaActive: string;
  diffAddQuiet: string;
  diffAddActive: string;
  diffDelQuiet: string;
  diffDelActive: string;
  diffAddBg: string;
  diffAddHighlightBg: string;
  diffAddMarker: string;
  diffRemoveBg: string;
  diffRemoveHighlightBg: string;
  diffRemoveMarker: string;
  hunkColor: string;
  lineNumberColor: string;
}

function createBetterPaseoTokens(theme: Theme): BetterPaseoTokens {
  const { colors } = theme;
  const isDark = isDarkColor(colors.surface0);
  const success = colors.statusSuccess || (isDark ? "#4cb782" : "#1f8a5b");
  const danger = colors.statusDanger;
  return {
    isDark,
    rowHoverBg: withAlpha(colors.foreground, isDark ? 0.08 : 0.06, "rgba(128,128,128,0.08)"),
    outputBg: mixColor(colors.surface1, colors.surface0, 0.3),
    iconQuiet: mixColor(colors.foregroundMuted, colors.surface0, 0.3),
    iconActive: colors.foregroundMuted,
    targetQuiet: colors.foregroundMuted,
    targetActive: colors.foreground,
    metaQuiet: mixColor(colors.foregroundMuted, colors.surface0, 0.1),
    metaActive: colors.foregroundMuted,
    diffAddQuiet: mixColor(success, colors.foregroundMuted, 0.35),
    diffAddActive: success,
    diffDelQuiet: mixColor(danger, colors.foregroundMuted, 0.35),
    diffDelActive: danger,
    diffAddBg: withAlpha(success, 0.14, "rgba(76, 183, 130, 0.14)"),
    diffAddHighlightBg: withAlpha(success, 0.3, "rgba(76, 183, 130, 0.3)"),
    diffAddMarker: success,
    diffRemoveBg: withAlpha(danger, 0.14, "rgba(239, 68, 68, 0.14)"),
    diffRemoveHighlightBg: withAlpha(danger, 0.3, "rgba(239, 68, 68, 0.3)"),
    diffRemoveMarker: danger,
    hunkColor: withAlpha(colors.foregroundMuted, 0.7, colors.foregroundMuted),
    lineNumberColor: withAlpha(colors.foregroundMuted, 0.55, colors.foregroundMuted),
  };
}

function DiffCodeLine({
  line,
  spans,
  showLineNumbers,
  gutterWidth,
  wrap,
  theme,
  tokens,
}: {
  line: DiffLine;
  spans: TextSpan[] | undefined;
  showLineNumbers: boolean;
  gutterWidth: number;
  wrap: boolean;
  theme: Theme;
  tokens: BetterPaseoTokens;
}) {
  if (line.kind === "hunk") {
    return (
      <View style={styles.diffRow}>
        <Text
          selectable
          style={[
            styles.hunkText,
            { color: tokens.hunkColor },
            Platform.OS === "web" ? ({ whiteSpace: wrap ? "pre-wrap" : "pre" } as never) : null,
          ]}
        >
          {line.text}
        </Text>
      </View>
    );
  }

  const rowBg =
    line.kind === "add"
      ? tokens.diffAddBg
      : line.kind === "remove"
        ? tokens.diffRemoveBg
        : undefined;
  const spanHighlightBg =
    line.kind === "add"
      ? tokens.diffAddHighlightBg
      : line.kind === "remove"
        ? tokens.diffRemoveHighlightBg
        : undefined;
  const marker = line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " ";
  const markerColor =
    line.kind === "add"
      ? tokens.diffAddMarker
      : line.kind === "remove"
        ? tokens.diffRemoveMarker
        : tokens.lineNumberColor;

  const oldNum = line.oldLine !== null ? String(line.oldLine) : "";
  const newNum = line.newLine !== null ? String(line.newLine) : "";

  return (
    <View style={[styles.diffRow, rowBg ? { backgroundColor: rowBg } : null]}>
      {showLineNumbers ? (
        <View style={styles.gutter}>
          <View style={[styles.lineNumCell, { width: gutterWidth }]}>
            <Text style={[styles.lineNum, { color: tokens.lineNumberColor }]}>{oldNum}</Text>
          </View>
          <View style={[styles.lineNumCell, { width: gutterWidth }]}>
            <Text style={[styles.lineNum, { color: tokens.lineNumberColor }]}>{newNum}</Text>
          </View>
        </View>
      ) : null}
      <Text style={[styles.marker, { color: markerColor }]}>{marker}</Text>
      <Text
        selectable
        style={[
          styles.codeText,
          { color: theme.colors.foreground },
          wrap ? styles.codeTextWrap : null,
          Platform.OS === "web" ? ({ whiteSpace: wrap ? "pre-wrap" : "pre" } as never) : null,
        ]}
      >
        {spans ? (
          spans.map((span, idx) =>
            span.changed && spanHighlightBg ? (
              <Text key={idx} style={{ backgroundColor: spanHighlightBg, borderRadius: 2 }}>
                {span.text}
              </Text>
            ) : (
              <Text key={idx}>{span.text}</Text>
            ),
          )
        ) : (
          line.text.length > 0 ? line.text : " "
        )}
      </Text>
    </View>
  );
}

function InlineDiffBlock({
  diff,
  filePath,
  displayPath,
  error,
  isRunning,
  showLineNumbers,
  intralineDiff,
  defaultWrap,
  theme,
  tokens,
}: {
  diff: DiffResult | null;
  filePath: string | undefined;
  displayPath: string;
  error: string | undefined;
  isRunning: boolean;
  showLineNumbers: boolean;
  intralineDiff: boolean;
  defaultWrap: boolean;
  theme: Theme;
  tokens: BetterPaseoTokens;
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const { height: windowHeight } = useWindowDimensions();
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const wrap = wrapOverride ?? defaultWrap;

  const intralineMap = useMemo(
    () => (diff ? buildIntralineMap(diff.lines, intralineDiff) : new Map<number, TextSpan[]>()),
    [diff, intralineDiff],
  );

  const gutterWidth = useMemo(() => {
    if (!diff) return 20;
    let maxNum = 1;
    for (const line of diff.lines) {
      if (line.oldLine !== null && line.oldLine > maxNum) maxNum = line.oldLine;
      if (line.newLine !== null && line.newLine > maxNum) maxNum = line.newLine;
    }
    const digits = Math.max(2, String(maxNum).length);
    return digits * 7.2 + 4;
  }, [diff]);

  const maxDiffHeight = Math.max(180, Math.min(440, Math.round(windowHeight * 0.48)));

  const handleCopyDiff = useCallback(() => {
    if (!diff) return;
    const text = formatDiffAsUnifiedText(diff, filePath ?? displayPath);
    void copyText(text)
      .then(() => toast.show(t("copiedDiff")))
      .catch(() => toast.error(t("copyFailed")));
  }, [diff, filePath, displayPath, toast, t]);

  const handleCopyPath = useCallback(() => {
    const value = filePath ?? displayPath;
    void copyText(value)
      .then(() => toast.show(t("copiedPath")))
      .catch(() => toast.error(t("copyFailed")));
  }, [filePath, displayPath, toast, t]);

  const linesContent = diff ? (
    <View style={wrap ? styles.linesWrapContainer : styles.linesScrollContainer}>
      {diff.lines.map((line, idx) => (
        <DiffCodeLine
          key={idx}
          line={line}
          spans={intralineMap.get(idx)}
          showLineNumbers={showLineNumbers}
          gutterWidth={gutterWidth}
          wrap={wrap}
          theme={theme}
          tokens={tokens}
        />
      ))}
    </View>
  ) : null;

  return (
    <View style={[styles.outputBlock, { backgroundColor: tokens.outputBg }]}>
      <View style={styles.blockHeader}>
        <Pressable
          onPress={handleCopyPath}
          style={styles.blockPathBtn}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={t("copyPath")}
        >
          <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.blockPathText, { color: theme.colors.foregroundMuted }]}>
            {displayPath}
          </Text>
        </Pressable>
        {diff && diff.lines.length > 0 ? (
          <View style={styles.blockActions}>
            <Pressable
              onPress={() => setWrapOverride(!wrap)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={wrap ? t("noWrap") : t("wrap")}
              style={styles.blockActionBtn}
            >
              <Text style={[styles.blockActionText, { color: theme.colors.foregroundMuted }]}>
                {wrap ? t("noWrap") : t("wrap")}
              </Text>
            </Pressable>
            <Pressable
              onPress={handleCopyDiff}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t("copyDiff")}
              style={styles.blockActionBtn}
            >
              <Icon name="Copy" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}
      </View>

      {diff && diff.lines.length > 0 ? (
        <ScrollView style={{ maxHeight: maxDiffHeight }} nestedScrollEnabled showsVerticalScrollIndicator>
          {wrap ? (
            linesContent
          ) : (
            <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator contentContainerStyle={styles.horizontalContent}>
              {linesContent}
            </ScrollView>
          )}
        </ScrollView>
      ) : (
        <Text style={[styles.emptyText, { color: theme.colors.foregroundMuted }]}>
          {isRunning ? t("editingFile") : diff ? t("noChanges") : t("noDiffContent")}
        </Text>
      )}

      {error ? (
        <Text selectable style={[styles.errorText, { color: theme.colors.statusDanger }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

class RowErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  override state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  override render(): ReactNode {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function EditDiffRowInner({
  agentId,
  item,
  theme,
  layout,
}: PluginTimelineItemProps<EditDiffItemData>) {
  const { t } = useTranslation(messages);
  const settingsState = useSettings(editDiffSettings);
  const prefs = settingsState.status === "ready" ? settingsState.values : EDIT_DIFF_DEFAULTS;
  const cwd = useAgent(agentId, (agent) => agent.cwd);
  const data = item.data;

  const [expanded, setExpanded] = useState(prefs.defaultExpanded);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    setExpanded((prev) => (prev ? prev : prefs.defaultExpanded));
  }, [prefs.defaultExpanded]);

  const tokens = useMemo(() => createBetterPaseoTokens(theme), [theme]);
  const diff = useMemo(() => buildDiffFromPayload(data), [data]);
  const displayPath = useMemo(() => formatDisplayPath(data.filePath, cwd), [data.filePath, cwd]);
  const isRunning = data.status === "running";
  const isFailed = data.status === "failed";
  const isCanceled = data.status === "canceled";
  const isLoud = hovered || expanded;

  const iconColor = isFailed
    ? theme.colors.statusDanger
    : isRunning
      ? theme.colors.accent
      : isLoud
        ? tokens.iconActive
        : tokens.iconQuiet;

  const targetColor = isFailed
    ? theme.colors.statusDanger
    : isLoud
      ? tokens.targetActive
      : isRunning
        ? tokens.targetActive
        : tokens.targetQuiet;

  const metaColor = isFailed
    ? theme.colors.statusDanger
    : isLoud
      ? tokens.metaActive
      : tokens.metaQuiet;

  const addColor = isLoud ? tokens.diffAddActive : tokens.diffAddQuiet;
  const delColor = isLoud ? tokens.diffDelActive : tokens.diffDelQuiet;

  const statusLabel = isRunning
    ? t("statusRunning")
    : isFailed
      ? t("statusFailed")
      : isCanceled
        ? t("statusCanceled")
        : null;

  const canExpand = Boolean(diff || data.error || isRunning || data.filePath);
  const showVerb = prefs.showVerbLabel || !data.filePath;

  return (
    <View style={styles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${t("editVerb")} ${displayPath}`}
        onPress={() => {
          if (canExpand) setExpanded((prev) => !prev);
        }}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        hitSlop={4}
        style={({ pressed }) => [
          styles.headerRow,
          { minHeight: layout.compact ? 28 : 26 },
          hovered || pressed ? { backgroundColor: tokens.rowHoverBg } : null,
        ]}
      >
        <View style={styles.leadingSlot}>
          <Icon
            name={isFailed ? "AlertCircle" : "Pencil"}
            size={14}
            color={iconColor}
          />
        </View>
        {showVerb ? (
          <Text style={[styles.verb, { color: targetColor }]}>{t("editVerb")}</Text>
        ) : null}
        {data.filePath ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.targetPath, { color: targetColor }]}
          >
            {displayPath}
          </Text>
        ) : null}
        <View style={styles.metaGroup}>
          {diff && (diff.addedCount > 0 || diff.removedCount > 0) ? (
            <Text style={styles.diffStatText}>
              {diff.addedCount > 0 ? <Text style={{ color: addColor }}>{`+${diff.addedCount}`}</Text> : null}
              {diff.addedCount > 0 && diff.removedCount > 0 ? " " : null}
              {diff.removedCount > 0 ? <Text style={{ color: delColor }}>{`\u2212${diff.removedCount}`}</Text> : null}
            </Text>
          ) : null}
          {statusLabel ? (
            <Text style={[styles.metaText, { color: metaColor }]}>{statusLabel}</Text>
          ) : null}
          {canExpand ? (
            <View style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }], opacity: isLoud ? 0.85 : 0.45 }}>
              <Icon name="ChevronRight" size={12} color={metaColor} />
            </View>
          ) : null}
        </View>
      </Pressable>

      {expanded ? (
        <InlineDiffBlock
          diff={diff}
          filePath={data.filePath}
          displayPath={displayPath}
          error={data.error}
          isRunning={isRunning}
          showLineNumbers={prefs.showLineNumbers}
          intralineDiff={prefs.intralineDiff}
          defaultWrap={prefs.wrapLines}
          theme={theme}
          tokens={tokens}
        />
      ) : null}
    </View>
  );
}

export function EditDiffRow(props: PluginTimelineItemProps<EditDiffItemData>) {
  return (
    <RowErrorBoundary
      fallback={
        <View style={styles.container}>
          <Text style={[styles.emptyText, { color: props.theme.colors.statusDanger }]}>
            {`Edit ${props.item.data.filePath ?? ""}`}
          </Text>
        </View>
      }
    >
      <EditDiffRowInner {...props} />
    </RowErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    marginVertical: 0,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginHorizontal: -8,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  leadingSlot: {
    width: 16,
    paddingRight: 2,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  verb: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
    flexShrink: 0,
  },
  targetPath: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: MONO_FONT,
  },
  metaGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    marginLeft: "auto",
  },
  diffStatText: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: MONO_FONT,
    fontVariant: ["tabular-nums"],
  },
  metaText: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: MONO_FONT,
    fontVariant: ["tabular-nums"],
  },
  outputBlock: {
    marginLeft: 20,
    marginTop: 2,
    marginBottom: 6,
    borderRadius: 6,
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 12,
    gap: 6,
  },
  blockHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    minHeight: 20,
  },
  blockPathBtn: {
    flex: 1,
    minWidth: 0,
  },
  blockPathText: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: MONO_FONT,
  },
  blockActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
  },
  blockActionBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  blockActionText: {
    fontSize: 12,
    lineHeight: 16,
  },
  horizontalContent: {
    minWidth: "100%",
  },
  linesWrapContainer: {
    width: "100%",
  },
  linesScrollContainer: {
    minWidth: "100%",
  },
  diffRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingRight: 8,
    borderRadius: 2,
    minHeight: 18,
  },
  gutter: {
    flexDirection: "row",
    paddingRight: 6,
    flexShrink: 0,
  },
  lineNumCell: {
    alignItems: "flex-end",
    justifyContent: "flex-start",
    paddingRight: 4,
    flexShrink: 0,
  },
  lineNum: {
    fontSize: 11,
    lineHeight: 18,
    fontFamily: MONO_FONT,
    fontVariant: ["tabular-nums"],
    textAlign: "right",
  },
  marker: {
    width: 14,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: MONO_FONT,
    textAlign: "center",
    fontWeight: "600",
  },
  codeText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: MONO_FONT,
  },
  codeTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  hunkText: {
    fontSize: 11,
    lineHeight: 18,
    fontFamily: MONO_FONT,
    paddingVertical: 2,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: MONO_FONT,
    marginTop: 4,
  },
  emptyText: {
    fontSize: 12,
    lineHeight: 18,
  },
});
