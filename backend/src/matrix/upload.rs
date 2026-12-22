//! Sending large files to chat without holding them in memory.
//!
//! The web app's file is streamed to a temporary file in
//! `DATA_DIR/<user>/matrix/uploads/` ([`stage`]), never over
//! `CHAT_MAX_UPLOAD_MB` ([`max_upload_bytes`]). From there it goes to the
//! homeserver's media endpoint as a stream: as it is ([`upload_plain`]), or
//! for an encrypted room encrypted on the way (AES-256-CTR and SHA-256 of
//! the ciphertext, the SDK's [`AttachmentEncryptor`], read a chunk at a time
//! in a blocking thread, [`upload_encrypted`]). The SDK's own upload takes
//! the whole file as bytes (twice, for an encrypted one), so it is used only
//! for the small thumbnail. The message itself is built here as the SDK
//! builds it ([`message_type`]).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::body::Bytes;
use futures::{Stream, StreamExt};
use matrix_sdk::Client;
use matrix_sdk::attachment::AttachmentInfo;
use matrix_sdk_crypto::AttachmentEncryptor;
use matrix_sdk::ruma::events::room::message::{
    AudioInfo, AudioMessageEventContent, FileInfo, FileMessageEventContent, ImageMessageEventContent, MessageType,
    TextMessageEventContent, UnstableAmplitude, UnstableAudioDetailsContentBlock, UnstableVoiceContentBlock, VideoInfo,
    VideoMessageEventContent,
};
use matrix_sdk::ruma::events::room::{EncryptedFile, ImageInfo, MediaSource, ThumbnailInfo};
use matrix_sdk::ruma::OwnedMxcUri;
use tokio::io::AsyncWriteExt;

/// The largest chat file unless `CHAT_MAX_UPLOAD_MB` says otherwise.
pub const DEFAULT_MAX_UPLOAD_MB: u64 = 50;
/// From this size on the web app asks whether to keep a copy on the server
/// (bridged chats on this server's homeserver, see [`super::unkept`]).
pub const ASK_KEEP_BYTES: u64 = 100 * 1024 * 1024;
/// A file whose body sends nothing this long is given up.
const IDLE: Duration = Duration::from_secs(120);
/// Temporary files older than this are left over from a stop: removed.
const STALE: Duration = Duration::from_secs(24 * 3600);
/// The chunks read from disk and encrypted.
const CHUNK: usize = 256 * 1024;
/// The directory below the user's `matrix/`.
pub const DIR: &str = "uploads";

/// `CHAT_MAX_UPLOAD_MB` in MB (at least 1).
pub fn max_upload_mb() -> u64 {
    parse_mb(std::env::var("CHAT_MAX_UPLOAD_MB").ok().as_deref())
}

fn parse_mb(v: Option<&str>) -> u64 {
    v.and_then(|v| v.trim().parse::<u64>().ok()).filter(|n| *n > 0).unwrap_or(DEFAULT_MAX_UPLOAD_MB).min(1024 * 1024)
}

/// The largest chat file Rave takes, in bytes.
pub fn max_upload_bytes() -> u64 {
    max_upload_mb() * 1024 * 1024
}

/// Why a file could not be taken or sent.
#[derive(Debug)]
pub enum UploadError {
    /// Over this server's limit (or the homeserver's), `max` bytes.
    TooLarge { max: u64 },
    /// The request body broke off or stalled.
    Body(String),
    /// The temporary file could not be written or read.
    Io(String),
    /// The homeserver did not take it.
    Failed(String),
}

impl std::fmt::Display for UploadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            UploadError::TooLarge { max } => write!(f, "larger than {max} bytes"),
            UploadError::Body(e) => write!(f, "upload broke off: {e}"),
            UploadError::Io(e) => write!(f, "temporary file: {e}"),
            UploadError::Failed(e) => write!(f, "homeserver: {e}"),
        }
    }
}

