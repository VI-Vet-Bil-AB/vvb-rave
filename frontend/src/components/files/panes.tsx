"use client";

import { useCallback } from "react";
import { Info, PanelRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";

/** A pane's width: at least `min`, at most a share of the window. */
export function clampPane(w: number, min: number, share: number): number {
  const max = typeof window === "undefined" ? 800 : window.innerWidth * share;
  return Math.round(Math.max(min, Math.min(w, Math.max(min, max))));
}

/** The list beside the preview pane: narrower, and its toolbar no longer fits. */
export const PANE_LIST_MIN = 320;
/** Windows wide enough for the tree, the list, the preview pane and the details. */
export const PANE_QUERY = "(width >= 75rem)";

/**
 * The panes beside a Files list, the same for My files and a share's
 * recipient, kept in this browser (rav-ui-settings): the details on or off
 * and their width, the preview pane (wide windows only) on or off and the
 * list's width beside it. Turning the preview pane on shows the details
 * too: the document beside its fields.
 */
export function useFilesPanes() {
  const wide = useMediaQuery(PANE_QUERY);
  const detailWidth = clampPane(useUiStore((s) => s.filesDetailWidth), 260, 0.45);
  const setDetailWidth = useUiStore((s) => s.setFilesDetailWidth);
  const getDetailWidth = useCallback(() => detailWidth, [detailWidth]);
  const resizeDetail = useCallback((w: number) => setDetailWidth(clampPane(w, 260, 0.45)), [setDetailWidth]);
  const previewPane = useUiStore((s) => s.filesPreviewPane);
  const setPreviewPane = useUiStore((s) => s.setFilesPreviewPane);
  const paneListWidth = clampPane(useUiStore((s) => s.filesPaneListWidth), PANE_LIST_MIN, 0.4);
  const setPaneListWidth = useUiStore((s) => s.setFilesPaneListWidth);
  const getPaneListWidth = useCallback(() => paneListWidth, [paneListWidth]);
  const resizePaneList = useCallback((w: number) => setPaneListWidth(clampPane(w, PANE_LIST_MIN, 0.4)), [setPaneListWidth]);
  const showDetails = useUiStore((s) => s.filesShowDetails);
  const storeShowDetails = useUiStore((s) => s.setFilesShowDetails);
  const setShowDetails = useCallback(
    (v: boolean | ((prev: boolean) => boolean)) => storeShowDetails(typeof v === "function" ? v(useUiStore.getState().filesShowDetails) : v),
    [storeShowDetails],
  );
  const togglePreviewPane = useCallback(() => {
    if (!useUiStore.getState().filesPreviewPane) storeShowDetails(true);
    setPreviewPane(!useUiStore.getState().filesPreviewPane);
  }, [setPreviewPane, storeShowDetails]);
  return { wide, detailWidth, getDetailWidth, resizeDetail, previewPane, togglePreviewPane, paneListWidth, getPaneListWidth, resizePaneList, showDetails, setShowDetails };
}

/** The toolbar's preview pane switch. */
export function PreviewPaneButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useTranslations("files");
  return (
    <Button variant="ghost" size="icon-sm" aria-pressed={on} aria-label={t("previewPane.toggle")} title={t("previewPane.toggle")} onClick={onToggle} data-testid="files-preview-pane-toggle">
      <PanelRight className="size-4" />
    </Button>
  );
}

/** The toolbar's details switch. */
export function DetailsButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useTranslations("files");
  return (
    <Button variant="ghost" size="icon-sm" aria-pressed={on} aria-label={t("details.title")} title={t("details.title")} onClick={onToggle} data-testid="files-details-toggle">
      <Info className="size-4" />
    </Button>
  );
}
