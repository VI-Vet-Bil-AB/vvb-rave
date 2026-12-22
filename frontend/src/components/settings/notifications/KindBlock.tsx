"use client";

import type { ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { useTranslations } from "@/lib/i18n";
import { SettingsRow, SettingsSection } from "../SettingsUi";

/**
 * One kind of notification on Settings → Notifications: its switch on the
 * head row (`id` is what search and the menus' "Notification settings…" lead
 * to), its sources and lists under it.
 */
export function KindBlock({
  id,
  label,
  description,
  on,
  onChange,
  disabled,
  children,
}: {
  id: string;
  label: string;
  description?: ReactNode;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <SettingsSection>
      <SettingsRow id={id} label={label} description={description}>
        <Switch aria-label={label} checked={on} onChange={onChange} disabled={disabled} />
      </SettingsRow>
      {children}
    </SettingsSection>
  );
}

/** A source's switch under a kind (a network, a sign-in): "Muted" beside it when off (a kind is just off). */
export function SourceSwitch({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const t = useTranslations("chat");
  return (
    <span className="flex items-center gap-2">
      {!on && <span className="text-xs text-muted-foreground">{t("notifyOff")}</span>}
      <Switch aria-label={label} checked={on} onChange={onChange} disabled={disabled} />
    </span>
  );
}