/// A file staged on disk, removed when dropped.
#[derive(Debug)]
pub struct Staged {
    pub path: PathBuf,
    pub size: u64,
}

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Remove what a stop left in `dir` (files older than [`STALE`]).
async fn sweep(dir: &Path) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else { return };
    while let Ok(Some(e)) = rd.next_entry().await {
        let old = e.metadata().await.ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|age| age > STALE);
        if old {
            let _ = tokio::fs::remove_file(e.path()).await;
        }
    }
}

/// Stream `body` into a new file in `dir`, at most `max` bytes; only one
/// chunk is in memory at a time.
pub async fn stage<S, E>(dir: &Path, mut body: S, max: u64) -> Result<Staged, UploadError>
where
    S: Stream<Item = Result<Bytes, E>> + Unpin,
    E: std::fmt::Display,
{
    tokio::fs::create_dir_all(dir).await.map_err(|e| UploadError::Io(e.to_string()))?;
    sweep(dir).await;
    let path = dir.join(uuid::Uuid::new_v4().simple().to_string());
    let mut file = tokio::fs::OpenOptions::new().write(true).create_new(true).open(&path).await.map_err(|e| UploadError::Io(e.to_string()))?;
    // From here on the file goes when `staged` is dropped (an error too).
    let mut staged = Staged { path, size: 0 };
    loop {
        let chunk = match tokio::time::timeout(IDLE, body.next()).await {
            Ok(Some(chunk)) => chunk.map_err(|e| UploadError::Body(e.to_string()))?,
            Ok(None) => break,
            Err(_) => return Err(UploadError::Body("no data for too long".into())),
        };
        let size = staged.size + chunk.len() as u64;
        if size > max {
            return Err(UploadError::TooLarge { max });
        }
        file.write_all(&chunk).await.map_err(|e| UploadError::Io(e.to_string()))?;
        staged.size = size;
    }
    file.flush().await.map_err(|e| UploadError::Io(e.to_string()))?;
    Ok(staged)
}

/// Time for an upload of `size` bytes to the homeserver: 10 minutes, and a
/// second more per MB.
fn upload_timeout(size: u64) -> Duration {
    Duration::from_secs(600 + size / (1024 * 1024))
}

/// POST a body of `len` bytes to the homeserver's media endpoint; its
/// `mxc://` URI.
async fn post_media(client: &Client, body: matrix_sdk::reqwest::Body, len: u64, content_type: &str) -> Result<OwnedMxcUri, UploadError> {
    let token = client.access_token().ok_or_else(|| UploadError::Failed("not signed in".into()))?;
    let mut url = client.homeserver();
    url.path_segments_mut().map_err(|_| UploadError::Failed("bad homeserver URL".into()))?.pop_if_empty().extend(["_matrix", "media", "v3", "upload"]);
    let resp = client
        .http_client()
        .raw()
        .post(url)
        .bearer_auth(token)
        .header("Content-Type", content_type)
        .header("Content-Length", len.to_string())
        .timeout(upload_timeout(len))
        .body(body)
        .send()
        .await
        .map_err(|e| UploadError::Failed(e.without_url().to_string()))?;
    let status = resp.status();
    if status.as_u16() == 413 {
        let max = client.load_or_fetch_max_upload_size().await.map(u64::from).unwrap_or(len.saturating_sub(1));
        return Err(UploadError::TooLarge { max });
    }
    if !status.is_success() {
        return Err(UploadError::Failed(format!("status {status}")));
    }
    let body = resp.bytes().await.map_err(|e| UploadError::Failed(e.without_url().to_string()))?;
    let v: serde_json::Value = serde_json::from_slice(&body).map_err(|e| UploadError::Failed(e.to_string()))?;
    let uri = OwnedMxcUri::from(v["content_uri"].as_str().unwrap_or_default());
    if !uri.is_valid() {
        return Err(UploadError::Failed("no content_uri".into()));
    }
    Ok(uri)
}

