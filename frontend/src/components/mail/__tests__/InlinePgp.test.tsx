import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MessageDetail } from "@/types/message";
import { InlinePgpView, encryptedAttachments, inlinePgpSource } from "../ReadingPane/InlinePgp";

const SIGNED = "-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\nSigned words\n-----BEGIN PGP SIGNATURE-----\n\nabc\n-----END PGP SIGNATURE-----\n";
const ENCRYPTED = "-----BEGIN PGP MESSAGE-----\n\nhIwD\n-----END PGP MESSAGE-----\n";

const crypto = vi.hoisted(() => ({
  verified: "valid" as "valid" | "invalid" | "no_key",
  decrypt: vi.fn(),
  decryptFile: vi.fn(),
}));

vi.mock("@/lib/pgp/client", () => ({
  verifyCleartext: async () => ({ verified: crypto.verified, text: "Signed words" }),
  decryptInline: crypto.decrypt,
  decryptFile: crypto.decryptFile,
}));
vi.mock("@/lib/pgp/lookup", () => ({
  lookupPublicKey: async () => ({ key: "KEY", source: "keys.openpgp.org" }),
}));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  apiGet: async (path: string) => {
    if (path === "/pgp/keys") return { keys: [{ id: "k1", identity_id: null, fingerprint: "F", public_key: "P", created_at: 0 }] };
    if (path === "/pgp/keys/k1") return { id: "k1", private_key_enc: "PRIV" };
    return {};
  },
  apiBytes: async () => ({ bytes: new Uint8Array([1, 2]).buffer, etag: null }),
}));

function message(text: string, attachments: MessageDetail["attachments"] = []): MessageDetail {
  return {
    uid: 7,
    folder_id: "INBOX",
    folder_name: "INBOX",
    from_address: "anna@example.com",
    text,
    html: null,
    attachments,
    pgp_status: null,
  } as unknown as MessageDetail;
}

function show(m: MessageDetail) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return render(
    <InlinePgpView message={m} source={inlinePgpSource(m)} files={encryptedAttachments(m)} body={<div data-testid="plain-body" />} />,
    { wrapper: wrap },
  );
}

beforeEach(() => {
  // Decrypted files are shown from blob: URLs.
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:file-${n++}`);
  URL.revokeObjectURL = vi.fn();
  crypto.verified = "valid";
  crypto.decrypt.mockReset();
  crypto.decryptFile.mockReset();
});

describe("inline PGP in the reading pane", () => {
  it("frames a signed part and marks the text around it as not signed", async () => {
    show(message(`Intro added by someone\n\n${SIGNED}\nFooter from the list\n`));
    const block = await screen.findByTestId("inline-pgp-block");
    await waitFor(() => expect(block.getAttribute("data-status")).toBe("valid"));
    expect(screen.getByTestId("inline-pgp").getAttribute("data-layout")).toBe("parts");
    expect(within(block).getByText("Signed words")).toBeTruthy();
    expect(within(block).getByText(/Signed by anna@example.com/)).toBeTruthy();
    // Where the key came from, as for PGP/MIME (WKD, else a key server).
    expect(block.textContent).toContain("key from keys.openpgp.org");
    // The unsigned text is outside the verified block, each piece marked.
    expect(within(block).queryByText(/Intro added/)).toBeNull();
    const loose = screen.getAllByTestId("inline-pgp-unprotected");
    expect(loose).toHaveLength(2);
    expect(within(loose[0]).getByText(/Intro added by someone/)).toBeTruthy();
    expect(within(loose[0]).getByText(/Not signed or encrypted/)).toBeTruthy();
    expect(within(loose[1]).getByText(/Footer from the list/)).toBeTruthy();
  });

  it("shows a changed signed part as invalid", async () => {
    crypto.verified = "invalid";
    show(message(`Hi\n${SIGNED}`));
    const block = await screen.findByTestId("inline-pgp-block");
    await waitFor(() => expect(block.getAttribute("data-status")).toBe("invalid"));
    expect(within(block).getByText("Invalid signature")).toBeTruthy();
  });

  it("shows a wholly signed message with the status line as for PGP/MIME", async () => {
    show(message(`\n${SIGNED}\n`));
    const status = await screen.findByTestId("inline-pgp-status");
    await waitFor(() => expect(status.getAttribute("data-status")).toBe("valid"));
    expect(screen.getByTestId("inline-pgp").getAttribute("data-layout")).toBe("whole");
    expect(screen.queryByTestId("inline-pgp-unprotected")).toBeNull();
    expect(await screen.findByText("Signed words")).toBeTruthy();
  });

  it("decrypts an encrypted part with the passphrase, the rest marked", async () => {
    crypto.decrypt.mockResolvedValue({ text: "Secret words", verified: "unsigned" });
    show(message(`Please read:\n${ENCRYPTED}`));
    const box = await screen.findByTestId("inline-pgp-decrypt");
    fireEvent.change(within(box).getByLabelText("Key passphrase"), { target: { value: "pw" } });
    await waitFor(() => expect((within(box).getByRole("button", { name: /Decrypt/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(box).getByRole("button", { name: /Decrypt/ }));
    expect(await screen.findByText("Secret words")).toBeTruthy();
    expect(crypto.decrypt).toHaveBeenCalledWith(expect.objectContaining({ privateKeyArmored: "PRIV", passphrase: "pw", armored: ENCRYPTED }));
    const block = screen.getByTestId("inline-pgp-block");
    expect(within(block).getByText(/Decrypted part \(not signed\)/)).toBeTruthy();
    expect(within(screen.getByTestId("inline-pgp-unprotected")).getByText(/Please read/)).toBeTruthy();
  });

  it("offers to decrypt attachments encrypted on their own, not public keys", async () => {
    const m = message("See the file.", [
      { id: "1", filename: "Bericht.pdf.pgp", content_type: "application/octet-stream", size: 9, content_id: null, inline: false },
      { id: "2", filename: "publickey - anna@example.com.asc", content_type: "application/pgp-keys", size: 9, content_id: null, inline: false },
    ] as MessageDetail["attachments"]);
    expect(inlinePgpSource(m)).toBeNull();
    expect(encryptedAttachments(m).map((a) => a.filename)).toEqual(["Bericht.pdf.pgp"]);
    crypto.decryptFile.mockResolvedValue({ filename: "Bericht.pdf", contentType: "application/pdf", data: new Uint8Array([1]), verified: "unsigned" });
    show(m);
    expect(screen.getByTestId("plain-body")).toBeTruthy();
    const box = await screen.findByTestId("inline-pgp-decrypt");
    expect(within(box).getByText("An attachment is PGP encrypted")).toBeTruthy();
    fireEvent.change(within(box).getByLabelText("Key passphrase"), { target: { value: "pw" } });
    await waitFor(() => expect((within(box).getByRole("button", { name: /Decrypt/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(box).getByRole("button", { name: /Decrypt/ }));
    expect(await screen.findByText("Bericht.pdf")).toBeTruthy();
    expect(crypto.decryptFile).toHaveBeenCalledWith(expect.objectContaining({ filename: "Bericht.pdf.pgp" }));
  });

  it("finds armor in an HTML-only body", () => {
    const m = { ...message(""), text: null, html: `<pre>${SIGNED.replace(/\n/g, "<br>")}</pre>` } as unknown as MessageDetail;
    expect(inlinePgpSource(m)).toContain("-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n");
  });
});
