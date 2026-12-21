"use client";

import { useState } from "react";
import { DateTimeField } from "@/components/shared/DateTimeField";
import { useTranslations } from "@/lib/i18n";
import { SegmentedControl } from "../SettingsUi";

/** When a token stops working: never, in 7, 30 or 90 days, or at the end of a chosen day. */
export type ExpiryChoice = "never" | "7" | "30" | "90" | "date";

export interface Expiry {
  choice: ExpiryChoice;
  /** `YYYY-MM-DD`, for "date". */
  date: string;
}

export const NEVER: Expiry = { choice: "never", date: "" };

const two = (n: number) => String(n).padStart(2, "0");

/** A day as `YYYY-MM-DD` in the browser's time zone. */
export function localDay(unix: number): string {
  const d = new Date(unix * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The last second of a day (`YYYY-MM-DD`) in the browser's time zone, as Unix seconds; null for no valid day. */
export function endOfDay(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
  return Number.isNaN(d.getTime()) ? null : Math.floor(d.getTime() / 1000);
}

/**
 * The end date to send: null for never, Unix seconds otherwise; undefined
 * when a day is chosen but missing or already over (nothing to send yet).
 */
export function expiryAt(e: Expiry, now: number = Date.now() / 1000): number | null | undefined {
  switch (e.choice) {
    case "never":
      return null;
    case "date": {
      const at = endOfDay(e.date);
      return at !== null && at > now ? at : undefined;
    }
    default:
      return Math.floor(now) + Number(e.choice) * 86_400;
  }
}

/** The field's starting value for a token's end date (a day when it has one). */
export function expiryOf(expiresAt: number | null | undefined): Expiry {
  return expiresAt ? { choice: "date", date: localDay(expiresAt) } : NEVER;
}

/**
 * Expires: never, 7 / 30 / 90 days, or a day (the date field follows the
 * Date format setting). `neverHint` says what still ends a token that never
 * expires (agents and app passwords stop when unused long).
 */
export function ExpiryField({
  value,
  onChange,
  neverHint,
  idPrefix,
}: {
  value: Expiry;
  onChange: (e: Expiry) => void;
  neverHint?: boolean;
  idPrefix: string;
}) {
  const t = useTranslations("settings.access.expiry");
  const options: { value: ExpiryChoice; label: string }[] = [
    { value: "never", label: t("never") },
    { value: "7", label: t("days", { count: 7 }) },
    { value: "30", label: t("days", { count: 30 }) },
    { value: "90", label: t("days", { count: 90 }) },
    { value: "date", label: t("date") },
  ];
  // When the field was shown: today is the earliest day, tomorrow the one offered first.
  const [opened] = useState(() => Date.now() / 1000);
  const tomorrow = localDay(opened + 86_400);
  const past = value.choice === "date" && value.date !== "" && expiryAt(value) === undefined;
  return (
    <div className="space-y-2" data-testid={`${idPrefix}-expiry`}>
      <div className="text-sm font-medium">{t("label")}</div>
      <SegmentedControl
        ariaLabel={t("label")}
        value={value.choice}
        options={options}
        onChange={(choice) => onChange({ choice, date: choice === "date" ? value.date || tomorrow : value.date })}
      />
      {value.choice === "date" && (
        <div className="max-w-48">
          <DateTimeField
            id={`${idPrefix}-expiry-date`}
            dateOnly
            ariaLabel={t("dateLabel")}
            value={value.date}
            min={localDay(opened)}
            onChange={(date) => onChange({ choice: "date", date })}
          />
        </div>
      )}
      {past && <p className="text-xs text-destructive">{t("past")}</p>}
      {value.choice === "never" && neverHint && <p className="text-xs text-muted-foreground">{t("neverHint")}</p>}
      {value.choice === "date" && !past && <p className="text-xs text-muted-foreground">{t("dateHint")}</p>}
    </div>
  );
}
