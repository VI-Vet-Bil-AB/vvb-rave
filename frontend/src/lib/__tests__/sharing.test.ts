import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import { atLeast, commonLevel, levelsFor, rawLevel, type ShareKind } from "../sharing";

const KINDS: ShareKind[] = ["calendar", "board", "files", "mailbox"];

describe("sharing vocabulary", () => {
  it("maps every stored value to a common level and back", () => {
    const stored: Record<ShareKind, string[]> = {
      calendar: ["freebusy", "read", "write"],
      board: ["viewer", "member", "manager", "owner"],
      files: ["read"],
      mailbox: ["read", "send"],
    };
    for (const kind of KINDS) {
      for (const raw of stored[kind]) {
        const level = commonLevel(kind, raw);
        expect(level, `${kind} ${raw}`).not.toBeNull();
        expect(rawLevel(kind, level!)).toBe(raw);
      }
      expect(levelsFor(kind).map((l) => rawLevel(kind, l))).toEqual(stored[kind]);
    }
  });

  it("offers only the levels a kind has", () => {
    expect(levelsFor("calendar")).toEqual(["busy", "view", "edit"]);
    expect(levelsFor("board")).toEqual(["view", "edit", "manage", "owner"]);
    expect(levelsFor("files")).toEqual(["view"]);
    // Sending is part of Edit; no Manage for mailboxes, calendars or Files (yet).
    expect(levelsFor("mailbox")).toEqual(["view", "edit"]);
    expect(rawLevel("calendar", "manage")).toBeNull();
    expect(rawLevel("files", "edit")).toBeNull();
    expect(commonLevel("mailbox", "manage")).toBeNull();
    expect(commonLevel("calendar", undefined)).toBeNull();
  });

  it("orders the levels", () => {
    expect(atLeast("manage", "edit")).toBe(true);
    expect(atLeast("view", "edit")).toBe(false);
    expect(atLeast("busy", "busy")).toBe(true);
  });

  it("has a label for every level and a description for every level of every kind", () => {
    for (const kind of KINDS) {
      for (const level of levelsFor(kind)) {
        expect(en.sharing.levels[level]).toBeTruthy();
        expect((en.sharing.hints[kind] as Record<string, string>)[level], `${kind} ${level}`).toBeTruthy();
      }
    }
  });
});
