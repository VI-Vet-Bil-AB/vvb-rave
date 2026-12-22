"use client";

import { ArrowRight, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useImportRequirements } from "@/hooks/useSettingsRequirements";
import { EXPORT_REQUIRES, FEATURE_IMPORTS, openExport, openImport, SOURCES, type ImportFeature } from "@/lib/importSources";
import { useTranslations } from "@/lib/i18n";
import { SettingsSection } from "../SettingsUi";
import { SourceIcon } from "./SourceIcon";

/**
 * A feature's import and export choices on its settings tab (next to its
 * accounts): each source and export a button that opens Settings → Import
 * & export with it picked, so every way in and out leads to the same flow.
 * What this server does not offer is left out, as on that page.
 */
export function FeatureImportExport({ feature }: { feature: ImportFeature }) {
  const t = useTranslations("importExport");
  const has = useImportRequirements();
  const { sources, exports } = FEATURE_IMPORTS[feature];
  const shownSources = sources.filter((s) => !SOURCES[s].requires || has(SOURCES[s].requires!));
  const shownExports = exports.filter((k) => !EXPORT_REQUIRES[k] || has(EXPORT_REQUIRES[k]!));
  if (shownSources.length === 0 && shownExports.length === 0) return null;
  return (
    <SettingsSection
      id={`setting-${feature}-import-export`}
      title={t("title")}
      description={t(`feature.${feature}` as "feature.mail")}
      card={false}
      actions={
        <Button size="sm" variant="ghost" onClick={() => openImport()} data-testid={`${feature}-import-open`}>
          {t("openAll")}
          <ArrowRight className="size-4" />
        </Button>
      }
    >
      <div className="flex flex-wrap gap-2" data-testid="feature-import-export" data-feature={feature}>
        {shownSources.map((s) => (
          <Button key={s} size="sm" variant="outline" onClick={() => openImport(s)} data-testid="feature-import-source" data-source={s}>
            <SourceIcon source={s} />
            {t(`source.${s}.short` as "source.gmail.short")}
          </Button>
        ))}
        {shownExports.map((k) => (
          <Button key={k} size="sm" variant="outline" onClick={() => openExport(k)} data-testid="feature-export" data-kind={k}>
            <Download className="size-4" />
            {t(`export.${k}.short` as "export.mail.short")}
          </Button>
        ))}
      </div>
    </SettingsSection>
  );
}
