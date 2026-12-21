"use client";

import { useState } from "react";
import { Download, Eye, FolderInput, Images, Loader2, Mail, MoreHorizontal, Paperclip } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { toast } from "sonner";
import { Sheet } from "@/components/ui/Sheet";
import { AttachmentPreviewer } from "@/components/mail/ReadingPane/AttachmentPreviewer";
import {
  immichAttachable,
  immichFileForAttaching,
  immichOriginalPath,
  immichThumbUrl,
  useImmichAccount,
} from "@/hooks/useImmich";
import { attachSharedFiles } from "@/hooks/useShareLaunch";
import { downloadViaLink } from "@/lib/api";
import { errorMessage } from "@/lib/apiErrors";
import { isEditableImage } from "@/lib/imageEdit";
import { useTranslations } from "@/lib/i18n";
import { useComposeStore } from "@/stores/useComposeStore";
import type { Attachment } from "@/types/message";
import type { ImmichAccountView, ImmichAlbum, ImmichAsset } from "@/types/files";
import { ImmichBrowser, MonthHeading } from "./ImmichBrowser";
import { fileDate, fileSize } from "./parts";
import { PlaceGrid, type PlaceTile } from "./PlaceGrid";
import { SaveToFilesDialog, type ImmichRef } from "./SaveToFilesDialog";

const BASE = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/api";

/**
 * Where the preview shows an asset: the original of a picture the browser
 * draws (and quick edits work on), else Immich's JPEG preview (HEIC, RAW, a
 * key without downloads); a video's original.
 */
function previewUrl(a: ImmichAsset, canDownload: boolean): string {
  if (canDownload && (a.media === "video" || isEditableImage(a.content_type, a.filename))) return `${BASE}${immichOriginalPath(a)}`;
  return immichThumbUrl(a, "preview");
}

function asAttachment(a: ImmichAsset, canDownload: boolean): Attachment {
  const drawn = a.media === "image" && !(canDownload && isEditableImage(a.content_type, a.filename));
  return { id: a.id, filename: a.filename, content_type: drawn ? "image/jpeg" : a.content_type, size: a.size, content_id: null, inline: false };
}

/** Put an asset's original on a mail: the one being written, else a new one. */
export async function attachToMail(a: ImmichAsset, newMail: boolean): Promise<void> {
  const file = await immichFileForAttaching(a);
  const compose = useComposeStore.getState();
  if (newMail || !compose.isOpen) compose.openCompose();
  await attachSharedFiles([file]);
}

interface Handlers {
  preview: (index: number) => void;
  save: (a: ImmichAsset) => void;
  mail: (a: ImmichAsset, newMail: boolean) => void;
}

