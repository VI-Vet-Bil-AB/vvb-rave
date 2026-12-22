import { describe, expect, it } from "vitest";
import { formatPhoneForDisplay } from "../phoneDisplay";

describe("formatPhoneForDisplay", () => {
  it("spaces out numbers in international form, the same in every language", () => {
    expect(formatPhoneForDisplay("+46701234567")).toBe("+46 70 123 45 67");
    expect(formatPhoneForDisplay("+4915112345678")).toBe("+49 15 112 34 56 78");
    expect(formatPhoneForDisplay("+15550100123")).toBe("+1 555 010 0123");
    expect(formatPhoneForDisplay("+447700900123")).toBe("+44 770 090 0123");
    // Three-digit country codes.
    expect(formatPhoneForDisplay("+358401234567")).toBe("+358 40 123 45 67");
  });

  it("leaves what is not a bare number as it is", () => {
    expect(formatPhoneForDisplay("+46 70-123 45 67")).toBe("+46 70-123 45 67");
    expect(formatPhoneForDisplay("+1 555 0100")).toBe("+1 555 0100");
    expect(formatPhoneForDisplay("Alice")).toBe("Alice");
    expect(formatPhoneForDisplay("alice@example.com")).toBe("alice@example.com");
    expect(formatPhoneForDisplay("1234")).toBe("1234");
    // Without + it may be a national number: not guessed at.
    expect(formatPhoneForDisplay("46701234567")).toBe("46701234567");
    expect(formatPhoneForDisplay("")).toBe("");
  });
});
