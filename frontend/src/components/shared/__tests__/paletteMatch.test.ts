import { describe, expect, it } from "vitest";
import { isStrongMatch, rankPalette } from "../paletteMatch";

describe("paletteMatch", () => {
  it("a strong match: every word typed starts a word of the name or the keywords", () => {
    expect(isStrongMatch("acc", "Settings › Accounts", [])).toBe(true);
    expect(isStrongMatch("settings acc", "Settings › Accounts", [])).toBe(true);
    expect(isStrongMatch("new m", "New mail", ["compose"])).toBe(true);
    expect(isStrongMatch("comp", "New mail", ["compose"])).toBe(true);
    // Without accents and case.
    expect(isStrongMatch("mote", "Ny händelse", ["kalender, möte"])).toBe(true);
    expect(isStrongMatch("INST", "Inställningar › Konton", [])).toBe(true);
    // Letters scattered over the name are not.
    expect(isStrongMatch("chatgpt", "Settings › Chat", ["settings", "preferences"])).toBe(false);
    expect(isStrongMatch("ccount", "Settings › Accounts", [])).toBe(false);
    expect(isStrongMatch("  ", "New mail", [])).toBe(false);
  });

  it("ranks strong matches best first and keeps fuzzy-only ones apart", () => {
    const entries = [
      { id: "chat", label: "Settings › Chat", keywords: ["settings"] },
      { id: "goChat", label: "Go to Chat", keywords: ["messages"] },
      { id: "mail", label: "New mail", keywords: ["compose"] },
    ];
    const chat = rankPalette("chat", entries);
    expect(chat.strong.map((e) => e.id).sort()).toEqual(["chat", "goChat"]);
    expect(chat.weak).toEqual([]);

    const gpt = rankPalette("chatgpt", entries);
    expect(gpt.strong).toEqual([]);
    expect(gpt.weak.every((e) => e.id !== "mail")).toBe(true);
  });
});
