import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const EditDiffSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  defaultExpanded: z.boolean().default(false),
  showLineNumbers: z.boolean().default(true),
  wrapLines: z.boolean().default(false),
  intralineDiff: z.boolean().default(true),
  showVerbLabel: z.boolean().default(false),
});

export type EditDiffSettingsValues = z.infer<typeof EditDiffSettingsSchema>;

export const EDIT_DIFF_DEFAULTS: EditDiffSettingsValues = {
  enabled: true,
  defaultExpanded: false,
  showLineNumbers: true,
  wrapLines: false,
  intralineDiff: true,
  showVerbLabel: false,
};

export const editDiffSettings = defineSettings({
  id: "better-inline-diff",
  scope: "host",
  version: 1,
  schema: EditDiffSettingsSchema,
});
