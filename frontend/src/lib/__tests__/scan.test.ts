import { beforeEach, describe, expect, it } from "vitest";
import { cleanScanName, lastScanFolder, rememberScanFolder, scanProblem, scanStamp, scanUploadItems } from "../scan";

describe("scan names and folder", () => {
  beforeEach(() => localStorage.clear());

  it("stamps the time without a colon", () => {
    expect(scanStamp(new Date(2026, 11, 22, 14, 5))).toBe("2026-12-22 14.05");
    expect(scanStamp(new Date(2027, 0, 3, 9, 0))).toBe("2027-01-03 09.00");
  });

  it("cleans the name typed: no folders, no extension, a fallback when empty", () => {
    expect(cleanScanName("  Invoice  March ", "Scan")).toBe("Invoice March");
    expect(cleanScanName("a/b\\c", "Scan")).toBe("a b c");
    expect(cleanScanName("Receipt.PDF", "Scan")).toBe("Receipt");
    expect(cleanScanName("..hidden", "Scan")).toBe("hidden");
    expect(cleanScanName("   ", "Scan 2026-12-22 14.05")).toBe("Scan 2026-12-22 14.05");
    expect(cleanScanName("x".repeat(300), "Scan")).toHaveLength(200);
  });

  it("names one file after the scan and several pages with a number", () => {
    const pdf = new File([new Uint8Array([1])], "scan.pdf", { type: "application/pdf" });
    expect(scanUploadItems("Invoice", [pdf]).map((i) => [i.path, i.file.name, i.file.type])).toEqual([["Invoice.pdf", "Invoice.pdf", "application/pdf"]]);
    const pages = [new File(["a"], "scan-1.jpg", { type: "image/jpeg" }), new File(["b"], "page", { type: "image/jpeg" })];
    expect(scanUploadItems("Letter", pages).map((i) => i.path)).toEqual(["Letter (1).jpg", "Letter (2).jpg"]);
  });

  it("remembers the last folder, the top included", () => {
    expect(lastScanFolder()).toBeUndefined();
    rememberScanFolder(12);
    expect(lastScanFolder()).toBe(12);
    rememberScanFolder(null);
    expect(lastScanFolder()).toBeNull();
    localStorage.setItem("rave-scan-folder", "nonsense");
    expect(lastScanFolder()).toBeUndefined();
  });

  it("says nothing for a cancelled scan, why for the rest", () => {
    expect(scanProblem("ok")).toBeNull();
    expect(scanProblem("cancelled")).toBeNull();
    expect(scanProblem("too-large")).toBe("tooLarge");
    expect(scanProblem("busy")).toBe("busy");
    expect(scanProblem("unsupported")).toBe("unsupported");
    expect(scanProblem("error")).toBe("failed");
  });
});
