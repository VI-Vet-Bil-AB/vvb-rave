"use client";

import { useState } from "react";
import { AlertTriangle, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAssignPgpIdentity, useOwnKeyUserIds, usePgpKeys, useServerCapability } from "@/hooks/usePgp";
import { useTranslations } from "@/lib/i18n";
import { assignedTo, ownKeyFor, shortFingerprint, type OwnKeyChoice } from "@/lib/pgp/ownKey";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import type { Identity } from "@/types/identity";
import type { PgpKeySummary } from "@/types/pgp";
import { selectClass } from "../SettingsUi";

/** Which of the user's own PGP keys each address uses (as compose picks it), for the Addresses table. */
export interface AddressPgp {
  /** PGP is on and the keys are read: the line shows in an address's details. */
  on: boolean;
  keys: PgpKeySummary[];
  identities: Identity[];
  /** The key an address uses and why, or null when none fits. */
  choiceFor: (email: string) => OwnKeyChoice | null;
  /** A key's user IDs as written ("Anna <anna@example.com>"), once read. */
  userIdsOf: (key: PgpKeySummary) => string[];
  /** Whether a key's user IDs carry an address (undefined while not read). */
  carries: (key: PgpKeySummary, email: string) => boolean | undefined;
}

export function useAddressPgp(identities: Identity[]): AddressPgp {
  const pgp = useServerCapability("pgp", false);
  const { data: keys } = usePgpKeys({ enabled: pgp });
  const { data: info } = useOwnKeyUserIds(pgp ? keys : undefined);
  const list = keys ?? [];
  const emailsOf = (k: PgpKeySummary) => info?.[k.id]?.emails;
  return {
    on: pgp && keys !== undefined,
    keys: list,
    identities,
    choiceFor: (email) => ownKeyFor(email, list, identities, emailsOf),
    userIdsOf: (k) => info?.[k.id]?.userIds ?? [],
    carries: (k, email) => emailsOf(k)?.includes(email.trim().toLowerCase()),
  };
}

/** "PGP" on an address's row when it has a key of its own. */
export function AddressPgpChip({ pgp, email }: { pgp: AddressPgp; email: string }) {
  const t = useTranslations("settings.accounts.pgp");
  const choice = pgp.on ? pgp.choiceFor(email) : null;
  if (!choice) return null;
  return (
    <span
      className="shrink-0 rounded bg-muted px-1.5 py-px text-[10px] font-semibold tracking-wide text-muted-foreground"
      title={t("chipTitle", { fingerprint: shortFingerprint(choice.key.fingerprint) })}
      data-testid="address-pgp-chip"
    >
      {t("chip")}
    </span>
  );
}

function openPgpKeys() {
  useUiStore.getState().setSettingsTab("security");
  focusSettingsTarget("setting-pgp-keys");
}

const AUTO = "auto";

/**
 * In an address's details: the PGP key mail from it is signed (and
 * encrypted to oneself) with, and why (assigned here, or its user IDs carry
 * the address); Change assigns another of your keys (PUT
 * /pgp/keys/:id/identity) or goes back to automatic. With no key that fits:
 * a link to create or import one (Security → PGP keys).
 */
export function AddressPgpLine({ pgp, identity }: { pgp: AddressPgp; identity: Identity }) {
  const t = useTranslations("settings.accounts.pgp");
  const tc = useTranslations("common");
  const assign = useAssignPgpIdentity();
  const [changing, setChanging] = useState(false);
  const assigned = assignedTo(identity.email, pgp.keys, pgp.identities);
  const [picked, setPicked] = useState<string>(assigned[0]?.id ?? AUTO);
  if (!pgp.on) return null;

  const choice = pgp.choiceFor(identity.email);
  const describe = (k: PgpKeySummary) => [shortFingerprint(k.fingerprint), pgp.userIdsOf(k)[0]].filter(Boolean).join(" ");
  const createLink = (
    <button type="button" className="font-medium text-primary hover:underline" onClick={openPgpKeys} data-testid="address-pgp-create">
      {t("createOrImport")}
    </button>
  );

  if (pgp.keys.length === 0) {
    return (
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid="address-pgp">
        <KeyRound className="size-3.5 shrink-0" />
        <span>{t("none")}</span>
        <span aria-hidden>–</span>
        {createLink}
      </div>
    );
  }

  // A key has one address: one assigned elsewhere moves here.
  const elsewhere = (k: PgpKeySummary) =>
    k.identity_id != null && !assigned.includes(k) ? pgp.identities.find((i) => i.id === k.identity_id)?.email : undefined;
  const lacksAddress = choice?.why === "assigned" && pgp.carries(choice.key, identity.email) === false;

  // Applied as it is picked (the address's form below has its own Save).
  const pick = async (value: string) => {
    const previous = picked;
    setPicked(value);
    const key = pgp.keys.find((k) => k.id === value);
    try {
      for (const k of assigned) if (k.id !== value) await assign.mutateAsync({ id: k.id, identity_id: null });
      if (key && !assigned.includes(key)) await assign.mutateAsync({ id: key.id, identity_id: identity.id });
      toast.success(t("saved"));
    } catch {
      setPicked(previous);
      toast.error(t("saveFailed"));
    }
  };

  return (
    <div className="mb-2 space-y-2 text-xs" data-testid="address-pgp">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
        {choice ? (
          <>
            <span>
              {t("key")} <span className="font-mono">{shortFingerprint(choice.key.fingerprint)}</span>
              {pgp.userIdsOf(choice.key)[0] && <span className="text-muted-foreground"> {pgp.userIdsOf(choice.key)[0]}</span>}
            </span>
            <span className="text-muted-foreground">· {choice.why === "assigned" ? t("whyAssigned") : t("whyUserId")}</span>
          </>
        ) : (
          <>
            <span>{t("noneForAddress")}</span>
            <span className="text-muted-foreground">
              · {t("fallback", { fingerprint: shortFingerprint(pgp.keys[0].fingerprint) })}
            </span>
            {createLink}
          </>
        )}
        {!changing && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              setPicked(assigned[0]?.id ?? AUTO);
              setChanging(true);
            }}
            aria-label={t("changeFor", { email: identity.email })}
          >
            {tc("change")}
          </Button>
        )}
      </div>
      {lacksAddress && (
        <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400" data-testid="address-pgp-warning">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {t("warnNotForAddress", { email: identity.email })}
        </p>
      )}
      {changing && (
        <div className="flex flex-wrap items-center gap-2" data-testid="address-pgp-form">
          <select
            value={picked}
            onChange={(e) => void pick(e.target.value)}
            disabled={assign.isPending}
            aria-label={t("selectLabel", { email: identity.email })}
            className={`${selectClass} min-w-0 flex-1 py-1.5`}
          >
            <option value={AUTO}>{t("automatic")}</option>
            {pgp.keys.map((k) => {
              const notes = [
                pgp.carries(k, identity.email) === false ? t("notForAddress") : null,
                elsewhere(k) ? t("assignedElsewhere", { email: elsewhere(k)! }) : null,
              ].filter(Boolean);
              return (
                <option key={k.id} value={k.id}>
                  {describe(k)}
                  {notes.length > 0 ? ` (${notes.join(", ")})` : ""}
                </option>
              );
            })}
          </select>
          <Button type="button" variant="ghost" size="sm" onClick={() => setChanging(false)}>
            {tc("done")}
          </Button>
        </div>
      )}
    </div>
  );
}
