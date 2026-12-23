"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, ChevronRight, Download, Eye, EyeOff, Loader2, LogOut, Settings, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileTypeIcon, fileDate, fileSize } from "@/components/files/parts";
import { apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/apiErrors";
import { LANGUAGES, LOCALES } from "@/lib/i18n/languages";
import { setLanguagePref, useLanguage, useTranslations, type LanguagePref } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { sharedContentUrl, useSharedFolder, useSharedWithMe } from "@/hooks/useFileSharing";
import { MIN_GUEST_PASSWORD, useGuestMe, useNewInShare, useSetSeen, useShareMarks, useToggleShareTag } from "@/hooks/useExternalPeople";
import type { ShareMarks } from "@/types/externalPeople";
import { NewPasswordFields, newPasswordProblems } from "./NewPassword";
import type { SharedEntry, SharedWithMeEntry } from "@/types/files";
import { GuestDigestSetting } from "./GuestDigestSetting";

const THEME_STORAGE_KEY = "rav-theme";

/** A share in the address (`#new=…`, the daily mail's link), taken out of it: opened on what is new. */
function takeNewShare(): string | null {
  if (typeof window === "undefined") return null;
  const m = /(?:^#|&)new=([A-Za-z0-9_-]{1,64})(?:&|$)/.exec(window.location.hash);
  if (!m) return null;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  return m[1];
}

/**
 * What a person outside Rave sees once signed in: the files shared with
 * them (read only), what is new since their last visit, the tags the owner
 * lets them set, and their own settings. Nothing else of Rave is here, and
 * the server refuses everything else for their session anyway.
 */
export function GuestFiles({ onSignedOut, onRenewed }: { onSignedOut: () => void; onRenewed: () => void }) {
  const t = useTranslations("guest");
  const me = useGuestMe();
  const shares = useSharedWithMe();
  const [open, setOpen] = useState<{ share: string; folder: number | null; onlyNew?: boolean } | null>(() => {
    const share = takeNewShare();
    return share ? { share, folder: null, onlyNew: true } : null;
  });
  const [settings, setSettings] = useState(false);

  const signOut = async () => {
    try {
      await apiPost("/auth/logout", {});
    } finally {
      onSignedOut();
    }
  };

  const items = shares.data?.items ?? [];
  const current = open ? items.find((s) => s.id === open.share) : undefined;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <h1 className="text-lg font-semibold">{t("filesTitle")}</h1>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{me.data ? `${me.data.name} · ${me.data.email}` : ""}</span>
        <Button variant="ghost" size="sm" onClick={() => setSettings((s) => !s)} aria-pressed={settings}>
          <Settings className="size-4" />
          <span className="hidden sm:inline">{t("settings")}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void signOut()}>
          <LogOut className="size-4" />
          <span className="hidden sm:inline">{t("signOut")}</span>
        </Button>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 p-4">
        {settings ? (
          <GuestSettings onClose={() => setSettings(false)} onRenewed={onRenewed} />
        ) : current && open ? (
          <ShareView entry={current} folder={open.folder} startNew={open.onlyNew} onFolder={(folder) => setOpen({ share: current.id, folder })} onBack={() => setOpen(null)} />
        ) : (
          <ShareList loading={shares.isLoading} items={items} lastVisit={me.data?.previous_login_at ?? null} onOpen={(share) => setOpen({ share, folder: null })} />
        )}
      </main>
    </div>
  );
}

