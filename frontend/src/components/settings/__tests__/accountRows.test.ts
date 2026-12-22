import { describe, expect, it } from "vitest";
import { accountsQuery, filterChoices, filterRows, showOfQuery, sortRows, type AccountRow } from "../accounts/rowOrder";

const row = (key: string, tone: AccountRow["tone"], kinds: AccountRow["kinds"]): AccountRow => ({ key, tone, kinds, node: null });

describe("account rows", () => {
  const rows = [
    row("mailbox", "ok", ["mail"]),
    row("gmail", "ok", ["mail", "calendar", "contacts"]),
    row("dav", "attention", ["calendar"]),
    row("whatsapp", "broken", ["chat"]),
    row("off", "off", ["mail"]),
  ];

  it("puts red rows first, then yellow, the rest as listed", () => {
    expect(sortRows(rows).map((r) => r.key)).toEqual(["whatsapp", "dav", "mailbox", "gmail", "off"]);
  });

  it("offers Needs attention first when any, All, then only the kinds present", () => {
    const f = filterChoices(rows, "all");
    expect(f.choices).toEqual(["attention", "all", "mail", "calendar", "contacts", "chat"]);
    expect(f.attention).toBe(2);
    expect(filterChoices(rows.filter((r) => r.tone === "ok"), "all").choices).toEqual(["all", "mail", "calendar", "contacts"]);
  });

  it("shows an account under every kind it brings", () => {
    expect(filterRows(rows, "calendar").map((r) => r.key)).toEqual(["gmail", "dav"]);
    expect(filterRows(rows, "contacts").map((r) => r.key)).toEqual(["gmail"]);
    expect(filterRows(rows, "attention").map((r) => r.key)).toEqual(["dav", "whatsapp"]);
    expect(filterRows(rows, "all")).toHaveLength(5);
  });

  it("falls back to All for a kind not present or nothing needing attention", () => {
    expect(filterChoices(rows, "photos").show).toBe("all");
    expect(filterChoices([row("mailbox", "ok", ["mail"])], "attention").show).toBe("all");
    expect(filterChoices(rows, "chat").show).toBe("chat");
  });

  it("keeps the filter in the page's query", () => {
    expect(accountsQuery("chat")).toBe("show=chat");
    expect(accountsQuery("all")).toBe("");
    expect(showOfQuery("show=calendar")).toBe("calendar");
    expect(showOfQuery("show=attention")).toBe("attention");
    expect(showOfQuery("show=nonsense")).toBe("all");
    expect(showOfQuery("")).toBe("all");
  });
});
