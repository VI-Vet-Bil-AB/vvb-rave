"use client";

import { GuestApp } from "@/components/guest/GuestApp";

/**
 * People outside Rave (FILES_EXTERNAL_USERS): sign-in, choosing a password
 * from an invitation link (`#invite=<token>`) and the files shared with
 * them. The server serves this page at `/guest` (exported as guest.html).
 */
export default function GuestPage() {
  return <GuestApp />;
}
