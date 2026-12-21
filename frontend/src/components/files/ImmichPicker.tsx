"use client";

import { Check, Images, Loader2, Search } from "lucide-react";
import { useState } from "react";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { immichAttachable, immichInsertable, immichThumbUrl, useImmichAccount } from "@/hooks/useImmich";
import { useThumbnail } from "@/hooks/useThumbnail";
import { MAX_ATTACHMENT_BYTES } from "@/lib/draftUpload";
import { formatFileSize } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ImmichAlbum, ImmichAsset } from "@/types/files";
import { ImmichBrowser, MonthHeading } from "./ImmichBrowser";
import { FileTypeIcon, fileDate } from "./parts";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2";

function Thumb({ asset }: { asset: ImmichAsset }) {
  const { target, url, onError } = useThumbnail(immichThumbUrl(asset));
  return (
    <span ref={target} className="flex size-full items-center justify-center bg-muted">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- served by the API, not a static asset
        <img src={url} alt="" decoding="async" draggable={false} onError={onError} className="size-full object-cover" />
      ) : (
        <FileTypeIcon type={asset.file_type} className="size-8" />
      )}
    </span>
  );
}

function AlbumTile({ album, onOpen }: { album: ImmichAlbum; onOpen: () => void }) {
  const t = useTranslations("files.immich");
  const { target, url, onError } = useThumbnail(album.cover ? immichThumbUrl({ id: album.cover, version: String(album.updated) }) : null);
  const name = album.name || t("untitled");
  return (
    <button type="button" onClick={onOpen} aria-label={name} title={name} className="flex w-full min-w-0 flex-col gap-1 rounded-md p-1 text-left hover:bg-accent">
      <span ref={target} className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-muted">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by the API, not a static asset
          <img src={url} alt="" decoding="async" draggable={false} onError={onError} className="size-full object-cover" />
        ) : (
          <Images className="size-8 text-muted-foreground" aria-hidden />
        )}
      </span>
      <span className="truncate text-xs font-medium">{name}</span>
      <span className="truncate text-xs text-muted-foreground">{t("photos", { count: album.count })}</span>
    </button>
  );
}

/**
 * Photos of the user's Immich server to pick (Attach from Files → Immich,
 * Insert pictures → Immich, chat + → From Immich): the timeline newest
 * first under its months, or an album, filtered by people and dates, with
 * a month to jump to, or what the search finds (smart search where the
 * server has it), all at once (ImmichBrowser). `picked` by id. With
 * `imagesOnly` (Insert image, chat) only pictures are listed and pickable,
 * whatever their size: their preview goes in, not the original.
 */
export function ImmichPicker({
  picked,
  onToggle,
  imagesOnly = false,
}: {
  picked: Map<string, ImmichAsset>;
  onToggle: (a: ImmichAsset) => void;
  imagesOnly?: boolean;
}) {
  const t = useTranslations("files.immich");
  const tf = useTranslations("files");
  const account = useImmichAccount();
  const [text, setText] = useState("");
  const q = useDebouncedValue(text.trim(), 400);
  const view = account.data?.account;
  if (!view) {
    return account.isLoading ? (
      <div className="flex justify-center p-6">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    ) : (
      <p className="p-6 text-center text-sm text-muted-foreground">{t("notConnected")}</p>
    );
  }
  const searchBox = (
    <div className="flex items-center gap-2 rounded-md border border-border px-2">
      <Search className="size-4 text-muted-foreground" aria-hidden />
      <input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("searchPlaceholder")}
        aria-label={t("searchLabel")}
        className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
      />
    </div>
  );
  const asset = (a: ImmichAsset) => {
    const ok = imagesOnly ? immichInsertable(a) : immichAttachable(a);
    const on = picked.has(a.id);
    const why = imagesOnly ? tf("notAPicture") : tf("tooLargeToAttach", { max: formatFileSize(MAX_ATTACHMENT_BYTES) });
    const title = ok ? `${a.filename} · ${fileDate(a.date)}` : `${a.filename} · ${why}`;
    return (
      <li key={a.id}>
        <button
          type="button"
          aria-pressed={on}
          aria-label={a.filename}
          title={title}
          disabled={!ok}
          onClick={() => onToggle(a)}
          className={cn("relative block aspect-square w-full overflow-hidden rounded-md border-2 border-transparent disabled:opacity-50", on && "border-primary")}
        >
          <Thumb asset={a} />
          {on && (
            <span className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Check className="size-3.5" aria-hidden />
            </span>
          )}
        </button>
      </li>
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="immich-picker">
      <ImmichBrowser
        view={view}
        q={q}
        imagesOnly={imagesOnly}
        variant="picker"
        limit={60}
        search={searchBox}
        renderGroups={(groups) => (
          <div className="space-y-3">
            {groups.map((g) => (
              <section key={g.month || "all"} className="space-y-1.5">
                <MonthHeading month={g.month} />
                <ul className={GRID}>{g.items.map(asset)}</ul>
              </section>
            ))}
          </div>
        )}
        renderAlbums={(albums, open) => (
          <ul className={GRID} aria-label={t("albums")}>
            {albums.map((al) => (
              <li key={al.id}>
                <AlbumTile album={al} onOpen={() => open(al)} />
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}
