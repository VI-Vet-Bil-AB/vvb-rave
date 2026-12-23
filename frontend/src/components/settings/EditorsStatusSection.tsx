"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EditorsStatus } from "@/hooks/useStatus";
import { useTranslations } from "@/lib/i18n";
import { SettingsRow, SettingsSection, StatusBadge } from "./SettingsUi";

type Tone = "ok" | "warn" | "error" | "muted";

/** How long the browser waits for the editors' probe page (deploy/office/probe.html). */
export const EDITORS_PROBE_TIMEOUT_MS = 10_000;

type ProbeResult = "checking" | "ok" | "failed";

/**
 * The check only the browser can make: frame the editors' probe page from
 * their address and wait for its message. It comes when this browser
 * reaches the address and the editors let this page frame them
 * (frame-ancestors); neither can be seen from Rave's server.
 */
function useEditorsProbe(url: string | null, run: number): ProbeResult {
  const [result, setResult] = useState<{ run: number; value: ProbeResult }>({ run: -1, value: "checking" });
  useEffect(() => {
    if (!url) return;
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return;
    }
    let timer = 0;
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "editors check";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
    };
    const done = (value: ProbeResult) => {
      cleanup();
      setResult({ run, value });
    };
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin === origin && ev.source === frame.contentWindow && (ev.data as { rave?: unknown } | null)?.rave === "probe") done("ok");
    };
    window.addEventListener("message", onMessage);
    timer = window.setTimeout(() => done("failed"), EDITORS_PROBE_TIMEOUT_MS);
    frame.src = `${url}/probe.html?host=${encodeURIComponent(window.location.origin)}`;
    document.body.appendChild(frame);
    return cleanup;
  }, [url, run]);
  return result.run === run ? result.value : "checking";
}

/** Administrators: the document editors (OFFICE_EDITOR_URL), from the server and from this browser. */
export function EditorsStatusSection({ editors }: { editors: EditorsStatus }) {
  const t = useTranslations("settings.status");
  const [run, setRun] = useState(0);
  const on = editors.state === "on" && !!editors.url;
  const server = editors.server;
  const pageOrigin = typeof window === "undefined" ? "" : window.location.origin;
  const mixed = on && pageOrigin.startsWith("https:") && editors.url!.startsWith("http:");
  // An older rave-office image (no probe page): nothing for the browser to load.
  const noProbe = !!server?.reachable && !server.probe;
  const probe = useEditorsProbe(on && !mixed && !noProbe ? editors.url : null, run);
  const allowed = server?.frame_ancestors?.split(/\s+/).filter(Boolean) ?? null;
  const notAllowed = !!allowed && pageOrigin !== "" && !allowed.includes(pageOrigin) && !allowed.includes("*");

  if (!on) {
    const main: { text: string; badge: string; tone: Tone } =
      editors.state === "no_files"
        ? { text: t("editorsNoFilesDetail", { url: editors.url ?? "" }), badge: t("editorsBadgeProblem"), tone: "warn" }
        : editors.state === "refused"
          ? { text: t("editorsRefusedDetail", { reason: editors.refused ?? "" }), badge: t("editorsBadgeRefused"), tone: "error" }
          : { text: t("editorsOffDetail"), badge: t("editorsBadgeOff"), tone: "muted" };
    return (
      <SettingsSection id="setting-editors-status" title={t("editors")}>
        <SettingsRow label={t("editorsSetup")} description={main.text}>
          <StatusBadge tone={main.tone}>{main.badge}</StatusBadge>
        </SettingsRow>
      </SettingsSection>
    );
  }

  const serverRow: { text: string; tone: Tone; badge: string } = !server
    ? { text: t("editorsBrowserChecking"), tone: "muted", badge: t("editorsBrowserChecking") }
    : server.reachable
      ? {
          text: allowed ? t("editorsServerOk", { origins: allowed.join(", ") }) : t("editorsServerOkNoFrame"),
          tone: "ok",
          badge: t("editorsAnswers"),
        }
      : server.http_status
        ? { text: t("editorsServerStatus", { status: server.http_status }), tone: "warn", badge: t("editorsNoAnswer") }
        : { text: t("editorsServerFailed", { error: server.error ?? "" }), tone: "warn", badge: t("editorsNoAnswer") };

  const browserRow: { text: string; tone: Tone; badge: string } = mixed
    ? { text: t("editorsBrowserMixed"), tone: "error", badge: t("editorsNoAnswer") }
    : noProbe
      ? { text: t("editorsBrowserNoProbe"), tone: "muted", badge: t("editorsNotChecked") }
      : probe === "checking"
        ? { text: t("editorsBrowserChecking"), tone: "muted", badge: t("editorsBrowserChecking") }
        : probe === "ok"
          ? { text: t("editorsBrowserOk"), tone: "ok", badge: t("editorsAnswers") }
          : {
              text: notAllowed
                ? t("editorsBrowserNotAllowed", { origins: allowed!.join(", "), origin: pageOrigin })
                : t("editorsBrowserFailed", { url: editors.url!, origin: pageOrigin }),
              tone: "error",
              badge: t("editorsNoAnswer"),
            };

  const fine = browserRow.tone === "ok" || (noProbe && serverRow.tone === "ok");
  const failing = browserRow.tone === "error";
  return (
    <SettingsSection id="setting-editors-status" title={t("editors")}>
      <SettingsRow label={t("editorsSetup")} description={t("editorsOnDetail", { url: editors.url! })}>
        <StatusBadge tone={fine ? "ok" : failing ? "error" : "muted"}>
          {fine ? t("editorsBadgeOn") : failing ? t("editorsBadgeProblem") : t("editorsBrowserChecking")}
        </StatusBadge>
      </SettingsRow>
      <SettingsRow label={t("editorsServer")} description={serverRow.text}>
        <StatusBadge tone={serverRow.tone}>{serverRow.badge}</StatusBadge>
      </SettingsRow>
      <SettingsRow label={t("editorsBrowser")} description={browserRow.text}>
        <div className="flex items-center gap-2">
          <StatusBadge tone={browserRow.tone}>{browserRow.badge}</StatusBadge>
          {!mixed && !noProbe && (
            <Button variant="outline" size="sm" onClick={() => setRun((r) => r + 1)} disabled={probe === "checking"}>
              <RefreshCw className="size-4" />
              {t("editorsCheckAgain")}
            </Button>
          )}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
