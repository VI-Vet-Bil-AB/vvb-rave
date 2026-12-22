/**
 * Phone numbers as people read them, the same in every language: a number
 * in international form ("+46701234567") gets its country
 * code apart and the rest in small groups ("+46 70 123 45 67"); anything
 * else (a name, an address, a number the bridge already spaced out) is
 * left as it is. Only for showing: never for comparing or sending.
 */

/** Calling codes of one or two digits (ITU E.164); every other code has three. */
const SHORT_CODES = new Set([
  "1", "7",
  "20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49",
  "51", "52", "53", "54", "55", "56", "57", "58", "60", "61", "62", "63", "64", "65", "66",
  "81", "82", "84", "86", "90", "91", "92", "93", "94", "95", "98",
]);

/** The part after the country code in groups: ten digits as 3-3-4, else two first, then threes and twos as read aloud. */
function groupNational(digits: string): string[] {
  if (digits.length === 10) return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)];
  if (digits.length <= 4) return [digits];
  const head = digits.slice(0, 2);
  let rest = digits.slice(2);
  const groups = [head];
  // An odd rest starts with three, then pairs: 1234567 → 123 45 67.
  if (rest.length % 2 === 1 && rest.length > 3) {
    groups.push(rest.slice(0, 3));
    rest = rest.slice(3);
  }
  for (let i = 0; i < rest.length; i += 2) groups.push(rest.slice(i, i + 2));
  return groups;
}

export function formatPhoneForDisplay(text: string): string {
  const raw = text.trim();
  // Only "+" and the digits, as bridges write a login's number; a spaced one is kept as written.
  const m = /^\+(\d{8,15})$/.exec(raw);
  if (!m) return text;
  const all = m[1];
  const code = SHORT_CODES.has(all.slice(0, 1)) ? all.slice(0, 1) : SHORT_CODES.has(all.slice(0, 2)) ? all.slice(0, 2) : all.slice(0, 3);
  return `+${code} ${groupNational(all.slice(code.length)).join(" ")}`;
}
