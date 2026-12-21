/**
 * What became of the invitations a calendar change sends (the
 * `invitations` of a save or delete when Rave mails the guests), told as a
 * toast: in the outbox, or why the guests were not emailed.
 */
import { toast } from "sonner";
import { translate } from "@/lib/i18n";
import { localizeApiError } from "@/lib/apiErrors";
import type { InvitationsOutcome } from "@/types/calendar";

export function reportInvitations(outcome: InvitationsOutcome | null | undefined): void {
  if (!outcome) return;
  const t = translate("calendar.invitations");
  switch (outcome.status) {
    case "queued":
      if (outcome.guests > 0) {
        toast.success(outcome.method === "CANCEL" ? t("cancelQueued", { count: outcome.guests }) : t("queued", { count: outcome.guests }));
      }
      break;
    case "refused":
    case "failed":
      toast.error(t("notSent", { reason: localizeApiError({ code: outcome.code ?? undefined, message: "" }) }));
      break;
    default:
      // "skipped" (the user chose so) and "none": nothing to say.
      break;
  }
}
