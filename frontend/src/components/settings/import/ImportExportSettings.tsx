"use client";

import { useEffect } from "react";
import { useDemo } from "@/components/shared/DemoLocked";
import { useImportRequirements } from "@/hooks/useSettingsRequirements";
import { importQuery, importTargetId, IMPORT_SOURCES, SOURCES, sourceOfQuery, sourceOfTarget, type ImportSource, type SourceDef } from "@/lib/importSources";
import { useTranslations } from "@/lib/i18n";
import { useSettingsTarget } from "@/lib/settingsTarget";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsPage, SettingsSection } from "../SettingsUi";
import { ExportSection } from "./ExportSection";
import { RunningImports } from "./RunningImports";
import { SourceIcon } from "./SourceIcon";
import { SourcePanel } from "./SourcePanel";

const GROUPS: SourceDef["group"][] = ["accounts", "archives", "files"];

/**
 * Settings → Import & export: moving into Rave and out of it in one place.
 * Pick where your data is now (an account, an archive, a file) and get the
 * checklist of what comes over with the way to bring each part; the imports
 * running now on top; below, everything that can be taken out. The source
 * picked is in the URL (`#/settings/import?source=pst`), so the settings
 * search, the feature tabs and links open it directly. Sources this server
 * cannot use (Files, Notes or other accounts off, the demo) are left out.
 */
export function ImportExportSettings() {
  const t = useTranslations("importExport");
  const demo = useDemo();
  const has = useImportRequirements();
  const query = useUiStore((s) => s.settingsQuery);
  const offered = IMPORT_SOURCES.filter((s) => !SOURCES[s].requires || has(SOURCES[s].requires!));
  const asked = sourceOfQuery(query);
  const selected = asked && offered.includes(asked) ? asked : null;
  const pick = (s: ImportSource | null) => useUiStore.getState().setSettingsTabQuery("import", importQuery(s));

  // A settings-search result for a source ("pst"): pick it (the panel then
  // carries the id the search scrolls to).
  const target = useSettingsTarget((s) => s.id);
  const seq = useSettingsTarget((s) => s.seq);
  useEffect(() => {
    const s = sourceOfTarget(target);
    if (!s) return;
    useUiStore.getState().setSettingsTabQuery("import", importQuery(s));
    useSettingsTarget.getState().clear();
  }, [target, seq]);

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      {demo && (
        <p role="note" className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground" data-testid="import-demo-note">
          {t("demo")}
        </p>
      )}
      <RunningImports />
      <SettingsSection id={importTargetId()} title={t("pickTitle")} description={t("pickDescription")} card={false}>
        <div className="space-y-4" data-testid="import-sources">
          {GROUPS.map((g) => {
            const sources = offered.filter((s) => SOURCES[s].group === g);
            if (sources.length === 0) return null;
            return (
              <section key={g} aria-labelledby={`import-group-${g}`} className="space-y-2">
                <h3 id={`import-group-${g}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t(`group.${g}` as "group.accounts")}
                </h3>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {sources.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        aria-pressed={selected === s}
                        onClick={() => pick(selected === s ? null : s)}
                        data-testid="import-source"
                        data-source={s}
                        className={cn(
                          "flex h-full w-full items-start gap-3 rounded-lg border bg-card/40 p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                          selected === s ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-accent/40",
                        )}
                      >
                        <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                          <SourceIcon source={s} className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{t(`source.${s}.name` as "source.gmail.name")}</span>
                          <span className="block text-xs text-muted-foreground">{t(`source.${s}.hint` as "source.gmail.hint")}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </SettingsSection>
      {selected && <SourcePanel key={selected} source={selected} />}
      <ExportSection />
    </SettingsPage>
  );
}
