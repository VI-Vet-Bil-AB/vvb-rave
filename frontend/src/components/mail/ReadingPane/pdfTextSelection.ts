/**
 * Selection in the PDF preview's text layers, as pdf.js' own viewer does it
 * (TextLayerBuilder in pdfjs-dist web/pdf_viewer.mjs): while a selection is
 * made in a page's text, the layer is marked `selecting`, which spreads its
 * endOfContent element under the whole page (pdfTextLayer.css), so a drag
 * over the gaps between lines does not jump to the end of the document.
 * Browsers that still jump (Safari, Chromium before 148) also get
 * endOfContent moved next to the selection's moving end.
 *
 * One set of document listeners serves every registered layer; they go when
 * the last layer is released.
 */

const layers = new Map<HTMLElement, HTMLElement>();
let listeners: AbortController | null = null;

/** Takes part in selection handling: `end` is the layer's endOfContent element (its last child). */
export function registerTextLayer(layer: HTMLElement, end: HTMLElement): void {
  layer.addEventListener("mousedown", () => layer.classList.add("selecting"));
  layers.set(layer, end);
  listen();
}

export function unregisterTextLayer(layer: HTMLElement): void {
  if (!layers.delete(layer)) return;
  if (layers.size === 0) {
    listeners?.abort();
    listeners = null;
  }
}

function reset(end: HTMLElement, layer: HTMLElement) {
  layer.append(end);
  end.style.width = "";
  end.style.height = "";
  end.style.userSelect = "";
  layer.classList.remove("selecting");
}

function needsEndMoved(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/\bFirefox\//.test(ua)) return false;
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string; version: string }[] } }).userAgentData?.brands;
  const chromium = brands ? brands.find((b) => b.brand === "Chromium")?.version : /\bChrome\/(\d+)\b/.exec(ua)?.[1];
  return !chromium || parseInt(chromium, 10) < 148;
}

function listen() {
  if (listeners) return;
  listeners = new AbortController();
  const { signal } = listeners;
  const resetAll = () => layers.forEach(reset);
  let pointerDown = false;
  let moveEnd: boolean | undefined;
  let prevRange: Range | null = null;

  document.addEventListener("pointerdown", () => (pointerDown = true), { signal });
  document.addEventListener(
    "pointerup",
    () => {
      pointerDown = false;
      resetAll();
    },
    { signal },
  );
  window.addEventListener(
    "blur",
    () => {
      pointerDown = false;
      resetAll();
    },
    { signal },
  );
  document.addEventListener("keyup", () => !pointerDown && resetAll(), { signal });
  document.addEventListener(
    "selectionchange",
    () => {
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) {
        resetAll();
        return;
      }
      const active = new Set<HTMLElement>();
      for (let i = 0; i < selection.rangeCount; i++) {
        const range = selection.getRangeAt(i);
        if (range.collapsed && !pointerDown) continue;
        for (const layer of layers.keys()) if (!active.has(layer) && range.intersectsNode(layer)) active.add(layer);
      }
      for (const [layer, end] of layers) {
        if (active.has(layer)) layer.classList.add("selecting");
        else reset(end, layer);
      }

      moveEnd ??= needsEndMoved();
      if (!moveEnd) return;
      // Put endOfContent right after (or before) the end being dragged, so
      // the browser extends the selection to it rather than past the page.
      const range = selection.getRangeAt(0);
      const modifyStart =
        prevRange !== null &&
        (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
          range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
      let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
      if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
      if (!modifyStart && range.endOffset === 0 && anchor) {
        do {
          while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
          anchor = anchor?.previousSibling ?? null;
        } while (anchor && !anchor.childNodes.length);
      }
      const parent = anchor?.parentElement;
      const layer = parent?.closest<HTMLElement>(".textLayer");
      const end = layer ? layers.get(layer) : undefined;
      if (anchor && parent && layer && end) {
        end.style.width = layer.style.width;
        end.style.height = layer.style.height;
        end.style.userSelect = "text";
        parent.insertBefore(end, modifyStart ? anchor : anchor.nextSibling);
      }
      prevRange = range.cloneRange();
    },
    { signal },
  );
}
