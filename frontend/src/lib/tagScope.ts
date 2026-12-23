import type { Tag } from "@/types/tag";

/**
 * The parts of Rave that share the one tag list. Each lists the tags used
 * there (on a message, a file or a note), and tags used nowhere yet, so a
 * tag made for receipts in Files doesn't crowd the mail sidebar.
 */
export type TagArea = "mail" | "files" | "notes";

type Counts = Pick<Tag, "message_count" | "file_count" | "note_count">;

/** Whether the tag is on at least one item of `area`. */
export function usedIn(tag: Counts, area: TagArea): boolean {
  switch (area) {
    case "mail":
      return tag.message_count > 0;
    case "files":
      return tag.file_count > 0;
    case "notes":
      return tag.note_count > 0;
  }
}

/** Whether the tag is on anything at all (a new tag is not). */
export function usedAnywhere(tag: Counts): boolean {
  return tag.message_count > 0 || tag.file_count > 0 || tag.note_count > 0;
}

/**
 * Whether `area` lists the tag when nothing is typed: used there, or used
 * nowhere yet. Typing in a tag menu finds every tag (see `tagsForArea`).
 */
export function belongsTo(tag: Counts, area: TagArea): boolean {
  return usedIn(tag, area) || !usedAnywhere(tag);
}

/**
 * The tags a menu of `area` lists with nothing typed: those that belong
 * there, and those in `keep` (on the item, so they can be taken off). With
 * text typed every tag is a candidate, whichever part uses it.
 */
export function tagsForArea<T extends Counts & { id: string }>(
  tags: T[],
  area: TagArea | undefined,
  keep?: ReadonlySet<string>,
  query = "",
): T[] {
  if (!area || query.trim()) return tags;
  return tags.filter((tag) => belongsTo(tag, area) || (keep?.has(tag.id) ?? false));
}
