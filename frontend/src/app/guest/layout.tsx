import type { Metadata } from "next";

// The page of people outside Rave: never indexed, and an onboarding link's
// token (in the fragment) never sent on as a referrer.
export const metadata: Metadata = {
  title: "Rave",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  openGraph: null,
  twitter: null,
};

export default function GuestLayout({ children }: { children: React.ReactNode }) {
  return children;
}
