import { describe, expect, it } from "vitest";
import { createMatcher } from "../engine";
import {
  bindingId,
  canStartSequence,
  chordFromEvent,
  exportShortcuts,
  findConflicts,
  importShortcuts,
  isReservedKey,
  planKeys,
  withKey,
  withShortcutChange,
  type KeyLike,
} from "../customize";
import { parseShortcutOverrides, presetBindings, resolveBindings } from "../presets";

const ev = (key: string, init: Partial<KeyLike> = {}): KeyLike => ({
  key,
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

describe("recording a key", () => {
  it("writes letters, Shift and the platform's command key as the sets do", () => {
    expect(chordFromEvent(ev("e", { code: "KeyE" }), false)).toBe("e");
    expect(chordFromEvent(ev("I", { code: "KeyI", shiftKey: true }), false)).toBe("Shift+I");
    // Caps Lock alone is no Shift.
    expect(chordFromEvent(ev("E", { code: "KeyE" }), false)).toBe("e");
    expect(chordFromEvent(ev("Enter", { ctrlKey: true }), false)).toBe("Mod+Enter");
    expect(chordFromEvent(ev("Enter", { metaKey: true }), true)).toBe("Mod+Enter");
    expect(chordFromEvent(ev("r", { code: "KeyR", ctrlKey: true }), true)).toBe("Ctrl+r");
    expect(chordFromEvent(ev("r", { code: "KeyR", metaKey: true }), false)).toBe("Meta+r");
    expect(chordFromEvent(ev("ArrowDown", { altKey: true, shiftKey: true }), false)).toBe("Alt+Shift+ArrowDown");
    expect(chordFromEvent(ev(" "), false)).toBe("Space");
    expect(chordFromEvent(ev("F2"), false)).toBe("F2");
  });

  it("takes the character of a symbol, without its Shift", () => {
    expect(chordFromEvent(ev("#", { code: "Digit3", shiftKey: true }), false)).toBe("#");
    expect(chordFromEvent(ev("?", { code: "Slash", shiftKey: true }), false)).toBe("?");
    expect(chordFromEvent(ev("3", { code: "Digit3" }), false)).toBe("3");
  });

  it("with Alt on a Mac (a symbol or an accent comes out) takes the key's letter or digit", () => {
    expect(chordFromEvent(ev("∂", { code: "KeyD", altKey: true }), true)).toBe("Alt+d");
    expect(chordFromEvent(ev("Dead", { code: "KeyE", altKey: true }), true)).toBe("Alt+e");
    expect(chordFromEvent(ev("¡", { code: "Digit1", altKey: true }), true)).toBe("Alt+1");
  });

  it("ignores modifiers on their own and dead keys", () => {
    for (const k of ["Shift", "Control", "Alt", "Meta", "CapsLock"]) expect(chordFromEvent(ev(k), false)).toBeNull();
    expect(chordFromEvent(ev("Dead", { code: "BracketLeft" }), false)).toBeNull();
  });

  it("a recorded key is matched by the engine", () => {
    const cases: [KeyLike, boolean][] = [
      [ev("I", { code: "KeyI", shiftKey: true }), false],
      [ev("k", { code: "KeyK", metaKey: true }), true],
      [ev("#", { code: "Digit3", shiftKey: true }), false],
      [ev("∂", { code: "KeyD", altKey: true }), true],
    ];
    for (const [e, mac] of cases) {
      const binding = chordFromEvent(e, mac)!;
      const matcher = createMatcher({ archive: [binding] });
      expect(matcher.match(new KeyboardEvent("keydown", e), false), binding).toEqual({ kind: "action", action: "archive" });
    }
  });

  it("only keys without Ctrl, ⌘ or Alt start a sequence", () => {
    expect(canStartSequence("g")).toBe(true);
    expect(canStartSequence("Shift+G")).toBe(true);
    expect(canStartSequence("Mod+g")).toBe(false);
    expect(canStartSequence("Alt+g")).toBe(false);
  });
});

describe("reserved keys", () => {
  it("keeps the browser's and the system's keys out", () => {
    for (const k of ["Mod+w", "Mod+t", "Mod+Shift+T", "Mod+n", "Tab", "Shift+Tab", "Mod+c", "Mod+v", "Alt+F4", "F5", "F12"]) {
      expect(isReservedKey(k, false), k).toBe(true);
    }
    expect(isReservedKey("Ctrl+w", false)).toBe(true);
    expect(isReservedKey("Mod+h", true)).toBe(true);
    expect(isReservedKey("Mod+h", false)).toBe(false);
    expect(isReservedKey("Mod+q", true)).toBe(true);
    expect(isReservedKey("Ctrl+q", true)).toBe(false);
    for (const k of ["e", "Mod+Enter", "Ctrl+r", "Ctrl+l", "Alt+w", "g i"]) expect(isReservedKey(k, false), k).toBe(false);
  });

  it("no set uses a reserved key", () => {
    for (const preset of ["gmail", "outlook", "thunderbird"] as const) {
      for (const list of Object.values(presetBindings(preset))) {
        for (const b of list ?? []) {
          expect(isReservedKey(b, false), `${preset} ${b}`).toBe(false);
          expect(isReservedKey(b, true), `${preset} ${b} (Mac)`).toBe(false);
        }
      }
    }
  });
});

describe("conflicts", () => {
  const gmail = resolveBindings("gmail");

  it("compares keys as they are pressed", () => {
    expect(bindingId("Mod+k", false)).toBe(bindingId("Ctrl+k", false));
    expect(bindingId("Mod+k", true)).not.toBe(bindingId("Ctrl+k", true));
    expect(bindingId("Shift+i", false)).toBe(bindingId("Shift+I", false));
    expect(bindingId("Shift+#", false)).toBe(bindingId("#", false));
  });

  it("finds the same key on another action", () => {
    expect(findConflicts(gmail, "archive", "r", false)).toEqual([{ action: "reply", binding: "r" }]);
    expect(findConflicts(gmail, "archive", "e", false)).toEqual([]);
    expect(findConflicts(gmail, "archive", "Ctrl+Enter", false)).toEqual([{ action: "send", binding: "Mod+Enter" }]);
    expect(findConflicts(gmail, "archive", "y", false)).toEqual([]);
  });

  it("finds a single key that starts sequences, and a sequence behind a single key", () => {
    const g = findConflicts(gmail, "archive", "g", false);
    expect(g.map((c) => c.action)).toEqual(["goInbox", "goStarred", "goSnoozed", "goSent", "goDrafts", "goArchive", "goAllMail", "goLabel", "goTasks", "goContacts"]);
    expect(findConflicts(gmail, "archive", "e x", false)).toEqual([]);
    // g Shift+A (Archive) is not g a (All mail).
    expect(findConflicts(gmail, "archive", "g a", false)).toEqual([{ action: "goAllMail", binding: "g a" }]);
    expect(findConflicts(gmail, "goInbox", "r i", false)).toEqual([{ action: "reply", binding: "r" }]);
    // Two sequences that share their first key are fine.
    expect(findConflicts(gmail, "archive", "g y", false)).toEqual([]);
  });
});

describe("planning a change", () => {
  it("a key from another action moves: that action loses it", () => {
    const plan = planKeys("gmail", undefined, "archive", ["r"], false);
    expect(plan.conflicts).toEqual([{ action: "reply", binding: "r" }]);
    expect(plan.change).toEqual({ preset: "gmail", actions: { archive: ["r"], reply: [] } });
  });

  it("keys back to the set's own are sent as null", () => {
    const overrides = { archive: ["y"] };
    expect(planKeys("gmail", overrides, "archive", ["e"], false)).toEqual({ change: { preset: "gmail", actions: { archive: null } }, conflicts: [] });
  });

  it("resetting gives keys back, taking them from where they went", () => {
    // e moved from Archive to Delete; Archive is reset.
    const overrides = { archive: [], delete: ["e"] };
    const plan = planKeys("gmail", overrides, "archive", presetBindings("gmail").archive!, false);
    expect(plan.conflicts).toEqual([{ action: "delete", binding: "e" }]);
    expect(plan.change.actions).toEqual({ archive: null, delete: [] });
  });

  it("a key the action has already is no conflict", () => {
    expect(planKeys("gmail", undefined, "next", ["ArrowDown"], false).conflicts).toEqual([]);
  });

  it("replaces a key in place or adds one", () => {
    expect(withKey(["j", "ArrowDown"], "n", "j", false)).toEqual(["n", "ArrowDown"]);
    expect(withKey(["j", "ArrowDown"], "n", null, false)).toEqual(["j", "ArrowDown", "n"]);
    expect(withKey(["j", "ArrowDown"], "ArrowDown", "j", false)).toEqual(["ArrowDown"]);
    expect(withKey(undefined, "n", null, false)).toEqual(["n"]);
  });
});

describe("own keys per set", () => {
  it("apply a change as the server does", () => {
    let all = withShortcutChange({}, { preset: "gmail", actions: { archive: ["y"] } });
    all = withShortcutChange(all, { preset: "outlook", actions: { archive: ["Ctrl+e"] } });
    all = withShortcutChange(all, { preset: "gmail", actions: { spam: [], delete: ["#", "#"] } });
    expect(all).toEqual({ gmail: { archive: ["y"], spam: [], delete: ["#"] }, outlook: { archive: ["Ctrl+e"] } });
    all = withShortcutChange(all, { preset: "gmail", actions: { archive: null } });
    expect(all.gmail).toEqual({ spam: [], delete: ["#"] });
    all = withShortcutChange(all, { preset: "gmail", reset: true });
    expect(all).toEqual({ outlook: { archive: ["Ctrl+e"] } });
  });

  it("read from the server keep only known sets and actions", () => {
    expect(
      parseShortcutOverrides({
        gmail: { archive: ["y"], teleport: ["t"], spam: [], star: "s" },
        off: { archive: ["y"] },
        vim: { archive: ["y"] },
        outlook: "nonsense",
      }),
    ).toEqual({ gmail: { archive: ["y"], spam: [] } });
    expect(parseShortcutOverrides(null)).toEqual({});
  });
});

describe("export and import", () => {
  it("an export holds every action's keys in use, your own included", () => {
    const file = exportShortcuts("gmail", { archive: ["y"] });
    expect(file.kind).toBe("rave-keyboard-shortcuts");
    expect(file.set).toBe("gmail");
    expect(file.keys.archive).toEqual(["y"]);
    expect(file.keys.reply).toEqual(presetBindings("gmail").reply);
  });

  it("importing an export gives back the same keys", () => {
    const text = JSON.stringify(exportShortcuts("gmail", { archive: ["y"], star: [] }));
    const change = importShortcuts(text, false);
    expect(change).not.toBeNull();
    expect(change!.preset).toBe("gmail");
    expect(change!.reset).toBe(true);
    expect(change!.actions?.archive).toEqual(["y"]);
    expect(change!.actions?.star).toEqual([]);
    // Keys the set has anyway are not stored as changes.
    expect(change!.actions?.reply).toBeNull();
    const after = withShortcutChange({ gmail: { delete: ["d"] } }, change!);
    expect(after.gmail).toEqual({ archive: ["y"], star: [] });
  });

  it("an import leaves out keys the browser keeps", () => {
    const text = JSON.stringify({ kind: "rave-keyboard-shortcuts", version: 1, set: "outlook", keys: { archive: ["Mod+w", "Shift+E"] } });
    expect(importShortcuts(text, false)!.actions?.archive).toEqual(["Shift+E"]);
  });

  it("a file that gives one key to two actions is imported as the editor would give them: no key does two things", () => {
    const file = exportShortcuts("gmail", undefined);
    // # is delete's too; a single g would hide every g sequence.
    file.keys.archive = ["#"];
    file.keys.markRead = ["g"];
    const change = importShortcuts(JSON.stringify(file), false)!;
    const bindings = resolveBindings("gmail", withShortcutChange({}, change).gmail);
    expect(bindings.archive).toEqual(["#"]);
    expect(bindings.delete).not.toContain("#");
    expect(bindings.markRead).toEqual(["g"]);
    expect(bindings.goInbox ?? []).not.toContain("g i");
    expect(findConflicts(bindings, "archive", "#", false)).toEqual([]);
    expect(findConflicts(bindings, "markRead", "g", false)).toEqual([]);
  });

  it("other files are refused", () => {
    expect(importShortcuts("not json", false)).toBeNull();
    expect(importShortcuts("{}", false)).toBeNull();
    expect(importShortcuts(JSON.stringify({ kind: "rave-keyboard-shortcuts", version: 1, set: "off", keys: {} }), false)).toBeNull();
  });
});
