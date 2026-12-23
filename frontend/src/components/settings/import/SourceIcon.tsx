"use client";

import { Archive, CalendarDays, Contact, FileArchive, FileStack, FileText, HardDriveDownload, KeyRound, Mail, Mails, NotebookPen, Sheet } from "lucide-react";
import type { ImportSource } from "@/lib/importSources";
import { ProviderIcon } from "../accounts/ProviderIcon";

const ICONS = {
  imap: Mail,
  takeout: Archive,
  drive: HardDriveDownload,
  paperless: FileStack,
  mbox: Mails,
  eml: FileText,
  pst: FileArchive,
  vcf: Contact,
  csv: Sheet,
  ics: CalendarDays,
  trilium: NotebookPen,
  pgp: KeyRound,
} as const;

/** A source's mark: Google's and Microsoft's own, an icon for the rest. */
export function SourceIcon({ source, className = "size-4" }: { source: ImportSource; className?: string }) {
  if (source === "gmail") return <ProviderIcon provider="google" className={`${className} border-0 bg-transparent`} />;
  if (source === "outlook") return <ProviderIcon provider="microsoft" className={`${className} border-0 bg-transparent`} />;
  const Icon = ICONS[source];
  return <Icon className={className} aria-hidden />;
}
