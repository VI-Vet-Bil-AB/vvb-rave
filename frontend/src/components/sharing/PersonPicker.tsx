"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useChatPeople } from "@/hooks/useChatNew";
import { useAutocomplete } from "@/hooks/useContacts";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useSharePeople, type SharePlace } from "@/hooks/useSharing";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ChatAccount } from "@/types/chat";

/**
 * Where the people a share dialog suggests come from:
 *
 * - `server`: people the user already shares with (GET /api/sharing/people),
 *   their own contacts, and what is typed. There is no list of the
 *   server's users: a typed login is checked when it is added, with one
 *   answer for every login that cannot be shared with.
 * - `list`: a list the caller has (Administration's users).
 * - `matrix`: chat people on a Matrix account, and a Matrix ID typed in
 *   full; on this server's own chat a typed login is offered as its
 *   Matrix ID.
 */
export type PersonSource =
  | { type: "server" }
  | { type: "list"; people: string[] }
  | { type: "matrix"; account: ChatAccount; internalServer?: string | null };

interface Option {
  key: string;
  /** What is picked. */
  value: string;
  label: string;
  detail?: string;
}

const MXID = /^@[^:\s]+:\S+$/;
const LOGIN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * The Matrix ID a login has on this server's own chat (as the server makes
 * it, `matrix::internal::sanitize_localpart`): the local part in lower case,
 * accents folded, anything else `_`. Best effort: a clash gets a suffix the
 * server alone knows, and chat people search finds those.
 */
export function loginToMxid(login: string, server: string): string {
  const local = login.includes("@") ? login.slice(0, login.lastIndexOf("@")) : login;
  const folded = local
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss")
    .replace(/[øØ]/g, "o")
    .replace(/[^a-z0-9._=-]/g, "_")
    .replace(/([._=-])[._=-]+/g, "$1")
    .replace(/^[._=-]+|[._=-]+$/g, "");
  return `@${folded || "user"}:${server}`;
}

function useOptions(source: PersonSource, q: string, exclude: Set<string>): { options: Option[]; busy: boolean } {
  const t = useTranslations("sharing.picker");
  const server = source.type === "server";
  const matrix = source.type === "matrix" ? source : null;
  const people = useSharePeople(q, server);
  const contacts = useAutocomplete(server ? q : "");
  const chat = useChatPeople(matrix ? { kind: "matrix", account: matrix.account } : null, q);
  const out: Option[] = [];
  const seen = new Set<string>();
  const push = (o: Option) => {
    const k = o.value.toLowerCase();
    if (seen.has(k) || exclude.has(k)) return;
    seen.add(k);
    out.push(o);
  };
  const where = (s: SharePlace[]) => s.map((p) => t(`seenIn.${p}`)).join(", ");
  if (server && q) {
    for (const p of people.data ?? []) push({ key: `p:${p.login}`, value: p.login, label: p.login, detail: t("youShare", { where: where(p.seen_in) }) });
    for (const c of contacts.data ?? []) push({ key: `c:${c.email}`, value: c.email, label: c.name || c.email, detail: c.name ? `${c.email} · ${t("contact")}` : t("contact") });
    push({ key: "typed", value: q, label: t("typed", { who: q }) });
  }
  if (source.type === "list" && q) {
    const lq = q.toLowerCase();
    for (const p of source.people.filter((p) => p.toLowerCase().includes(lq)).slice(0, 20)) push({ key: p, value: p, label: p });
  }
  if (matrix && q) {
    if (MXID.test(q)) push({ key: "typed", value: q, label: q });
    else if (matrix.internalServer && LOGIN.test(q)) {
      const id = loginToMxid(q, matrix.internalServer);
      push({ key: "login", value: id, label: q, detail: id });
    }
    for (const p of chat.data ?? []) {
      const id = p.mxid ?? p.id;
      push({ key: id, value: id, label: p.name ?? id, detail: p.name ? id : undefined });
    }
  }
  return { options: out.slice(0, 20), busy: (server && people.isFetching) || (!!matrix && chat.isFetching) };
}

/**
 * Find someone to share with: a text field with suggestions below it
 * (arrow keys and Enter, or a click). The text stays the caller's, so a
 * login typed in full can be added without picking anything.
 */
export function PersonPicker({
  source,
  value,
  onChange,
  onPick,
  exclude = [],
  label,
  placeholder,
  id,
  testId,
  autoFocus,
}: {
  source: PersonSource;
  value: string;
  onChange: (text: string) => void;
  /** A suggestion was chosen. */
  onPick: (who: string) => void;
  /** Already there (not suggested). */
  exclude?: string[];
  label: string;
  placeholder?: string;
  id?: string;
  testId?: string;
  autoFocus?: boolean;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const q = useDebouncedValue(value.trim(), 250);
  const { options, busy } = useOptions(source, q, new Set(exclude.map((e) => e.toLowerCase())));
  const shown = open && value.trim() !== "" && options.length > 0;

  const pick = (o: Option) => {
    onPick(o.value);
    setOpen(false);
    setActive(-1);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && options.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % options.length);
    } else if (e.key === "ArrowUp" && options.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a <= 0 ? options.length - 1 : a - 1));
    } else if (e.key === "Enter" && shown && active >= 0 && options[active]) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape" && shown) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="relative min-w-48 flex-1">
      <Input
        id={id}
        role="combobox"
        aria-label={label}
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        value={value}
        autoComplete="off"
        spellCheck={false}
        maxLength={320}
        placeholder={placeholder}
        autoFocus={autoFocus}
        data-testid={testId}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {busy && <Loader2 className="absolute right-2 top-2.5 size-4 animate-spin text-muted-foreground" aria-hidden />}
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-md"
          data-testid="person-options"
        >
          {options.map((o, i) => (
            <li
              key={o.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // Before the field's blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              className={cn("flex cursor-pointer flex-col px-2 py-1.5 text-sm", i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50")}
            >
              <span className="truncate">{o.label}</span>
              {o.detail && <span className="truncate text-xs text-muted-foreground">{o.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