/// Upload a staged file as it is.
pub async fn upload_plain(client: &Client, staged: &Staged, content_type: &str) -> Result<OwnedMxcUri, UploadError> {
    let file = tokio::fs::File::open(&staged.path).await.map_err(|e| UploadError::Io(e.to_string()))?;
    post_media(client, matrix_sdk::reqwest::Body::from(file), staged.size, content_type).await
}

/// Upload a staged file encrypted (an encrypted room's attachment): read
/// and encrypted a chunk at a time in a blocking thread while the
/// ciphertext streams to the homeserver; the key, IV and hash for the
/// message at the end.
pub async fn upload_encrypted(client: &Client, staged: &Staged) -> Result<EncryptedFile, UploadError> {
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(8);
    let path = staged.path.clone();
    let encrypt = tokio::task::spawn_blocking(move || {
        let mut file = std::fs::File::open(&path)?;
        let mut enc = AttachmentEncryptor::new(&mut file);
        let mut buf = vec![0u8; CHUNK];
        loop {
            let n = match enc.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => {
                    let _ = tx.blocking_send(Err(std::io::Error::new(e.kind(), e.to_string())));
                    return Err(e);
                }
            };
            if tx.blocking_send(Ok(Bytes::copy_from_slice(&buf[..n]))).is_err() {
                return Err(std::io::Error::other("upload stopped"));
            }
        }
        Ok(enc.finish())
    });
    let body = futures::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|item| (item, rx)) });
    // AES-CTR keeps the length.
    let uploaded = post_media(client, matrix_sdk::reqwest::Body::wrap_stream(body), staged.size, "application/octet-stream").await;
    let keys = encrypt.await.map_err(|e| UploadError::Io(e.to_string()))?;
    let uri = uploaded?;
    let keys = keys.map_err(|e| UploadError::Io(e.to_string()))?;
    Ok(EncryptedFile::new(uri, keys.encryption_info, keys.hashes))
}

