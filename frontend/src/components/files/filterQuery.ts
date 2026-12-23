import type { MessageTag } from "@/types/generated/MessageTag";

/**
 * `op:value` for the Files search, the value in quotes when it has spaces
 * (`correspondent:"Example Energy"`). The search has no way to write a
 * quote inside quotes: a value with one is cut at its quotes and the
 * longest piece is searched (correspondents match on a part of the name).
 */
export function searchTerm(op: string, value: string): string {
  let v = value.trim();
  if (v.includes('"')) v = v.split('"').map((p) => p.trim()).reduce((a, b) => (b.length > a.length ? b : a), "");
  return /\s/.test(v) ? `${op}:"${v}"` : `${op}:${v}`;
}

/** `tag:"…"` for a tag: by its name, or by its id when the name has a quote in it. */
export function tagTerm(tag: Pick<MessageTag, "id" | "name">): string {
  if (tag.name.includes('"') && !/[\s"]/.test(tag.id)) return `tag:${tag.id}`;
  return searchTerm("tag", tag.name);
}
