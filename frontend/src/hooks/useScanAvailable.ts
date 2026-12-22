"use client";

import { useSyncExternalStore } from "react";
import { appCapabilities, subscribeAppCapabilities } from "@/lib/nativeBridge";

/** Whether the Android app can scan (its `capabilities`); never in a browser. */
export function useScanAvailable(): boolean {
  return useSyncExternalStore(subscribeAppCapabilities, () => appCapabilities().scan, () => false);
}
