"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/Dialog";
import { selectClass } from "@/components/settings/SettingsUi";
import { useTranslations } from "@/lib/i18n";
import { SHARING_SETTINGS_TAB, type ShareKind, type ShareLevel } from "@/lib/sharing";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import { PersonPicker, type PersonSource } from "./PersonPicker";

/**
 * The share dialog every kind uses (#194): who has access and at what
 * level, in the same words everywhere (lib/sharing.ts), adding someone with
 * the same person picker, and a link to Settings → Sharing. Each kind
 * wraps it with its own data and calls (CalendarShareDialog, the board's
 * People, Files' Share…); the parts are exported for the places that are
 * not a dialog of their own (Administration's shared mailboxes).
 */

/** Someone with access. */
export interface ShareMember {
  /** Stable key: a share id, a login or a Matrix ID. */
  key: string;
  /** Login or Matrix ID. */
  who: string;
  name?: string | null;
  /** Null: a value this version does not know. */
  level: ShareLevel | null;
  /** invited: asked, not joined (boards); revoking: being removed (mailboxes). */
  state?: "active" | "invited" | "revoking";
  /** The user themselves. */
  me?: boolean;
}

/** A level's name. */
export function useLevelLabel(): (level: ShareLevel | null) => string {
  const t = useTranslations("sharing.levels");
  const td = useTranslations("sharing.dialog");
  return (level) => (level ? t(level) : td("unknownLevel"));
}

/** What a level allows for a kind (one line). */
export function useLevelHint(kind: ShareKind): (level: ShareLevel) => string {
  const t = useTranslations("sharing.hints");
  // Every kind has a line for each of its levels (sharing.test.ts checks).
  return (level) => t(`${kind}.${level}` as Parameters<typeof t>[0]);
}

/** Choose a level among those the kind has; a single level is shown as text. */
export function LevelSelect({
  kind,
  levels,
  value,
  onChange,
  label,
  disabled,
  testId,
}: {
  kind: ShareKind;
  levels: ShareLevel[];
  value: ShareLevel | null;
  onChange: (level: ShareLevel) => void;
  label: string;
  disabled?: boolean;
  testId?: string;
}) {
  const name = useLevelLabel();
  const hint = useLevelHint(kind);
  if (levels.length <= 1 || value === null) {
    return (
      <span className="shrink-0 text-xs text-muted-foreground" title={value ? hint(value) : undefined} data-testid={testId}>
        {name(value)}
      </span>
    );
  }
  return (
    <select aria-label={label} className={selectClass} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as ShareLevel)} data-testid={testId}>
      {levels.map((l) => (
        <option key={l} value={l} title={hint(l)}>
          {name(l)}
        </option>
      ))}
    </select>
  );
}

/**
 * Add someone: the person picker, a level (when the kind has more than one)
 * and Add. `onAdd` resolves when added (the field empties) and rejects to
 * keep it.
 */
export function AddPerson({
  kind,
  source,
  levels,
  defaultLevel,
  exclude,
  onAdd,
  notice,
  submitLabel,
  submitIcon,
  pickAdds = false,
  inputTestId,
  submitTestId,
  autoFocus,
}: {
  kind: ShareKind;
  source: PersonSource;
  /** Empty: no level is chosen here (boards: people join as members). */
  levels: ShareLevel[];
  defaultLevel?: ShareLevel;
  exclude?: string[];
  onAdd: (who: string, level: ShareLevel | null) => Promise<unknown>;
  /** A note that depends on the level chosen (what members see). */
  notice?: (level: ShareLevel | null) => ReactNode;
  submitLabel?: string;
  submitIcon?: ReactNode;
  /** Picking a suggestion adds at once (else it fills the field). */
  pickAdds?: boolean;
  inputTestId?: string;
  submitTestId?: string;
  autoFocus?: boolean;
}) {
  const t = useTranslations("sharing.dialog");
  const hint = useLevelHint(kind);
  const [who, setWho] = useState("");
  const [level, setLevel] = useState<ShareLevel | null>(defaultLevel ?? levels[0] ?? null);
  const [busy, setBusy] = useState(false);
  const add = async (person: string) => {
    const p = person.trim();
    if (!p || busy) return;
    setBusy(true);
    try {
      await onAdd(p, level);
      setWho("");
    } catch {
      // The caller said why; the text stays to correct.
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void add(who);
  };
  return (
    <div className="space-y-2">
      {notice?.(level)}
      <form className="flex flex-wrap items-center gap-2" onSubmit={submit} data-testid="share-add">
        <PersonPicker
          source={source}
          value={who}
          onChange={setWho}
          onPick={(p) => (pickAdds ? void add(p) : setWho(p))}
          exclude={exclude}
          label={t("person")}
          placeholder={source.type === "matrix" ? t("personMatrixPlaceholder") : t("personPlaceholder")}
          testId={inputTestId}
          autoFocus={autoFocus}
        />
        {levels.length > 0 && <LevelSelect kind={kind} levels={levels} value={level} onChange={setLevel} label={t("level")} testId="share-level" />}
        <Button type="submit" disabled={busy || !who.trim()} data-testid={submitTestId}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : submitIcon}
          {submitLabel ?? t("add")}
        </Button>
      </form>
      {level && levels.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="share-level-hint">
          {hint(level)}
        </p>
      )}
    </div>
  );
}

