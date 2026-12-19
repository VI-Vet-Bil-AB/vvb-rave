import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AttachmentPreviewer } from "../AttachmentPreviewer";
import type { Attachment } from "@/types/message";

/* Videos a browser cannot play (a phone's HEVC, often 10-bit HDR): the server's H.264 of them. */

const clip: Attachment = { id: "0", filename: "IMG_0001.MOV", content_type: "video/quicktime", size: 20_000_000, content_id: null, inline: false };

function fail(video: HTMLVideoElement, code: number) {
  Object.defineProperty(video, "error", { value: { code }, configurable: true });
  act(() => {
    fireEvent.error(video);
  });
}

describe("videos in the previewer", () => {
  it("play the original first, then the server's conversion when it does not decode", () => {
    render(<AttachmentPreviewer attachments={[clip]} baseUrl="/api/f" accountId="a1" initialIndex={0} onClose={() => {}} videoTranscode />);
    const original = screen.getByTestId("attachment-video") as HTMLVideoElement;
    expect(original.getAttribute("src")).toBe("/api/f/0?account_id=a1");
    fail(original, 4);
    const converted = screen.getByTestId("attachment-video") as HTMLVideoElement;
    expect(converted.getAttribute("src")).toBe("/api/f/0/video.mp4?account_id=a1");
    expect(converted.dataset.converted).toBe("1");
    expect(screen.getByRole("status").textContent).toContain("Converting the video");
    act(() => {
      fireEvent.loadedData(converted);
    });
    expect(screen.queryByRole("status")).toBeNull();
    // The conversion failing too: the download, saying why.
    fail(converted, 4);
    expect(screen.queryByTestId("attachment-video")).toBeNull();
    expect(screen.getByText(/can't be played in this browser/)).toBeTruthy();
  });

  it("switch when the original loads without a picture, and keep its sound if the conversion fails", () => {
    render(<AttachmentPreviewer attachments={[clip]} baseUrl="/api/f" accountId={null} initialIndex={0} onClose={() => {}} videoTranscode />);
    const original = screen.getByTestId("attachment-video") as HTMLVideoElement;
    Object.defineProperty(original, "videoWidth", { value: 0 });
    act(() => {
      fireEvent.loadedMetadata(original);
    });
    const converted = screen.getByTestId("attachment-video") as HTMLVideoElement;
    expect(converted.getAttribute("src")).toBe("/api/f/0/video.mp4");
    fail(converted, 4);
    const back = screen.getByTestId("attachment-video") as HTMLVideoElement;
    expect(back.getAttribute("src")).toBe("/api/f/0");
    Object.defineProperty(back, "videoWidth", { value: 0 });
    act(() => {
      fireEvent.loadedMetadata(back);
    });
    expect((screen.getByTestId("attachment-video") as HTMLVideoElement).getAttribute("src")).toBe("/api/f/0");
  });

  it("are a download at once without the conversion, or for files only this browser has", () => {
    const { unmount } = render(<AttachmentPreviewer attachments={[clip]} baseUrl="/api/f" accountId={null} initialIndex={0} onClose={() => {}} />);
    fail(screen.getByTestId("attachment-video") as HTMLVideoElement, 4);
    expect(screen.getByText(/can't be played in this browser/)).toBeTruthy();
    unmount();
    render(<AttachmentPreviewer attachments={[clip]} baseUrl="/api/f" accountId={null} initialIndex={0} onClose={() => {}} urlOf={() => "blob:x"} videoTranscode />);
    fail(screen.getByTestId("attachment-video") as HTMLVideoElement, 4);
    expect(screen.queryByTestId("attachment-video")).toBeNull();
  });

  it("use the caller's address for the conversion", () => {
    render(<AttachmentPreviewer attachments={[clip]} baseUrl="" accountId={null} initialIndex={0} onClose={() => {}} urlOf={() => "/api/files/7/content"} videoUrlOf={() => "/api/files/7/video.mp4"} videoTranscode />);
    fail(screen.getByTestId("attachment-video") as HTMLVideoElement, 3);
    expect((screen.getByTestId("attachment-video") as HTMLVideoElement).getAttribute("src")).toBe("/api/files/7/video.mp4");
  });
});
