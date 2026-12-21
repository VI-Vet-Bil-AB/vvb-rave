"use client";

import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { signInFailure, type SignInPart } from "./model";

const PART_KEY: Record<SignInPart, "partLogin" | "partServer" | "partTls"> = { login: "partLogin", server: "partServer", tls: "partTls" };

/**
 * Why adding or signing in to a mail account failed, saying which part: the
 * username or password (with the usernames tried and the other forms a
 * server may want), the server (its name or port), or the secure connection.
 * Anything else, or a message of the form's own, is shown as it is.
 */
export function SignInError({ error }: { error: unknown }) {
  const t = useTranslations("settings.accounts.signInError");
  if (error == null || error === "") return null;
  if (typeof error === "string") {
    return (
      <p className="text-sm text-destructive" role="alert">
        {error}
      </p>
    );
  }
  const { part, tried } = signInFailure(error);
  return (
    <div className="space-y-1 text-sm" role="alert" data-testid="sign-in-error" data-part={part ?? "other"}>
      {part && <p className="font-medium text-destructive">{t(PART_KEY[part])}</p>}
      {part !== "login" && <p className="text-destructive">{errorMessage(error)}</p>}
      {part === "login" && tried.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="sign-in-tried">
          {t("tried", { usernames: tried.join(", ") })}
        </p>
      )}
      {part === "login" && <p className="text-xs text-muted-foreground">{t("forms")}</p>}
    </div>
  );
}
