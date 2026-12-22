import { describe, expect, it } from "vitest";
import type { Identity } from "@/types/identity";
import { outgoingServers } from "../accounts/model";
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
    expect(showOfQuery("show=sending")).toBe("sending");
    expect(showOfQuery("show=nonsense")).toBe("all");
    expect(showOfQuery("")).toBe("all");
  });

  it("offers Sending only when there are outgoing servers, after Mail", () => {
    expect(filterChoices(rows, "sending")).toMatchObject({ show: "all" });
    const withServer = [...rows, row("smtp-smtp.mailgun.org", "ok", ["sending"])];
    expect(filterChoices(withServer, "sending").choices).toEqual(["attention", "all", "mail", "sending", "calendar", "contacts", "chat"]);
    expect(filterRows(withServer, "sending").map((r) => r.key)).toEqual(["smtp-smtp.mailgun.org"]);
    expect(filterRows(withServer, "mail").map((r) => r.key)).not.toContain("smtp-smtp.mailgun.org");
  });
});

describe("outgoing servers", () => {
  let id = 0;
  const address = (email: string, host: string | null, username = email, port = 587): Identity => ({
    id: ++id,
    display_name: "",
    email,
    signature_html: "",
    is_default: false,
    created_at: "",
    updated_at: "",
    smtp: host == null ? null : { mode: "custom", account_id: null, host, port, security: "starttls", username, has_password: true },
  });

  it("makes one row per host, whatever each address's login", () => {
    const servers = outgoingServers([
      address("info@a.example", "smtp.mailgun.org", "postmaster@mg.a.example"),
      address("news@a.example", null),
      address("sales@b.example", "SMTP.Mailgun.org ", "postmaster@mg.b.example"),
      address("shop@c.example", "smtp.mailgun.org", "postmaster@mg.c.example"),
    ]);
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({ key: "smtp-smtp.mailgun.org", name: "Mailgun", host: "smtp.mailgun.org", port: null });
    expect(servers[0].identities.map((i) => i.email)).toEqual(["info@a.example", "sales@b.example", "shop@c.example"]);
    // The keys rows had when they were per login, for links made then.
    expect(servers[0].formerKeys).toEqual([
      "smtp-smtp.mailgun.org-postmaster@mg.a.example",
      "smtp-smtp.mailgun.org-postmaster@mg.b.example",
      "smtp-smtp.mailgun.org-postmaster@mg.c.example",
    ]);
  });

  it("keeps different hosts apart, and one host on two ports as two rows named with the port", () => {
    const servers = outgoingServers([
      address("info@a.example", "smtp.mailgun.org"),
      address("shop@a.example", "smtp.sendgrid.net", "apikey"),
      address("old@a.example", "mail.example.net", "old", 465),
      address("new@a.example", "mail.example.net", "new", 587),
    ]);
    expect(servers.map((s) => [s.key, s.name])).toEqual([
      ["smtp-smtp.mailgun.org", "Mailgun"],
      ["smtp-smtp.sendgrid.net", "SendGrid"],
      ["smtp-mail.example.net:465", "mail.example.net (465)"],
      ["smtp-mail.example.net:587", "mail.example.net (587)"],
    ]);
  });

  it("leaves out addresses that send through an account or this server", () => {
    const viaAccount: Identity = { ...address("a@a.example", "smtp.gmail.com"), smtp: { mode: "account", account_id: 1, host: "smtp.gmail.com", port: 465, security: "tls", username: "", has_password: false } };
    expect(outgoingServers([viaAccount, address("b@a.example", null)])).toEqual([]);
  });
});