/// The message type for a file, as the SDK's `send_attachment` makes it: a
/// caption is the body and the file name `filename`, else the file name is
/// the body; a voice message carries MSC3245's blocks.
pub fn message_type(
    content_type: &mime::Mime,
    filename: String,
    source: MediaSource,
    caption: Option<TextMessageEventContent>,
    info: AttachmentInfo,
    thumbnail: Option<(MediaSource, Box<ThumbnailInfo>)>,
) -> MessageType {
    let (body, formatted, filename) = match caption {
        Some(TextMessageEventContent { body, formatted, .. }) => (body, formatted, Some(filename)),
        None => (filename, None, None),
    };
    let (thumbnail_source, thumbnail_info) = thumbnail.unzip();
    let mimetype = Some(content_type.as_ref().to_owned());
    match content_type.type_() {
        mime::IMAGE => {
            let mut i = ImageInfo::from(info);
            i.mimetype = mimetype;
            i.thumbnail_source = thumbnail_source;
            i.thumbnail_info = thumbnail_info;
            let mut c = ImageMessageEventContent::new(body, source);
            c.info = Some(Box::new(i));
            c.formatted = formatted;
            c.filename = filename;
            MessageType::Image(c)
        }
        mime::AUDIO => {
            let mut c = AudioMessageEventContent::new(body, source);
            c.formatted = formatted;
            c.filename = filename;
            if let AttachmentInfo::Audio(a) | AttachmentInfo::Voice(a) = &info
                && let (Some(duration), Some(points)) = (a.duration, &a.waveform)
            {
                let waveform = points.iter().map(|v| ((*v).clamp(0.0, 1.0) * UnstableAmplitude::MAX as f32) as u16).map(Into::into).collect();
                c.audio = Some(UnstableAudioDetailsContentBlock::new(duration, waveform));
            }
            if matches!(info, AttachmentInfo::Voice(_)) {
                c.voice = Some(UnstableVoiceContentBlock::new());
            }
            let mut i = AudioInfo::from(info);
            i.mimetype = mimetype;
            MessageType::Audio(c.info(Box::new(i)))
        }
        mime::VIDEO => {
            let mut i = VideoInfo::from(info);
            i.mimetype = mimetype;
            i.thumbnail_source = thumbnail_source;
            i.thumbnail_info = thumbnail_info;
            let mut c = VideoMessageEventContent::new(body, source);
            c.info = Some(Box::new(i));
            c.formatted = formatted;
            c.filename = filename;
            MessageType::Video(c)
        }
        _ => {
            let mut i = FileInfo::from(info);
            i.mimetype = mimetype;
            i.thumbnail_source = thumbnail_source;
            i.thumbnail_info = thumbnail_info;
            let mut c = FileMessageEventContent::new(body, source);
            c.info = Some(Box::new(i));
            c.formatted = formatted;
            c.filename = filename;
            MessageType::File(c)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use matrix_sdk::attachment::{BaseAudioInfo, BaseFileInfo, BaseImageInfo};
    use matrix_sdk::ruma::UInt;

    #[test]
    fn limit_from_the_environment() {
        assert_eq!(parse_mb(None), 50);
        assert_eq!(parse_mb(Some("")), 50);
        assert_eq!(parse_mb(Some("0")), 50);
        assert_eq!(parse_mb(Some("x")), 50);
        assert_eq!(parse_mb(Some(" 2048 ")), 2048);
        assert_eq!(parse_mb(Some("99999999999")), 1024 * 1024);
    }

    fn chunks(parts: &[&'static [u8]]) -> impl Stream<Item = Result<Bytes, std::convert::Infallible>> + Unpin {
        futures::stream::iter(parts.iter().map(|p| Ok(Bytes::from_static(p))).collect::<Vec<_>>())
    }

    #[tokio::test]
    async fn staging_streams_to_disk_within_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let s = stage(dir.path(), chunks(&[b"hello ", b"world"]), 11).await.unwrap();
        assert_eq!(s.size, 11);
        assert_eq!(std::fs::read(&s.path).unwrap(), b"hello world");
        let path = s.path.clone();
        drop(s);
        assert!(!path.exists(), "dropped: removed");

        match stage(dir.path(), chunks(&[b"hello ", b"world"]), 10).await {
            Err(UploadError::TooLarge { max: 10 }) => {}
            other => panic!("{other:?}"),
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0, "a refused file is not left behind");
    }

    #[test]
    fn stream_encryption_matches_the_decryptor() {
        // What upload_encrypted does, without the homeserver: the ciphertext
        // decrypts with the key and hash the message carries.
        let data: Vec<u8> = (0..(3 * CHUNK + 17)).map(|i| (i % 251) as u8).collect();
        let mut src = std::io::Cursor::new(data.clone());
        let mut enc = AttachmentEncryptor::new(&mut src);
        let mut out = Vec::new();
        let mut buf = vec![0u8; CHUNK];
        loop {
            let n = enc.read(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            out.extend_from_slice(&buf[..n]);
        }
        let keys = enc.finish();
        assert_eq!(out.len(), data.len(), "CTR keeps the length the upload declares");
        let mut cipher = std::io::Cursor::new(out);
        let mut dec = matrix_sdk_crypto::AttachmentDecryptor::new(&mut cipher, keys).unwrap();
        let mut plain = Vec::new();
        dec.read_to_end(&mut plain).unwrap();
        assert_eq!(plain, data);
    }

    /// Peak memory of this process (VmHWM), in MB.
    fn peak_mb() -> u64 {
        let s = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
        s.lines().find_map(|l| l.strip_prefix("VmHWM:")).and_then(|v| v.trim().trim_end_matches("kB").trim().parse::<u64>().ok()).unwrap_or(0) / 1024
    }

    /// A large file staged, uploaded plain and encrypted against a real
    /// homeserver, with the memory it took: `RAVE_TEST_HS` (URL),
    /// `RAVE_TEST_HS_USER`, `RAVE_TEST_HS_PASSWORD`, `RAVE_TEST_UPLOAD_MB`.
    #[tokio::test]
    #[ignore = "needs a homeserver (RAVE_TEST_HS)"]
    async fn large_upload_against_a_homeserver() {
        let env = |k: &str| std::env::var(k).unwrap();
        let mb: u64 = env("RAVE_TEST_UPLOAD_MB").parse().unwrap();
        let client = Client::builder().homeserver_url(env("RAVE_TEST_HS")).build().await.unwrap();
        client.matrix_auth().login_username(env("RAVE_TEST_HS_USER"), &env("RAVE_TEST_HS_PASSWORD")).send().await.unwrap();
        let dir = tempfile::tempdir().unwrap();
        let before = peak_mb();
        // The body as the web app sends it: 1 MB chunks, never all at once.
        let chunks = futures::stream::iter((0..mb).map(|i| Ok::<_, std::convert::Infallible>(Bytes::from(vec![(i % 251) as u8; 1024 * 1024]))));
        let staged = stage(dir.path(), chunks, mb * 1024 * 1024).await.unwrap();
        assert_eq!(staged.size, mb * 1024 * 1024);
        let t = std::time::Instant::now();
        let plain = upload_plain(&client, &staged, "application/octet-stream").await.unwrap();
        let plain_s = t.elapsed().as_secs_f32();
        let t = std::time::Instant::now();
        let enc = upload_encrypted(&client, &staged).await.unwrap();
        let enc_s = t.elapsed().as_secs_f32();
        let served = crate::matrix::media::served_size(&client, &MediaSource::Encrypted(Box::new(enc)), u64::MAX).await.unwrap();
        assert_eq!(served, staged.size, "the ciphertext is as long as the file");
        assert!(plain.is_valid());
        println!("{mb} MB: plain {plain_s:.1} s, encrypted {enc_s:.1} s; peak memory {} MB before, {} MB after", before, peak_mb());
    }

    #[test]
    fn message_types_as_the_sdk_makes_them() {
        let src = MediaSource::Plain(OwnedMxcUri::from("mxc://example.com/a"));
        let img = message_type(
            &"image/png".parse().unwrap(),
            "a.png".into(),
            src.clone(),
            None,
            AttachmentInfo::Image(BaseImageInfo { width: UInt::new(4), height: UInt::new(3), size: UInt::new(9), ..Default::default() }),
            None,
        );
        let v = serde_json::to_value(matrix_sdk::ruma::events::room::message::RoomMessageEventContent::new(img)).unwrap();
        assert_eq!(v["msgtype"], "m.image");
        assert_eq!(v["body"], "a.png");
        assert!(v.get("filename").is_none());
        assert_eq!(v["info"]["mimetype"], "image/png");
        assert_eq!(v["info"]["w"], 4);
        assert_eq!(v["info"]["size"], 9);

        let file = message_type(
            &"application/pdf".parse().unwrap(),
            "b.pdf".into(),
            src.clone(),
            Some(TextMessageEventContent::plain("see this")),
            AttachmentInfo::File(BaseFileInfo { size: UInt::new(5) }),
            None,
        );
        let v = serde_json::to_value(matrix_sdk::ruma::events::room::message::RoomMessageEventContent::new(file)).unwrap();
        assert_eq!((v["msgtype"].as_str(), v["body"].as_str(), v["filename"].as_str()), (Some("m.file"), Some("see this"), Some("b.pdf")));

        let voice = message_type(
            &"audio/ogg".parse().unwrap(),
            "v.ogg".into(),
            src,
            None,
            AttachmentInfo::Voice(BaseAudioInfo { duration: Some(Duration::from_secs(2)), size: UInt::new(5), waveform: Some(vec![0.0, 1.0]) }),
            None,
        );
        let v = serde_json::to_value(matrix_sdk::ruma::events::room::message::RoomMessageEventContent::new(voice)).unwrap();
        assert_eq!(v["msgtype"], "m.audio");
        assert!(v["org.matrix.msc3245.voice"].is_object());
        assert_eq!(v["org.matrix.msc1767.audio"]["duration"], 2000);
    }
}
