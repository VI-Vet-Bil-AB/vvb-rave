"use client";

import { Fragment, useEffect, useState } from "react";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { useSettingsTarget } from "@/lib/settingsTarget";
import type { Identity } from "@/types/identity";
import { emptyIdentity, IdentityForm, identityFormData, useDeleteAddress, useSaveIdentity, type ReceiveOption } from "../Identities";
import { SendThroughForm } from "../SendThrough";
import { fieldLabelClass, selectClass } from "../SettingsUi";
import { signaturePreview } from "./model";
import { RouteChip, useRouting } from "./RouteChip";
import { AddressPgpChip, AddressPgpLine, useAddressPgp } from "./AddressPgp";

/** An address's Send-through form, as a link points at it: opened in the table, then scrolled to. */
export const sendThroughTarget = (identityId: number) => `address-${identityId}-send`;
const SEND_THROUGH_TARGET = /^address-(\d+)-send$/;

export interface OverviewRow {
  identity: Identity;
  /** Where its mail arrives: "Mailbox", an account's name (marked when it is switched off), or null (no account). */
  receivesIn: string | null;
  /** Whether its mail is fetched here (false for a switched-off account); true when left out. */
  fetched?: boolean;
  /** A connected account's own address: shown, not edited, and only removed with its account. */
  fixedEmail?: boolean;
}

/**
 * Every address at a glance, on top of the Accounts page: the address (★ for
 * the default, its sender name beneath), where it is received, how it sends
 * (a chip), its signature's first words and its Reply-To. The address opens
 * its form (where it is also deleted) and the chip its Send-through form, in a
 * row below. The one place addresses are managed: the cards only count them.
 * Each row is `address-<id>`, what links to an address point at, and its
 * open Send-through form `address-<id>-send` (`sendThroughTarget`: a link
 * there opens it, as the outgoing servers' rows do). Where the server has
 * PGP, an address with a key of its own says "PGP" and its details which
 * key and why, with a way to change it. On phones each row takes two lines.
 */
/** What + Add asked for here: an address to send from, or an address sending through another server. */
export type AddressAdding = "address" | "smtp";

