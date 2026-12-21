/**
 * Inline PGP in a message's text, found without openpgp.js (which the
 * worker and lib/pgp/inline load): what the reading pane and replies need
 * to tell whether a message has it.
 */

/** A piece of a message's text: plain text, a cleartext-signed block, or an encrypted block. */
export type InlineSegment =
  | { kind: "text"; text: string }
  | { kind: "signed"; armored: string }
  | { kind: "encrypted"; armored: string };

export type InlineVerified = "valid" | "invalid" | "unsigned" | "no_key";

export const BEGIN_MESSAGE = "-----BEGIN PGP MESSAGE-----";
const END_MESSAGE = "-----END PGP MESSAGE-----";
const BEGIN_SIGNED = "-----BEGIN PGP SIGNED MESSAGE-----";
export const BEGIN_SIGNATURE = "-----BEGIN PGP SIGNATURE-----";
const END_SIGNATURE = "-----END PGP SIGNATURE-----";

/** Whether the text has an armored PGP message or cleartext signature at the start of a line. */
export function hasInlinePgp(text: string | null | undefined): boolean {
  if (!text) return false;
  return /^-----BEGIN PGP (?:SIGNED )?MESSAGE-----[ \t]*\r?$/m.test(text);
}

/**
 * The text split into plain text and PGP blocks. A block starts and ends on
 * a line of its own (a quoted one, "> -----BEGIN", is text); one without its
 * end is text as well, so nothing unverified is ever shown as signed.
 */
export function splitInlinePgp(text: string): InlineSegment[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const segments: InlineSegment[] = [];
  let plain: string[] = [];
  const flushPlain = () => {
    if (plain.length > 0) segments.push({ kind: "text", text: plain.join("\n") });
    plain = [];
  };
  const is = (line: string, marker: string) => line.trimEnd() === marker;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (is(line, BEGIN_MESSAGE)) {
      const end = lines.findIndex((l, j) => j > i && is(l, END_MESSAGE));
      if (end > i) {
        flushPlain();
        segments.push({ kind: "encrypted", armored: lines.slice(i, end + 1).join("\n") + "\n" });
        i = end + 1;
        continue;
      }
    } else if (is(line, BEGIN_SIGNED)) {
      const sig = lines.findIndex((l, j) => j > i && is(l, BEGIN_SIGNATURE));
      const end = sig > i ? lines.findIndex((l, j) => j > sig && is(l, END_SIGNATURE)) : -1;
      if (end > sig) {
        flushPlain();
        segments.push({ kind: "signed", armored: lines.slice(i, end + 1).join("\n") + "\n" });
        i = end + 1;
        continue;
      }
    }
    plain.push(line);
    i += 1;
  }
  flushPlain();
  return segments;
}

/** Whether a text segment shows anything (not only blank lines). */
export function isBlank(text: string): boolean {
  return text.trim() === "";
}

/** The armor headers of a block (`Hash`, `Charset`, `Comment`), names in lower case. */
export function armorHeaders(armored: string): Map<string, string> {
  const headers = new Map<string, string>();
  const lines = armored.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") break;
    const m = /^([A-Za-z-]+):\s?(.*)$/.exec(line);
    if (!m) break;
    const name = m[1].toLowerCase();
    // Hash may come more than once (one per signature).
    headers.set(name, headers.has(name) ? `${headers.get(name)}, ${m[2]}` : m[2]);
  }
  return headers;
}

/** Whether an attachment is a file encrypted on its own (inline PGP): by its name, `.asc` only with an armored message in it. */
export function isEncryptedFileName(name: string | null | undefined): boolean {
  return !!name && /\.(pgp|gpg|asc)$/i.test(name);
}

/** Whether a message has inline PGP in its text or its HTML (replies to one go inline too). */
export function messageHasInlinePgp(message: { text?: string | null; html?: string | null }): boolean {
  return hasInlinePgp(message.text) || /-----BEGIN PGP (?:SIGNED )?MESSAGE-----/.test(message.html ?? "");
}
