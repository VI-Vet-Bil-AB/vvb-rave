"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/AlertDialog";
import { usePersonAction, useRemovePerson, useExternalPeople, type PersonAction } from "@/hooks/useExternalPeople";
import { errorMessage } from "@/lib/apiErrors";
import { formatDateTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import type { Person } from "@/types/externalPeople";
import { SettingsRow, SettingsSection, StatusBadge } from "../SettingsUi";

const TONE = { active: "ok", invited: "warn", off: "muted", disabled: "error" } as const;

/** What an activity line says (the log's event names, backend routes/files_external.rs). */
/** file_share_log events about people outside Rave → their key in `files.external.events`. */
const EVENTS = {
  external_invited: "invited",
  external_onboarded: "onboarded",
  external_sign_in: "signIn",
  external_download: "download",
  external_preview: "preview",
  external_zip: "zip",
  external_tag_added: "tagAdded",
  external_tag_removed: "tagRemoved",
  external_disabled: "disabled",
  external_enabled: "enabled",
  external_resent: "resent",
  external_password_changed: "passwordChanged",
  external_admin_disabled: "adminDisabled",
  external_admin_enabled: "adminEnabled",
  external_digest: "digest",
  external_digest_off: "digestOff",
  external_digest_on: "digestOn",
} as const;

/** Events whose detail names the file (after the address and the id). */
const DETAILED = new Set(["external_download", "external_preview", "external_zip"]);

/**
 * Settings → Sharing → People outside Rave: who the user shared Files with
 * by address (a bookkeeper, say), with their state, last sign-in, what they
 * can see and what they did; turn them off or on, send the link again (also
 * for a forgotten password), or remove them.
 */
export function ExternalPeople() {
  const t = useTranslations("files.external");
  const q = useExternalPeople();
  const people = q.data?.people ?? [];
  if (!q.data || (!q.data.enabled && people.length === 0)) return null;
  return (
    <SettingsSection id="setting-external-people" title={t("peopleTitle")} description={t("peopleHint")}>
      {people.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground" data-testid="external-people-empty">
          {t("nobody")}
        </p>
      ) : (
        people.map((p) => <PersonRow key={p.id} person={p} />)
      )}
    </SettingsSection>
  );
}

function PersonRow({ person: p }: { person: Person }) {
  const t = useTranslations("files.external");
  const act = usePersonAction();
  const remove = useRemovePerson();
  const confirm = useConfirm();
  const run = (action: PersonAction) =>
    act.mutate(
      { id: p.id, action },
      { onSuccess: () => toast.success(t(`done.${action}`, { email: p.email })), onError: (e) => toast.error(errorMessage(e)) },
    );
  const onRemove = async () => {
    if (!(await confirm({ message: t("removeConfirm", { name: p.name }), confirmLabel: t("remove"), destructive: true }))) return;
    remove.mutate(p.id, { onSuccess: () => toast.success(t("done.remove", { email: p.email })), onError: (e) => toast.error(errorMessage(e)) });
  };
  const busy = act.isPending || remove.isPending;
  const known = (e: string): e is keyof typeof EVENTS => Object.prototype.hasOwnProperty.call(EVENTS, e);
  return (
    <SettingsRow
      id={`external-person-${p.id}`}
      label={`${p.name} <${p.email}>`}
      description={
        <span className="block space-y-1" data-testid="external-person">
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={TONE[p.status]}>{t(`status.${p.status}`)}</StatusBadge>
            <span>{p.last_login_at ? t("lastSignIn", { date: formatDateTime(p.last_login_at * 1000) }) : t("neverSignedIn")}</span>
          </span>
          <span className="block">
            {p.shares.length === 0
              ? t("noShares")
              : t("sees", { items: p.shares.map((s) => s.item?.name ?? t("gone")).join(", ") })}
          </span>
          {p.activity.length > 0 && (
            <details>
              <summary className="cursor-pointer">{t("activity")}</summary>
              <ul className="mt-1 space-y-0.5">
                {p.activity.slice(0, 10).map((a, i) => (
                  <li key={i}>
                    {formatDateTime(a.at * 1000)} · {known(a.event) ? t(`events.${EVENTS[a.event]}`, { count: Number(a.detail?.split(" ")[1]) || 0 }) : a.event}
                    {(a.event.startsWith("external_tag") || DETAILED.has(a.event)) && a.detail ? ` · ${a.detail.split(" ").slice(2).join(" ")}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </span>
      }
    >
      <div className="flex flex-wrap gap-1">
        {p.status === "off" ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => run("enable")}>
            {t("turnOn")}
          </Button>
        ) : (
          p.status !== "disabled" && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run("disable")}>
              {t("turnOff")}
            </Button>
          )
        )}
        {p.status !== "disabled" && p.status !== "off" && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => run("resend")} title={t("resendHint")}>
            {t("resend")}
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void onRemove()}>
          {t("remove")}
        </Button>
      </div>
    </SettingsRow>
  );
}
