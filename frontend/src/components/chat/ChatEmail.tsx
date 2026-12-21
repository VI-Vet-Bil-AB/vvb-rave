"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileCode, Mail, ShieldAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/Dialog";
import { ResizeHandle } from "@/components/shared/ResizeHandle";
import { EmailRenderer, hasRemoteResources } from "@/components/mail/EmailRenderer";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useServerCapability } from "@/hooks/usePgp";
import { apiGet } from "@/lib/api";
import { chatMediaPath } from "@/lib/chatMedia";
import { remoteImageView } from "@/lib/remoteImages";
import { formatDateTime, formatTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import type { ChatEmail, ChatMedia as Media } from "@/types/chat";
import { SnippetView } from "./ChatMedia";

/*
 * Emails posted to a chat (#191): an email sent to a Slack channel's address
 * (an AWS alarm, a form) reaches Rave through the bridge as a file of its
 * HTML, named after its subject. As in Slack it shows as a small card in the
 * timeline; clicking it opens the email beside the room, where threads open,
 * rendered in the mail's sandboxed frame.
 */

/** An email file of a message: what the card and the panel show. */
export interface EmailTarget {
  room: string;
  eventId: string;
  /** The file's name: the subject. */
  subject: string;
  ts: number;
  media: Media;
  /** The file's download link and name. */
  download: string;
  downloadName: string;
  /** Sender and recipient when a bridge passes them on (mautrix-slack does not yet): rows only when given. */
  from?: string | null;
  to?: string | null;
}

/** Opens an email in the room's side panel (none outside a room: the card opens a dialog). */
export const EmailPanelContext = createContext<((target: EmailTarget) => void) | null>(null);

/** An email in the timeline, as Slack's: an envelope, the subject and the time; a click opens it. */
export function EmailCard({ target }: { target: EmailTarget }) {
  const t = useTranslations("chat");
  const open = useContext(EmailPanelContext);
  const [dialog, setDialog] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => (open ? open(target) : setDialog(true))}
        className="flex w-full min-w-0 max-w-sm items-center gap-2.5 rounded-md border border-border bg-background/60 px-2.5 py-2 text-left hover:bg-accent/40"
        title={t("emailOpen")}
        data-testid="chat-email"
      >
        <Mail className="size-5 shrink-0 opacity-70" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium" data-testid="chat-email-subject">
            {target.subject}
          </span>
          <span className="block text-xs opacity-70">
            {t("email")} · {formatTime(new Date(target.ts))}
          </span>
        </span>
      </button>
      {dialog && (
        <Dialog title={target.subject} onClose={() => setDialog(false)} size="lg" testId="chat-email-dialog" bodyClassName="flex h-[70vh] flex-col p-0">
          <EmailView target={target} />
        </Dialog>
      )}
    </>
  );
}

/** The panel's width: at least 300 px, at most 60 % of the window (the thread panel's, whose width it shares). */
function clampWidth(w: number): number {
  const max = typeof window === "undefined" ? 800 : window.innerWidth * 0.6;
  return Math.round(Math.max(300, Math.min(w, max)));
}

