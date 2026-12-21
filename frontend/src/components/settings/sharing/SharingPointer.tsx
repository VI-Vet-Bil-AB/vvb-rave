"use client";

import { Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsRow, SettingsSection } from "../SettingsUi";

/**
 * One row in an app's settings tab saying where its things are shared from,
 * with a way to Settings → Sharing (#194), so the app's tab finds sharing too.
 */
export function SharingPointer({ id, what, target }: { id: string; what: "calendar" | "board"; target?: string }) {
  const t = useTranslations("settings.sharing");
  return (
    <SettingsSection title={t("pointerTitle")}>
      <SettingsRow id={id} label={t(what === "calendar" ? "pointerCalendar" : "pointerBoard")} description={t(what === "calendar" ? "howCalendar" : "howBoard")}>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            useUiStore.getState().setSettingsTab("sharing");
            focusSettingsTarget(target ?? "setting-sharing-overview");
          }}
          data-testid={`${id}-link`}
        >
          <Share2 className="size-4" />
          {t("allSharing")}
        </Button>
      </SettingsRow>
    </SettingsSection>
  );
}
