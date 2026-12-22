"use client";

import { useState } from "react";
import { CsvMappingDialog } from "@/components/contacts/ContactsImportExport";
import { useImportContacts } from "@/hooks/useContacts";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type { CsvMappingNeeded } from "@/types/contact";
import { FilePickButton } from "./FilePickButton";

const ACCEPT = {
  vcf: ".vcf,.vcard,text/vcard",
  csv: ".csv,text/csv",
} as const;

/**
 * Contacts from a file, as the Contacts page's import does: a .vcf, or a
 * .csv (with the mapping step when Rave does not know its layout).
 */
export function ContactsFileImport({ kind }: { kind: "vcf" | "csv" }) {
  const t = useTranslations("contacts");
  const ti = useTranslations("importExport");
  const importContacts = useImportContacts();
  const [mapping, setMapping] = useState<{ file: File; needed: CsvMappingNeeded } | null>(null);
  const done = importContacts.isSuccess && !("needs_mapping" in importContacts.data) ? importContacts.data : null;
  return (
    <div className="space-y-2" data-testid={`contacts-file-import-${kind}`}>
      <p className="text-xs text-muted-foreground">{ti(`hint.${kind}` as "hint.vcf")}</p>
      <FilePickButton
        label={ti(`choose.${kind}` as "choose.vcf")}
        accept={ACCEPT[kind]}
        busy={importContacts.isPending}
        testId={`import-${kind}`}
        onFile={(file) =>
          importContacts.mutate(
            { file },
            {
              onSuccess: (r) => {
                if ("needs_mapping" in r) setMapping({ file, needed: r });
              },
            },
          )
        }
      />
      {importContacts.isError && (
        <p role="alert" className="text-xs text-destructive">
          {t("importFailed", { error: errorMessage(importContacts.error) })}
        </p>
      )}
      {done && (
        <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
          {t("imported", { created: done.created, updated: done.updated, skipped: done.skipped })}
        </p>
      )}
      {mapping && (
        <CsvMappingDialog
          needed={mapping.needed}
          fileName={mapping.file.name}
          pending={importContacts.isPending}
          onImport={(m) => importContacts.mutate({ file: mapping.file, mapping: m }, { onSuccess: () => setMapping(null) })}
          onClose={() => setMapping(null)}
        />
      )}
    </div>
  );
}
