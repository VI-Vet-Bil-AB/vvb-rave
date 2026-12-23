import { describe, expect, it } from "vitest";
import { belongsTo, tagsForArea, usedAnywhere, usedIn } from "../tagScope";

const tag = (id: string, message_count: number, file_count: number, note_count: number) => ({ id, message_count, file_count, note_count });

const mail = tag("mail", 5, 0, 0);
const files = tag("files", 0, 2, 0);
const notes = tag("notes", 0, 0, 1);
const both = tag("both", 1, 1, 0);
const fresh = tag("fresh", 0, 0, 0);
const ALL = [mail, files, notes, both, fresh];

describe("tag areas", () => {
  it("says where a tag is used", () => {
    expect(usedIn(mail, "mail")).toBe(true);
    expect(usedIn(mail, "files")).toBe(false);
    expect(usedIn(files, "files")).toBe(true);
    expect(usedIn(notes, "notes")).toBe(true);
    expect(usedAnywhere(fresh)).toBe(false);
    expect(usedAnywhere(both)).toBe(true);
  });

  it("puts a tag used nowhere yet in every area", () => {
    for (const area of ["mail", "files", "notes"] as const) expect(belongsTo(fresh, area)).toBe(true);
    expect(belongsTo(files, "mail")).toBe(false);
  });

  it("lists an area's tags, the kept ones, and every tag once something is typed", () => {
    const ids = (list: { id: string }[]) => list.map((t) => t.id);
    expect(ids(tagsForArea(ALL, "mail"))).toEqual(["mail", "both", "fresh"]);
    expect(ids(tagsForArea(ALL, "files"))).toEqual(["files", "both", "fresh"]);
    expect(ids(tagsForArea(ALL, "notes"))).toEqual(["notes", "fresh"]);
    expect(ids(tagsForArea(ALL, "notes", new Set(["mail"])))).toEqual(["mail", "notes", "fresh"]);
    expect(ids(tagsForArea(ALL, "notes", undefined, "x"))).toEqual(ids(ALL));
    expect(ids(tagsForArea(ALL, "notes", undefined, "   "))).toEqual(["notes", "fresh"]);
    expect(tagsForArea(ALL, undefined)).toBe(ALL);
  });

  it("takes a tag without counts (an older server) as used nowhere", () => {
    const old = { id: "old" } as unknown as ReturnType<typeof tag>;
    expect(belongsTo(old, "files")).toBe(true);
  });
});
