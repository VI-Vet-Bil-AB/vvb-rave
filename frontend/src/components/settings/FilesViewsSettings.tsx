"use client";

import { toast } from "sonner";
import { Bookmark, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDeleteSavedSearch, useSavedSearches } from "@/hooks/useSavedSearches";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsBlock, SettingsSection } from "./SettingsUi";

/**
 * Settings → Files → Saved views: the Files searches kept under a name (made
 * with the bookmark beside the Files search), each to open or remove.
 */
export function FilesViewsSettings() {
  const t = useTranslations("settings.files");
  const tc = useTranslations("common");
  const tv = useTranslations("files.views");
  const { data } = useSavedSearches("files");
  const remove = useDeleteSavedSearch("files");
  const setFilesPlace = useUiStore((s) => s.setFilesPlace);
  const views = data ?? [];
  return (
    <SettingsSection title={t("views")}>
      <SettingsBlock id="setting-files-views" label={t("views")} description={t("viewsHint")}>
        {views.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="views-none">
            {t("viewsNone")}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border" data-testid="files-views-settings">
            {views.map((v) => (
              <li key={v.id} className="flex items-center gap-3 px-3 py-2">
                <Bookmark className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{v.name}</div>
                  <code className="block truncate font-mono text-[11px] text-muted-foreground">{v.query}</code>
                </div>
                <Button variant="outline" size="xs" onClick={() => setFilesPlace(`search:${v.query}`, true)}>
                  {tc("open")}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={tv("remove", { name: v.name })}
                  onClick={() => remove.mutate(v.id, { onError: (err) => toast.error(errorMessage(err)) })}
                >
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingsBlock>
    </SettingsSection>
  );
}
