"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** What is wrong with a new password typed twice (nothing when both are false). */
export function newPasswordProblems(password: string, again: string, min: number) {
  return { short: [...password].length < min, differ: again !== password };
}

/**
 * A new password and its repeat, as the guest's password forms ask for them.
 * While typing, a count against the minimum; once a save was tried (`tried`),
 * what is wrong is said next to the field, in red, and read out. The forms
 * keep their button enabled and check on submit, so nothing waits silently.
 */
export function NewPasswordFields({
  id,
  label,
  password,
  again,
  min,
  tried,
  onPassword,
  onAgain,
}: {
  id: string;
  label: string;
  password: string;
  again: string;
  min: number;
  tried: boolean;
  onPassword: (v: string) => void;
  onAgain: (v: string) => void;
}) {
  const t = useTranslations("guest");
  const count = [...password].length;
  const { short, differ } = newPasswordProblems(password, again, min);
  const shortShown = short && tried;
  const differShown = differ && (tried || (again.length > 0 && !short));
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => onPassword(e.target.value)}
          aria-invalid={shortShown || undefined}
          aria-describedby={`${id}-hint`}
        />
        <p
          id={`${id}-hint`}
          className={cn("text-xs", shortShown ? "text-destructive" : "text-muted-foreground")}
          role={shortShown ? "alert" : undefined}
          data-testid="password-length"
        >
          {shortShown
            ? t("passwordTooShortCount", { count, min })
            : count > 0 && short
              ? t("passwordCount", { count, min })
              : t("passwordTooShort", { min })}
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-again`}>{t("repeatPassword")}</Label>
        <Input
          id={`${id}-again`}
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => onAgain(e.target.value)}
          aria-invalid={differShown || undefined}
          aria-describedby={differShown ? `${id}-again-error` : undefined}
        />
        {differShown && (
          <p id={`${id}-again-error`} className="text-xs text-destructive" role={tried ? "alert" : undefined}>
            {t("passwordsDiffer")}
          </p>
        )}
      </div>
    </>
  );
}