/** An email beside the room (in place of a thread), over it on a phone. */
export function ChatEmailPanel({ target, onClose }: { target: EmailTarget; onClose: () => void }) {
  const t = useTranslations("chat");
  const mobile = useIsMobile();
  const width = useUiStore((s) => s.chatThreadWidth);
  const setWidth = useUiStore((s) => s.setChatThreadWidth);
  const shownWidth = clampWidth(width);
  const getWidth = useCallback(() => shownWidth, [shownWidth]);
  const resize = useCallback((w: number) => setWidth(clampWidth(w)), [setWidth]);
  return (
    <>
      {!mobile && <ResizeHandle reverse getSize={getWidth} setSize={resize} />}
      <aside
        aria-label={t("email")}
        data-testid="chat-email-panel"
        className={cn("flex min-h-0 flex-col bg-background", mobile ? "absolute inset-0 z-20" : "shrink-0 border-l border-border")}
        style={mobile ? undefined : { width: shownWidth }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.defaultPrevented) {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{t("email")}</h3>
          <Button variant="ghost" size="icon" aria-label={t("emailClose")} title={t("emailClose")} onClick={onClose} autoFocus={!mobile} data-testid="chat-email-close">
            <X className="size-4" />
          </Button>
        </div>
        <EmailView key={`${target.room}\u0000${target.eventId}`} target={target} />
      </aside>
    </>
  );
}

/** A labelled line of the email's header. */
function HeaderRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-xs">
      <dt className="w-10 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * The email: subject, date (From and To when known), View source and
 * Download, and the body as the reading pane shows a mail's: the same
 * sandboxed frame, remote images as Settings → Reading → Remote images says
 * (with "Show images" when held back), light mail in the dark theme as the
 * user chose. View source is the file's code view.
 */
function EmailView({ target }: { target: EmailTarget }) {
  const t = useTranslations("chat");
  const tr = useTranslations("reader");
  const tc = useTranslations("common");
  const [source, setSource] = useState(false);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [shown, setShown] = useState(false);
  const proxyOn = useServerCapability("image_proxy", false);
  const lightEmailsDark = useDisplayPreferences().data?.light_emails_dark ?? "dim";
  const path = chatMediaPath(target.room, target.eventId);
  const email = useQuery({
    queryKey: ["chat-email", path],
    queryFn: () => apiGet<ChatEmail>(`${path}/email`),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: false,
  });
  const data = email.data;
  const view = remoteImageView(data?.remote_images, shown, proxyOn);
  const banner = !source && !!data && view.blockRemote && hasRemoteResources(data.html, { proxied: view.blockProxied });
  const failed = (
    <div className="flex flex-col items-start gap-2 p-4 text-sm text-muted-foreground" data-testid="chat-email-failed">
      {t("emailFailed")}
      <a href={target.download} download={target.downloadName} className="flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline">
        <Download className="size-4" aria-hidden />
        {tc("download")}
      </a>
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-border px-4 py-3">
        <h4 className="break-words text-base font-semibold" data-testid="chat-email-panel-subject">
          {target.subject}
        </h4>
        <dl className="flex flex-col gap-0.5">
          {target.from && <HeaderRow label={t("emailFrom")}>{target.from}</HeaderRow>}
          {target.to && <HeaderRow label={t("emailTo")}>{target.to}</HeaderRow>}
        </dl>
        <div className="flex items-center gap-2">
          <time className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dateTime={new Date(target.ts).toISOString()}>
            {formatDateTime(target.ts)}
          </time>
          <Button
            variant={source ? "secondary" : "ghost"}
            size="sm"
            className="h-7 text-xs"
            onClick={() => setSource((s) => !s)}
            aria-pressed={source}
            data-testid="chat-email-source"
          >
            {source ? <Mail className="size-4" aria-hidden /> : <FileCode className="size-4" aria-hidden />}
            {source ? t("emailViewMail") : t("emailViewSource")}
          </Button>
          <a
            href={target.download}
            download={target.downloadName}
            className="flex size-7 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/15"
            aria-label={tc("download")}
            title={tc("download")}
            data-testid="chat-email-download"
          >
            <Download className="size-4" aria-hidden />
          </a>
        </div>
      </div>
      {banner && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/50 px-4 py-2" data-testid="chat-email-remote">
          <ShieldAlert className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex-1 text-xs text-muted-foreground">{tr("remote.blocked")}</span>
          <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => setShown(true)}>
            {tr("remote.allow")}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {source ? (
          sourceFailed ? (
            failed
          ) : (
            <div className="p-3">
              <SnippetView
                media={target.media}
                name={target.subject}
                path={path}
                href={target.download}
                onFail={() => setSourceFailed(true)}
                asSource
              />
            </div>
          )
        ) : email.isError ? (
          failed
        ) : !data ? (
          <div className="m-4 h-32 animate-pulse rounded bg-black/5 dark:bg-white/5" aria-busy="true" />
        ) : (
          <EmailRenderer
            html={data.html}
            text={null}
            blockRemoteResources={view.blockRemote}
            blockProxiedImages={view.blockProxied}
            emailTheme={data.email_theme}
            lightEmailsDark={lightEmailsDark}
          />
        )}
      </div>
    </div>
  );
}
