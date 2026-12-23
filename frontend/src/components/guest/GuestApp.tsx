"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost, fetchAccounts } from "@/lib/api";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { useAuthStore } from "@/stores/useAuthStore";
import { MIN_GUEST_PASSWORD } from "@/hooks/useExternalPeople";
import type { InvitationInfo } from "@/types/externalPeople";
import { GuestFiles } from "./GuestFiles";
import { NewPasswordFields, newPasswordProblems } from "./NewPassword";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** The invitation token in the address (`#invite=…`), taken out of it at once. */
function takeInviteToken(): string | null {
  if (typeof window === "undefined") return null;
  const m = /(?:^#|&)invite=([A-Za-z0-9_-]{43})(?:&|$)/.exec(window.location.hash);
  if (!m) return null;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  return m[1];
}

type View = { kind: "loading" } | { kind: "signin"; notice?: string } | { kind: "invite"; token: string } | { kind: "mailbox" } | { kind: "files" };

/**
 * The whole page of a person outside Rave: sign in (email and password),
 * choose a password from an invitation link, then the files shared with them.
 * A browser signed in to a mailbox is sent to the mail app instead: a browser
 * holds one or the other (the server says so too).
 */
export function GuestApp() {
  const t = useTranslations("guest");
  const setAccounts = useAuthStore((s) => s.setAccounts);
  const [view, setView] = useState<View>({ kind: "loading" });
  const qc = useQueryClient();

  // Signed out (or the session ended): nothing of theirs stays for whoever
  // signs in next in this browser, and what is new is asked again.
  const showingFiles = view.kind === "files";
  useEffect(() => {
    if (!showingFiles) qc.clear();
  }, [showingFiles, qc]);

  const load = async (notice?: string) => {
    try {
      const data = await fetchAccounts();
      const ext = data.accounts.filter((a) => a.external);
      if (ext.length > 0) {
        setAccounts(ext);
        setView({ kind: "files" });
      } else if (data.accounts.length > 0) {
        setView({ kind: "mailbox" });
      } else {
        setAccounts([]);
        setView({ kind: "signin", notice });
      }
    } catch {
      setView({ kind: "signin", notice });
    }
  };

  useEffect(() => {
    const token = takeInviteToken();
    if (token) setView({ kind: "invite", token }); // eslint-disable-line react-hooks/set-state-in-effect -- the address is only readable after hydration
    else void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (view.kind === "files") return <GuestFiles onSignedOut={() => void load(t("signedOut"))} onRenewed={() => void load()} />;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        {view.kind === "loading" && (
          <CardContent className="flex justify-center p-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </CardContent>
        )}
        {view.kind === "signin" && <GuestSignIn notice={view.notice} onDone={() => void load()} />}
        {view.kind === "invite" && <GuestOnboarding token={view.token} onDone={(signedIn) => (signedIn ? void load() : setView({ kind: "signin", notice: t("passwordSetSignIn") }))} />}
        {view.kind === "mailbox" && (
          <>
            <CardHeader>
              <CardTitle>{t("mailboxTitle")}</CardTitle>
              <CardDescription>{t("mailboxHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <a href={`${BASE}/mail`}>{t("openMail")}</a>
              </Button>
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
}

/** Email and password (no mail server is asked: Rave checks these itself). */
export function GuestSignIn({ notice, onDone }: { notice?: string; onDone: () => void }) {
  const t = useTranslations("guest");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiPost("/auth/external/login", { email: email.trim(), password });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <CardHeader>
        <CardTitle>{t("signInTitle")}</CardTitle>
        <CardDescription>{t("signInHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {notice && (
          <p className="mb-3 text-sm text-muted-foreground" role="status">
            {notice}
          </p>
        )}
        <form onSubmit={(e) => void submit(e)} className="space-y-3" data-testid="guest-signin">
          <div className="space-y-1">
            <Label htmlFor="guest-email">{t("email")}</Label>
            <Input id="guest-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="guest-password">{t("password")}</Label>
            <Input id="guest-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy || !email || !password}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {t("signIn")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("forgot")}</p>
        </form>
      </CardContent>
    </>
  );
}

/** An invitation link: who invited them, and their password (twice). */
export function GuestOnboarding({ token, onDone }: { token: string; onDone: (signedIn: boolean) => void }) {
  const t = useTranslations("guest");
  const tc = useTranslations("common");
  const [info, setInfo] = useState<InvitationInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    apiPost<InvitationInfo>("/auth/external/invitation", { token }).then(setInfo, (err) => {
      // The server answers `valid: false` for a link that does not work, so
      // anything else is the server not being reached: say so, not "expired".
      if (err instanceof ApiRequestError) setInfo({ valid: false });
      else setLoadError(errorMessage(err));
    });
  }, [token, attempt]);
  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };
  const min = info?.min_password ?? MIN_GUEST_PASSWORD;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    const { short, differ } = newPasswordProblems(password, again, min);
    if (short || differ) {
      document.getElementById(short ? "guest-new" : "guest-new-again")?.focus();
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost<{ signed_in?: boolean }>("/auth/external/onboard", { token, password });
      onDone(r.signed_in !== false);
    } catch (err) {
      // Used, expired or replaced meanwhile: the page for that, not a line.
      if (err instanceof ApiRequestError && err.code === "FILES_EXTERNAL_INVITE_INVALID") setInfo({ valid: false });
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  if (loadError)
    return (
      <CardHeader>
        <CardTitle>{t("linkUnreachableTitle")}</CardTitle>
        <CardDescription role="alert">{loadError}</CardDescription>
        <Button variant="outline" className="mt-3" onClick={retry}>
          {tc("retry")}
        </Button>
      </CardHeader>
    );
  if (!info)
    return (
      <CardContent className="flex justify-center p-8">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </CardContent>
    );
  if (!info.valid)
    return (
      <CardHeader>
        <CardTitle>{t("linkInvalidTitle")}</CardTitle>
        <CardDescription role="alert">{t("linkInvalid")}</CardDescription>
        <Button variant="outline" className="mt-3" onClick={() => onDone(false)}>
          {t("goSignIn")}
        </Button>
      </CardHeader>
    );
  const who = (info.invited_by ?? []).join(", ");
  return (
    <>
      <CardHeader>
        <CardTitle>{t("welcome", { name: info.name ?? "" })}</CardTitle>
        <CardDescription>{who ? t("sharedFilesWithYou", { who }) : t("sharedFilesWithYouNobody")}</CardDescription>
        <p className="text-xs text-muted-foreground">{t("signInWith", { email: info.email ?? "" })}</p>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3" data-testid="guest-onboard">
          <input type="email" autoComplete="username" value={info.email ?? ""} readOnly hidden />
          <NewPasswordFields
            id="guest-new"
            label={info.password_set ? t("newPasswordAgain") : t("choosePassword")}
            password={password}
            again={again}
            min={min}
            tried={tried}
            onPassword={setPassword}
            onAgain={setAgain}
          />
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy} aria-busy={busy || undefined}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {busy ? tc("saving") : t("setPassword")}
          </Button>
        </form>
      </CardContent>
    </>
  );
}
