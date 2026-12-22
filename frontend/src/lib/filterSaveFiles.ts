import type { FilterAction, SaveFilesKinds, SaveFilesOptions } from "@/types/filter";

/** The action type of "Save attachments to Files". */
export const SAVE_FILES = "save_files" as const;

const KINDS: readonly SaveFilesKinds[] = ["pdf", "pdf_images", "all"];

/** The options of a "Save attachments to Files" action (the defaults when it has none or they do not parse). */
export function saveFilesOptions(action: Pick<FilterAction, "action_value">): SaveFilesOptions {
  try {
    const raw = action.action_value ? (JSON.parse(action.action_value) as Partial<SaveFilesOptions>) : {};
    return {
      ...(typeof raw.folder_id === "number" ? { folder_id: raw.folder_id } : {}),
      ...(typeof raw.tag_id === "string" && raw.tag_id ? { tag_id: raw.tag_id } : {}),
      kinds: raw.kinds && KINDS.includes(raw.kinds) ? raw.kinds : "pdf",
    };
  } catch {
    return { kinds: "pdf" };
  }
}

/** A "Save attachments to Files" action with these options. */
export function saveFilesAction(options: SaveFilesOptions): FilterAction {
  return { action_type: SAVE_FILES, action_value: JSON.stringify(options) };
}
