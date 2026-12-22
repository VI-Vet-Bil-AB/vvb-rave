"use client";

import { useRef } from "react";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoLocked, LOCKED_CLASS, useDemo } from "@/components/shared/DemoLocked";

/**
 * A button that opens the file picker and gives the file chosen to
 * `onFile`. The public demo refuses uploads: there it is shown locked, with
 * why.
 */
export function FilePickButton({
  label,
  accept,
  busy = false,
  onFile,
  testId,
}: {
  label: string;
  accept?: string;
  busy?: boolean;
  onFile: (file: File) => void;
  testId?: string;
}) {
  const demo = useDemo();
  const input = useRef<HTMLInputElement>(null);
  if (demo) {
    return (
      <DemoLocked reason="lockedUploads" align="start">
        {(locked) => (
          <Button size="sm" className={LOCKED_CLASS} data-testid={testId} {...locked}>
            <Upload className="size-4" />
            {label}
          </Button>
        )}
      </DemoLocked>
    );
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={label}
        data-testid={testId ? `${testId}-input` : undefined}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
      <Button size="sm" onClick={() => input.current?.click()} disabled={busy} data-testid={testId}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
        {label}
      </Button>
    </>
  );
}