function ShareList({ loading, items, lastVisit, onOpen }: { loading: boolean; items: SharedWithMeEntry[]; lastVisit: number | null; onOpen: (id: string) => void }) {
  const t = useTranslations("guest");
  if (loading) return <Loader2 className="mx-auto mt-8 size-6 animate-spin text-muted-foreground" />;
  return (
    <section>
      <h2 className="mb-1 text-base font-medium">{t("sharedWithYou")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{lastVisit ? t("lastVisit", { when: fileDate(lastVisit) }) : t("firstVisit")}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("nothingShared")}</p>
      ) : (
        <ul className="divide-y rounded-md border" data-testid="guest-shares">
          {items.map((s) => (
            <li key={s.id}>
              <button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent" onClick={() => onOpen(s.id)}>
                <FileTypeIcon type={s.item.kind === "folder" ? "folder" : s.item.file_type} />
                <span className="min-w-0 flex-1 truncate">{s.item.name}</span>
                <span className="text-xs text-muted-foreground">{t("sharedBy", { who: s.owner })}</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ShareView({
  entry,
  folder,
  startNew,
  onFolder,
  onBack,
}: {
  entry: SharedWithMeEntry;
  folder: number | null;
  startNew?: boolean;
  onFolder: (id: number | null) => void;
  onBack: () => void;
}) {
  const t = useTranslations("guest");
  const [onlyNew, setOnlyNew] = useState(!!startNew && entry.item.kind === "folder");
  const isFolder = entry.item.kind === "folder";
  const listing = useSharedFolder(isFolder ? entry.id : null, folder);
  const marks = useShareMarks(entry.id, isFolder ? folder : null);
  const fresh = useNewInShare(entry.id, onlyNew);
  const setSeen = useSetSeen();

  const rows: SharedEntry[] = onlyNew ? (fresh.data?.items ?? []) : isFolder ? (listing.data?.items ?? []) : [entry.item];
  const loading = onlyNew ? fresh.isLoading : isFolder && listing.isLoading;
  const newIds = onlyNew ? rows.map((r) => r.id) : (marks.data?.new ?? []);

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="size-4" />
          {t("back")}
        </Button>
        <nav className="flex min-w-0 flex-1 items-center gap-1 text-sm" aria-label={t("path")}>
          <button type="button" className="truncate font-medium hover:underline" onClick={() => onFolder(null)}>
            {entry.item.name}
          </button>
          {!onlyNew &&
            (listing.data?.path ?? []).slice(1).map((c) => (
              <span key={c.id} className="flex items-center gap-1">
                <ChevronRight className="size-3 text-muted-foreground" />
                <button type="button" className="truncate hover:underline" onClick={() => onFolder(c.id)}>
                  {c.name}
                </button>
              </span>
            ))}
        </nav>
        {isFolder && (
          <Button variant={onlyNew ? "default" : "outline"} size="sm" aria-pressed={onlyNew} onClick={() => setOnlyNew((v) => !v)} data-testid="guest-only-new">
            <Sparkles className="size-4" />
            {t("newSinceLastVisit")}
          </Button>
        )}
        {newIds.length > 0 && (
          <Button variant="ghost" size="sm" disabled={setSeen.isPending} onClick={() => setSeen.mutate({ share: entry.id, fileIds: newIds, seen: true })}>
            <Check className="size-4" />
            {t("markAllSeen")}
          </Button>
        )}
      </div>
      {loading ? (
        <Loader2 className="mx-auto mt-8 size-6 animate-spin text-muted-foreground" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{onlyNew ? t("nothingNew") : t("emptyFolder")}</p>
      ) : (
        <ul className="divide-y rounded-md border" data-testid="guest-files">
          {rows.map((r) => (
            <FileRow key={r.id} share={entry.id} row={r} marks={marks.data} isNew={newIds.includes(r.id)} onFolder={onFolder} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FileRow({ share, row, marks, isNew, onFolder }: { share: string; row: SharedEntry; marks?: ShareMarks; isNew: boolean; onFolder: (id: number) => void }) {
  const t = useTranslations("guest");
  const setSeen = useSetSeen();
  const toggle = useToggleShareTag();
  const seen = marks?.seen.includes(row.id) ?? false;
  const has = new Set(marks?.tags[String(row.id)] ?? []);
  const folder = row.kind === "folder";
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2">
      <FileTypeIcon type={folder ? "folder" : row.file_type} />
      {folder ? (
        <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onFolder(row.id)}>
          {row.name}
        </button>
      ) : (
        <span className="min-w-0 flex-1 truncate">{row.name}</span>
      )}
      {isNew && (
        <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground" data-testid="guest-new-badge">
          {t("new")}
        </span>
      )}
      {(marks?.allowed_tags ?? []).map((tag) => {
        const on = has.has(tag.id);
        return (
          <button
            key={tag.id}
            type="button"
            aria-pressed={on}
            disabled={toggle.isPending}
            onClick={() => toggle.mutate({ share, tag: tag.id, file: row.id, on: !on })}
            className={cn("flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs", on ? "bg-accent font-medium" : "text-muted-foreground")}
            title={on ? t("removeTag", { tag: tag.name }) : t("addTag", { tag: tag.name })}
          >
            <span className="size-2 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
            {tag.name}
          </button>
        );
      })}
      {!folder && (
        <>
          <span className="text-xs text-muted-foreground">{fileSize(row.size)}</span>
          <span className="text-xs text-muted-foreground">{fileDate(row.modified_at)}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={seen ? t("markUnseen") : t("markSeen")}
            title={seen ? t("markUnseen") : t("markSeen")}
            onClick={() => setSeen.mutate({ share, fileIds: [row.id], seen: !seen })}
          >
            {seen ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </Button>
          <Button variant="ghost" size="icon" asChild aria-label={t("download")} title={t("download")}>
            <a href={sharedContentUrl(share, row.id)} download onClick={() => !seen && setSeen.mutate({ share, fileIds: [row.id], seen: true })}>
              <Download className="size-4" />
            </a>
          </Button>
        </>
      )}
    </li>
  );
}

function currentTheme(): "light" | "dark" | "auto" {
  if (typeof window === "undefined") return "auto";
  const v = localStorage.getItem(THEME_STORAGE_KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

function applyTheme(v: "light" | "dark" | "auto") {
  if (v === "auto") localStorage.removeItem(THEME_STORAGE_KEY);
  else localStorage.setItem(THEME_STORAGE_KEY, v);
  const dark = v === "dark" || (v === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

/** Language, theme (this browser only) and their password. */
export function GuestSettings({ onClose, onRenewed }: { onClose: () => void; onRenewed: () => void }) {
  const t = useTranslations("guest");
  const tl = useTranslations("language");
  const { pref } = useLanguage();
  const [theme, setTheme] = useState(currentTheme);
  return (
    <section className="space-y-6" data-testid="guest-settings">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft className="size-4" />
          {t("back")}
        </Button>
        <h2 className="text-base font-medium">{t("settings")}</h2>
      </div>
      <div className="space-y-1">
        <Label htmlFor="guest-language">{t("language")}</Label>
        <select
          id="guest-language"
          className="block h-9 rounded-md border bg-background px-2 text-sm"
          value={pref}
          onChange={(e) => void setLanguagePref(e.target.value as LanguagePref)}
        >
          <option value="auto">{tl("auto")}</option>
          {LOCALES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGES[l].name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="guest-theme">{t("theme")}</Label>
        <select
          id="guest-theme"
          className="block h-9 rounded-md border bg-background px-2 text-sm"
          value={theme}
          onChange={(e) => {
            const v = e.target.value as "light" | "dark" | "auto";
            setTheme(v);
            applyTheme(v);
          }}
        >
          <option value="auto">{t("themeAuto")}</option>
          <option value="light">{t("themeLight")}</option>
          <option value="dark">{t("themeDark")}</option>
        </select>
      </div>
      <GuestDigestSetting />
      <PasswordChange onRenewed={onRenewed} />
    </section>
  );
}

function PasswordChange({ onRenewed }: { onRenewed: () => void }) {
  const t = useTranslations("guest");
  const tc = useTranslations("common");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const noCurrent = tried && !current;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setMsg(null);
    const { short, differ } = newPasswordProblems(next, again, MIN_GUEST_PASSWORD);
    if (!current || short || differ) {
      document.getElementById(!current ? "guest-current" : short ? "guest-next" : "guest-next-again")?.focus();
      return;
    }
    setBusy(true);
    try {
      await apiPost("/external/password", { current_password: current, new_password: next });
      setCurrent("");
      setNext("");
      setAgain("");
      setTried(false);
      setMsg({ ok: true, text: t("passwordChanged") });
      onRenewed();
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="max-w-sm space-y-2" data-testid="guest-password">
      <h3 className="text-sm font-medium">{t("changePassword")}</h3>
      <p className="text-xs text-muted-foreground">{t("changePasswordHint")}</p>
      <div className="space-y-1">
        <Label htmlFor="guest-current">{t("currentPassword")}</Label>
        <Input
          id="guest-current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          aria-invalid={noCurrent || undefined}
          aria-describedby={noCurrent ? "guest-current-error" : undefined}
        />
        {noCurrent && (
          <p id="guest-current-error" className="text-xs text-destructive" role="alert">
            {t("currentPasswordMissing")}
          </p>
        )}
      </div>
      <NewPasswordFields id="guest-next" label={t("newPassword")} password={next} again={again} min={MIN_GUEST_PASSWORD} tried={tried} onPassword={setNext} onAgain={setAgain} />
      {msg && (
        <p className={cn("text-sm", msg.ok ? "text-muted-foreground" : "text-destructive")} role={msg.ok ? "status" : "alert"}>
          {msg.text}
        </p>
      )}
      <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        {busy ? tc("saving") : t("changePassword")}
      </Button>
    </form>
  );
}
