import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings, useTranslation } from "@getpaseo/plugin/client";
import { ScrollView, SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { StyleSheet, Text } from "react-native";
import { EDIT_DIFF_DEFAULTS, editDiffSettings, type EditDiffSettingsValues } from "../shared/settings";
import { messages } from "./i18n";

export function createSettingsScreen(onEnabledChange: (enabled: boolean) => void) {
  return function EditDiffSettingsScreen({ theme, layout }: PluginSurfaceProps) {
    const { t } = useTranslation(messages);
    const settings = useSettings(editDiffSettings);
    const values = settings.status === "ready" ? settings.values : EDIT_DIFF_DEFAULTS;
    const disabled = settings.status !== "ready" || settings.saving;

    const updateField = (key: keyof EditDiffSettingsValues, nextValue: boolean) => {
      if (settings.status !== "ready" || settings.saving) return;
      const next: EditDiffSettingsValues = { ...values, [key]: nextValue };
      void settings.save(next, settings.revision).then((saved) => {
        if (saved && key === "enabled") {
          onEnabledChange(nextValue);
        }
      });
    };

    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
        contentContainerStyle={[styles.content, { padding: layout.compact ? 16 : 24 }]}
      >
        <SettingsSection title={t("settingsGeneralSection")}>
          <SettingsCard>
            <SettingsSwitch
              label={t("settingsEnabledLabel")}
              hint={t("settingsEnabledHint")}
              value={values.enabled}
              disabled={disabled}
              onValueChange={(next) => updateField("enabled", next)}
            />
            <SettingsSwitch
              label={t("settingsDefaultExpandedLabel")}
              hint={t("settingsDefaultExpandedHint")}
              value={values.defaultExpanded}
              disabled={disabled || !values.enabled}
              onValueChange={(next) => updateField("defaultExpanded", next)}
            />
            <SettingsSwitch
              label={t("settingsShowVerbLabel")}
              hint={t("settingsShowVerbHint")}
              value={values.showVerbLabel}
              disabled={disabled || !values.enabled}
              onValueChange={(next) => updateField("showVerbLabel", next)}
            />
            <SettingsSwitch
              label={t("settingsLineNumbersLabel")}
              hint={t("settingsLineNumbersHint")}
              value={values.showLineNumbers}
              disabled={disabled || !values.enabled}
              onValueChange={(next) => updateField("showLineNumbers", next)}
            />
            <SettingsSwitch
              label={t("settingsWrapLabel")}
              hint={t("settingsWrapHint")}
              value={values.wrapLines}
              disabled={disabled || !values.enabled}
              onValueChange={(next) => updateField("wrapLines", next)}
            />
            <SettingsSwitch
              label={t("settingsIntralineLabel")}
              hint={t("settingsIntralineHint")}
              value={values.intralineDiff}
              disabled={disabled || !values.enabled}
              onValueChange={(next) => updateField("intralineDiff", next)}
            />
          </SettingsCard>
        </SettingsSection>
        {settings.saveError ? (
          <Text style={[styles.error, { color: theme.colors.statusDanger }]}>{settings.saveError}</Text>
        ) : null}
      </ScrollView>
    );
  };
}

const styles = StyleSheet.create({
  content: {
    gap: 16,
  },
  error: {
    fontSize: 13,
  },
});