export function AccountsOverview({
  rows,
  receiveOptions,
  adding = null,
  onAddDone,
}: {
  rows: OverviewRow[];
  /** Where an address's mail can arrive: the mailbox and each connected mail account. */
  receiveOptions: ReceiveOption[];
  /**
   * The form for a new address is open (the one place addresses are added
   * once this overview shows); "smtp": for an address that sends through
   * another server (an outgoing server always belongs to an address), so it
   * asks which address first and then opens its Send-through form.
   */
  adding?: AddressAdding | null;
  onAddDone?: () => void;
}) {
  const t = useTranslations("settings.accounts");
  const ti = useTranslations("settings.identities");
  const tm = useTranslations("settings.mailbox");
  const { identitySmtp, route } = useRouting();
  const { save, saving } = useSaveIdentity();
  const { del, deleting } = useDeleteAddress();
  const pgp = useAddressPgp(rows.map((r) => r.identity));
  const [open, setOpen] = useState<{ id: number; form: "edit" | "send"; custom?: boolean } | null>(null);
  // + Add → another server: a new address first (then its server), or one picked here.
  const [smtpNew, setSmtpNew] = useState(false);
  const showReplyTo = rows.some((r) => r.identity.reply_to);
  const columns = showReplyTo ? 5 : 4;
  const toggle = (id: number, form: "edit" | "send") => setOpen(open?.id === id && open.form === form ? null : { id, form });
  // A link to an address's Send-through form (an outgoing server's row): open it here.
  const target = useSettingsTarget((s) => s.id);
  const targetSeq = useSettingsTarget((s) => s.seq);
  const sendFor = Number(target?.match(SEND_THROUGH_TARGET)?.[1] ?? NaN);
  const known = rows.some((r) => r.identity.id === sendFor);
  useEffect(() => {
    if (!known) return;
    // Once per request (cleared below), like the cards a search opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen({ id: sendFor, form: "send" });
    useSettingsTarget.getState().clear();
  }, [known, sendFor, targetSeq]);

  return (
    <div className="space-y-3">
      {adding === "smtp" && !smtpNew && (
        <SmtpStart
          rows={rows}
          onPick={(id) => {
            if (id == null) {
              setSmtpNew(true);
              return;
            }
            setOpen({ id, form: "send", custom: true });
            onAddDone?.();
          }}
          onCancel={() => onAddDone?.()}
        />
      )}
      {(adding === "address" || (adding === "smtp" && smtpNew)) && (
        <div className="space-y-2" id="add-address-form">
          {adding === "smtp" && <p className="text-xs text-muted-foreground">{t("smtpNext")}</p>}
          <IdentityForm
            initial={{ ...emptyIdentity, account_id: null }}
            receiveOptions={receiveOptions}
            saving={saving}
            onCancel={() => {
              setSmtpNew(false);
              onAddDone?.();
            }}
            onSave={(data) =>
              save(null, data, null, (created) => {
                // For another server: the new address's Send-through form, at another server.
                if (adding === "smtp" && created) setOpen({ id: created.id, form: "send", custom: true });
                setSmtpNew(false);
                onAddDone?.();
              })
            }
          />
        </div>
      )}
      <div className="overflow-hidden rounded-lg border border-border bg-card/40">
        <table className="w-full table-fixed text-sm" data-testid="accounts-overview">
          <thead className="max-md:sr-only">
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="w-[34%] px-3 py-2 font-medium max-md:w-auto">{t("colAddress")}</th>
              <th scope="col" className="px-3 py-2 font-medium max-md:hidden">{t("colReceives")}</th>
              <th scope="col" className="px-3 py-2 font-medium max-md:w-[42%]">{t("colSendsVia")}</th>
              <th scope="col" className="px-3 py-2 font-medium max-md:hidden">{t("colSignature")}</th>
              {showReplyTo && <th scope="col" className="px-3 py-2 font-medium max-md:hidden">{t("colReplyTo")}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 && adding !== "address" && (
              <tr>
                <td colSpan={columns} className="px-3 py-4 text-muted-foreground">
                  {tm("noAddresses")}
                </td>
              </tr>
            )}
            {rows.map(({ identity: i, receivesIn, fetched = true, fixedEmail }) => {
              const signature = signaturePreview(i.signature_html, 5);
              const receives = receivesIn ?? t("receivesNone");
              return (
                <Fragment key={i.id}>
                  <tr data-testid="overview-row" id={`address-${i.id}`} className="scroll-mt-6 align-top">
                    <td className="min-w-0 px-3 py-2">
                      <button
                        type="button"
                        className="flex max-w-full items-center gap-1.5 text-left font-medium hover:text-primary"
                        onClick={() => toggle(i.id, "edit")}
                        aria-expanded={open?.id === i.id && open.form === "edit"}
                        aria-label={t("editAddress", { email: i.email })}
                      >
                        {i.is_default && <Star className="size-3.5 shrink-0 fill-primary text-primary" aria-label={t("defaultAddress")} />}
                        <span className="break-all">{i.email}</span>
                        <AddressPgpChip pgp={pgp} email={i.email} />
                      </button>
                      {i.display_name && <div className="truncate text-xs text-muted-foreground">{i.display_name}</div>}
                      {/* Phones: the other columns as a second line. */}
                      <div className="truncate text-xs text-muted-foreground md:hidden" data-testid="overview-row-phone">
                        {[receives, signature ?? t("signatureNone"), i.reply_to ? ti("replyToShort", { address: i.reply_to }) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </td>
                    <td className="break-words px-3 py-2 text-muted-foreground max-md:hidden" title={receivesIn && fetched ? undefined : t("receivesNoneTitle")}>
                      {receives}
                    </td>
                    <td className="min-w-0 px-3 py-2">
                      <RouteChip
                        route={route(i)}
                        email={i.email}
                        expanded={identitySmtp ? open?.id === i.id && open.form === "send" : undefined}
                        onClick={identitySmtp ? () => toggle(i.id, "send") : undefined}
                      />
                    </td>
                    <td className="break-words px-3 py-2 text-muted-foreground max-md:hidden">{signature ?? t("signatureNone")}</td>
                    {showReplyTo && <td className="break-all px-3 py-2 text-muted-foreground max-md:hidden">{i.reply_to || ""}</td>}
                  </tr>
                  {open?.id === i.id && (
                    <tr id={open.form === "send" ? sendThroughTarget(i.id) : undefined} className="scroll-mt-6">
                      <td colSpan={columns} className="px-3 pb-3">
                        {open.form === "edit" ? (
                          <>
                          <AddressPgpLine pgp={pgp} identity={i} />
                          <IdentityForm
                            initial={identityFormData(i)}
                            fixedEmail={fixedEmail}
                            receiveOptions={receiveOptions}
                            saving={saving}
                            onCancel={() => setOpen(null)}
                            onSave={(data) => save(i.id, data, i.account_id ?? null, () => setOpen(null))}
                            onDelete={fixedEmail ? undefined : () => void del(i, () => setOpen(null))}
                            deleting={deleting}
                            deleteBlocked={i.is_default ? ti("cannotDeleteDefaultTitle") : undefined}
                          />
                          </>
                        ) : (
                          <SendThroughForm identity={i} onDone={() => setOpen(null)} initialMode={open.custom ? "custom" : undefined} />
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * + Add → Send through another server: an outgoing server belongs to an
 * address, so first which one (one of the addresses, or a new one).
 */
function SmtpStart({ rows, onPick, onCancel }: { rows: OverviewRow[]; onPick: (id: number | null) => void; onCancel: () => void }) {
  const t = useTranslations("settings.accounts");
  const tc = useTranslations("common");
  // The addresses that can get a server of their own (a connected account's own address sends through its account).
  const [picked, setPicked] = useState<string>(rows[0] ? String(rows[0].identity.id) : "new");
  return (
    <div className="space-y-3 rounded-lg border border-border bg-accent/30 p-4" data-testid="smtp-start" id="add-smtp-form">
      <div>
        <label htmlFor="smtp-start-address" className={fieldLabelClass}>
          {t("smtpWhich")}
        </label>
        <select id="smtp-start-address" value={picked} onChange={(e) => setPicked(e.target.value)} className={`${selectClass} w-full py-2`}>
          {rows.map((r) => (
            <option key={r.identity.id} value={String(r.identity.id)}>
              {r.identity.email}
            </option>
          ))}
          <option value="new">{t("smtpNewAddress")}</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => onPick(picked === "new" ? null : Number(picked))}>
          {tc("continue")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}
