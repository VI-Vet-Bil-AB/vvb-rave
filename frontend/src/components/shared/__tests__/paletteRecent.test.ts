import { beforeEach, describe, expect, it } from "vitest";
import { loadRecent, MAX_RECENT, noteRecent } from "../paletteRecent";

describe("paletteRecent", () => {
  beforeEach(() => localStorage.removeItem("rav-palette-recent"));

  it("keeps the last used first, each once, at most five", () => {
    expect(loadRecent()).toEqual([]);
    for (const id of ["a", "b", "c", "a", "d", "e", "f"]) noteRecent(id);
    expect(loadRecent()).toEqual(["f", "e", "d", "a", "c"]);
    expect(loadRecent()).toHaveLength(MAX_RECENT);
  });

  it("ignores what it cannot read", () => {
    localStorage.setItem("rav-palette-recent", "{not json");
    expect(loadRecent()).toEqual([]);
    localStorage.setItem("rav-palette-recent", JSON.stringify(["a", 3, null, "b"]));
    expect(loadRecent()).toEqual(["a", "b"]);
  });
});
