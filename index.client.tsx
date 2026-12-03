import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import { EditDiffRow, editDiffItemSchema } from "./client/edit-diff-row";
import { messages } from "./client/i18n";
import { createSettingsScreen } from "./client/settings-screen";
import { extractEditPayload } from "./shared/diff";
import { editDiffSettings } from "./shared/settings";

const TIMELINE_KIND = "better-inline-diff";
const TRANSFORMER_ID = "better-inline-diff-tool";

export default function contribute(client: PluginClientContext) {
  let disposed = false;
  let transformerCleanup: (() => void) | null = null;

  const setTransformerEnabled = (enabled: boolean) => {
    if (disposed) return;
    if (enabled && !transformerCleanup) {
      transformerCleanup = client.addTimelineTransformer({
        id: TRANSFORMER_ID,
        query: { itemType: "tool_call" },
        transform({ item, phase }) {
          const payload = extractEditPayload(item, phase);
          if (!payload) return undefined;
          return {
            items: [
              {
                type: "plugin",
                kind: TIMELINE_KIND,
                version: 1,
                data: payload as unknown as JsonValue,
              },
            ],
          };
        },
      });
    } else if (!enabled && transformerCleanup) {
      transformerCleanup();
      transformerCleanup = null;
    }
  };

  const rendererCleanup = client.addTimelineRenderer({
    kind: TIMELINE_KIND,
    version: 1,
    schema: editDiffItemSchema,
    Component: EditDiffRow,
  });

  const settingsCleanup = client.addSettingsScreen({
    id: "better-inline-diff",
    title: client.i18n.t(messages, "settingsTitle"),
    icon: "FileDiff",
    Component: createSettingsScreen(setTransformerEnabled),
  });

  setTransformerEnabled(true);

  void client
    .rpc(settingsRpc(editDiffSettings.id).read, {})
    .then((result) => {
      if (disposed || result.status !== "ready") return;
      const parsed = editDiffSettings.schema.safeParse(result.values);
      if (parsed.success) {
        setTransformerEnabled(parsed.data.enabled);
      }
    })
    .catch(() => {
      // Keep default enabled state if settings RPC fails on older/offline hosts.
    });

  return () => {
    disposed = true;
    setTransformerEnabled(false);
    rendererCleanup();
    settingsCleanup();
  };
}