function AssetActions({ a, index, handlers, isMobile, canDownload }: { a: ImmichAsset; index: number; handlers: Handlers; isMobile: boolean; canDownload: boolean }) {
  const t = useTranslations("files");
  const ti = useTranslations("files.immich");
  const tc = useTranslations("common");
  const draftOpen = useComposeStore((s) => s.isOpen);
  const [open, setOpen] = useState(false);
  const label = t("actionsFor", { name: a.filename });
  const actions = [
    { key: "preview", label: t("preview"), icon: <Eye className="size-4" />, run: () => handlers.preview(index) },
    ...(canDownload
      ? [
          { key: "download", label: tc("download"), icon: <Download className="size-4" />, run: () => downloadViaLink(immichOriginalPath(a, true), a.filename) },
          { key: "save", label: t("saveToFiles"), icon: <FolderInput className="size-4" />, run: () => handlers.save(a) },
          ...(immichAttachable(a)
            ? [
                { key: "mail", label: ti("sendByMail"), icon: <Mail className="size-4" />, run: () => handlers.mail(a, true) },
                ...(draftOpen ? [{ key: "draft", label: ti("attachToDraft"), icon: <Paperclip className="size-4" />, run: () => handlers.mail(a, false) }] : []),
              ]
            : []),
        ]
      : []),
  ];
  const trigger = (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={isMobile ? () => setOpen(true) : undefined}
      className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <MoreHorizontal className="size-4" />
    </button>
  );
  if (isMobile) {
    return (
      <>
        {trigger}
        <Sheet open={open} onClose={() => setOpen(false)} title={label}>
          <ul className="py-1">
            {actions.map((x) => (
              <li key={x.key}>
                <button
                  type="button"
                  className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm hover:bg-accent"
                  onClick={() => {
                    setOpen(false);
                    x.run();
                  }}
                >
                  {x.icon}
                  {x.label}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      </>
    );
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-md border border-border bg-popover p-1 shadow-md">
          {actions.map((x) => (
            <DropdownMenu.Item
              key={x.key}
              onSelect={x.run}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent"
            >
              {x.icon}
              {x.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function AlbumGrid({ albums, onOpen, isMobile }: { albums: ImmichAlbum[]; onOpen: (a: ImmichAlbum) => void; isMobile: boolean }) {
  const t = useTranslations("files.immich");
  const tiles: PlaceTile[] = albums.map((al) => ({
    key: al.id,
    name: al.name || t("untitled"),
    meta: [t("photos", { count: al.count }), al.end ? fileDate(al.end) : null].filter(Boolean).join(" · "),
    thumb: al.cover ? immichThumbUrl({ id: al.cover, version: String(al.updated) }) : null,
    type: "folder",
    open: () => onOpen(al),
    actions: null,
  }));
  return <PlaceGrid label={t("albums")} isMobile={isMobile} groups={[{ key: "albums", tiles }]} />;
}

/**
 * The Immich place: the user's Immich server's timeline (under its months,
 * with a month to jump to) and albums as tiles, filtered by people and
 * dates and searched with the Files search box (Immich's smart search where
 * the server has it), all at once (ImmichBrowser), each photo previewed,
 * downloaded, saved to Files, put on a mail, or quick-edited into a copy in
 * Files. Nothing is changed in Immich.
 */
export function ImmichView({ isMobile, query }: { isMobile: boolean; query: string }) {
  const t = useTranslations("files.immich");
  const tf = useTranslations("files");
  const account = useImmichAccount();
  // A saved connection that cannot be used (the address no longer allowed,
  // the key unreadable here) sends the user to Settings instead.
  const problem = account.data?.problem;
  const unusable = !!problem && problem !== "unreachable";
  const view: ImmichAccountView | null = unusable ? null : (account.data?.account ?? null);
  const canDownload = !!view?.can_download;
  // The preview: the photos listed when it opened (to step through) and which.
  const [preview, setPreview] = useState<{ items: ImmichAsset[]; index: number } | null>(null);
  const [saving, setSaving] = useState<ImmichRef | null>(null);

  const handlersFor = (items: ImmichAsset[]): Handlers => ({
    preview: (index) => setPreview({ items, index }),
    save: (a) => setSaving({ assetId: a.id, filename: a.filename }),
    mail: (a, newMail) => {
      const id = toast.loading(t("fetching", { name: a.filename }));
      attachToMail(a, newMail).then(
        () => toast.dismiss(id),
        (e) => toast.error(errorMessage(e), { id }),
      );
    },
  });
  const handlers = handlersFor([]);

  if (account.isLoading) {
    return (
      <div className="flex justify-center p-6">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (unusable)
    return (
      <p className="p-6 text-center text-sm text-muted-foreground" role="alert">
        {t("problem")}
      </p>
    );
  if (!view) return <p className="p-6 text-center text-sm text-muted-foreground">{t("notConnected")}</p>;

  const tile = (a: ImmichAsset, index: number, handlers: Handlers): PlaceTile => ({
    key: a.id,
    name: a.filename,
    meta: [a.size > 0 ? fileSize(a.size) : null, fileDate(a.date)].filter(Boolean).join(" · "),
    thumb: immichThumbUrl(a),
    type: a.media === "video" ? "other" : a.file_type,
    open: () => handlers.preview(index),
    actions: <AssetActions a={a} index={index} handlers={handlers} isMobile={isMobile} canDownload={canDownload} />,
    dragOut: canDownload ? { mime: a.content_type, name: a.filename, path: immichOriginalPath(a, true) } : undefined,
  });
  const items = preview?.items ?? [];
  const shown = preview ? items[preview.index] : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="immich-view">
      <ImmichBrowser
        view={view}
        q={query}
        variant="place"
        status={!canDownload && <span className="text-xs text-muted-foreground">{t("browseOnly")}</span>}
        renderAlbums={(albums, open) => <AlbumGrid albums={albums} onOpen={open} isMobile={isMobile} />}
        renderGroups={(groups, all, label) => {
          const h = handlersFor(all);
          let index = 0;
          return (
            <PlaceGrid
              label={label}
              isMobile={isMobile}
              groups={groups.map((g) => ({
                key: g.month || "all",
                header: g.month ? <MonthHeading month={g.month} /> : undefined,
                tiles: g.items.map((a) => tile(a, index++, h)),
              }))}
            />
          );
        }}
      />
      {preview && shown && (
        <AttachmentPreviewer
          attachments={items.map((a) => asAttachment(a, canDownload))}
          baseUrl={BASE}
          accountId={null}
          urlOf={(att) => {
            const a = items.find((x) => x.id === att.id) ?? shown;
            return previewUrl(a, canDownload);
          }}
          initialIndex={preview.index}
          onClose={() => setPreview(null)}
          imageEdit={(att) => {
            const a = items.find((x) => x.id === att.id);
            if (!a || !canDownload || !isEditableImage(a.content_type, a.filename)) return null;
            // The edited picture is a copy in Files; Immich's original stays as it is.
            return { kind: "copy", save: (imageOps) => new Promise<boolean>((done) => setSaving({ assetId: a.id, filename: a.filename, imageOps, done })) };
          }}
          actions={(att) => {
            const a = items.find((x) => x.id === att.id);
            if (!a || !canDownload) return null;
            return (
              <>
                <button
                  type="button"
                  onClick={() => handlers.save(a)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  title={tf("saveToFiles")}
                  aria-label={tf("saveToFiles")}
                >
                  <FolderInput className="size-4" />
                </button>
                {immichAttachable(a) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      handlers.mail(a, !useComposeStore.getState().isOpen);
                    }}
                    className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                    title={t("sendByMail")}
                    aria-label={t("sendByMail")}
                  >
                    <Mail className="size-4" />
                  </button>
                )}
              </>
            );
          }}
        />
      )}
      {saving && <SaveToFilesDialog immich={saving} onClose={() => setSaving(null)} />}
    </div>
  );
}

/** The sidebar's icon for the place. */
export const ImmichIcon = Images;