/** The people with access: name, login or Matrix ID, level (changeable where allowed), remove. */
export function MemberList({
  kind,
  members,
  loading,
  levelsOf,
  onChange,
  canRemove,
  onRemove,
  removeLabel,
  rowTestId = "share-member",
  empty,
  busy,
}: {
  kind: ShareKind;
  members: ShareMember[];
  loading?: boolean;
  /** The levels this member can be given here; null or one: shown, not chosen. */
  levelsOf?: (m: ShareMember) => ShareLevel[] | null;
  onChange?: (m: ShareMember, level: ShareLevel) => void;
  canRemove?: (m: ShareMember) => boolean;
  onRemove?: (m: ShareMember) => void;
  removeLabel?: (m: ShareMember) => string;
  rowTestId?: string;
  /** Shown when nobody has access; nothing when absent. */
  empty?: ReactNode;
  busy?: boolean;
}) {
  const t = useTranslations("sharing.dialog");
  if (loading) return <Loader2 className="size-5 animate-spin text-muted-foreground" />;
  if (members.length === 0) return empty ? <div className="text-sm text-muted-foreground">{empty}</div> : null;
  return (
    <ul className="divide-y divide-border" data-testid="share-members">
      {members.map((m) => {
        const display = m.name || m.who;
        const levels = levelsOf?.(m) ?? null;
        const removable = !!onRemove && (canRemove?.(m) ?? true) && m.state !== "revoking";
        return (
          <li key={m.key} className="flex items-center gap-2 py-1.5" data-testid={rowTestId}>
            <span
              aria-hidden
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase text-muted-foreground"
            >
              {display.replace(/^@/, "").charAt(0)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">
                {display}
                {m.me && <span className="text-muted-foreground"> {t("you")}</span>}
              </span>
              {(m.name || m.state === "invited" || m.state === "revoking") && (
                <span className="block truncate text-xs text-muted-foreground">
                  {m.state === "invited" ? t("invitedState", { who: m.who }) : m.state === "revoking" ? t("removing") : m.who}
                </span>
              )}
            </span>
            {levels && levels.length > 1 && m.state !== "revoking" && onChange ? (
              <LevelSelect kind={kind} levels={levels} value={m.level} onChange={(l) => onChange(m, l)} label={t("levelOf", { who: display })} disabled={busy} />
            ) : (
              <LevelSelect kind={kind} levels={[]} value={m.level} onChange={() => {}} label={t("levelOf", { who: display })} />
            )}
            {removable && (
              <button
                type="button"
                aria-label={removeLabel?.(m) ?? t("remove", { who: display })}
                title={removeLabel?.(m) ?? t("remove", { who: display })}
                disabled={busy}
                onClick={() => onRemove!(m)}
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-destructive disabled:opacity-50"
              >
                <Trash2 className="size-4" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "All your sharing →": Settings → Sharing. */
export function AllSharingLink({ onGo }: { onGo?: () => void }) {
  const t = useTranslations("sharing.dialog");
  return (
    <button
      type="button"
      className="mr-auto inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
      onClick={() => {
        onGo?.();
        const ui = useUiStore.getState();
        ui.setViewMode("settings");
        ui.setSettingsTab(SHARING_SETTINGS_TAB);
      }}
      data-testid="all-sharing-link"
    >
      {t("allSharing")}
      <ArrowRight className="size-3.5" aria-hidden />
    </button>
  );
}

/**
 * The dialog: a title, optional tabs (a calendar's Log), the body, and a
 * footer with "All your sharing" and Close.
 */
export function ShareDialog({
  title,
  testId = "share-dialog",
  onClose,
  tabs,
  children,
  size = "md",
  initialFocus,
}: {
  title: string;
  testId?: string;
  onClose: () => void;
  /** More than the people: their bodies, the first being `children`'s tab. */
  tabs?: { id: string; label: string; body: () => ReactNode }[];
  children: ReactNode;
  size?: "md" | "lg";
  initialFocus?: false;
}) {
  const tc = useTranslations("common");
  const [tab, setTab] = useState<string | null>(null);
  const open = tabs?.find((x) => x.id === tab);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      size={size}
      testId={testId}
      initialFocus={initialFocus}
      footer={
        <>
          <AllSharingLink onGo={onClose} />
          <Button variant="outline" onClick={onClose}>
            {tc("close")}
          </Button>
        </>
      }
    >
      {tabs && tabs.length > 0 && (
        <div role="tablist" aria-label={title} className="mb-3 flex gap-1 border-b border-border">
          {tabs.map((x, i) => {
            const selected = open ? open.id === x.id : i === 0;
            return (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(i === 0 ? null : x.id)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-1.5 text-sm",
                  selected ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {x.label}
              </button>
            );
          })}
        </div>
      )}
      {open && tabs && open.id !== tabs[0].id ? open.body() : children}
    </Dialog>
  );
}
