import type { PluginServerContext } from "@getpaseo/plugin/server";
import { editDiffSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(editDiffSettings);
  return () => {};
}
