"use client";

import { useEffect } from "react";
import { useScanAvailable } from "@/hooks/useScanAvailable";
import { useFilesEnabled, useFilesSettings } from "@/hooks/useFiles";
import { sendScanPresets } from "@/lib/nativeBridge";
import { usableScanFolders } from "@/lib/scan";

/**
 * The Android app's scan folder shortcuts follow Settings → Files: the list
 * (without the broken ones) goes to the app when it says it can scan and
 * whenever the list changes; none when Files are off. Mounted once in the
 * signed-in app.
 */
export function useScanPresetSync(): void {
  const scan = useScanAvailable();
  const files = useFilesEnabled();
  const { data, isSuccess } = useFilesSettings(scan && files);
  useEffect(() => {
    if (!scan) return;
    if (!files) {
      sendScanPresets([]);
      return;
    }
    if (!isSuccess) return;
    sendScanPresets(usableScanFolders(data?.scan_folders).map((f) => ({ id: f.id, name: f.name })));
  }, [scan, files, isSuccess, data]);
}
