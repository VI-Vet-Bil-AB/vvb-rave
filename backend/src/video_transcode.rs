//! Videos a browser cannot play, as H.264 it can: phones record HEVC (Main
//! 10, often HDR in HLG or PQ), which Chrome and Firefox on Linux do not
//! decode. When the web app's player fails on the original (a chat video, a
//! video in Files or a mail attachment), it asks for this instead. Nothing is
//! converted ahead of time.
//!
//! **What is done** ([`plan`], from ffprobe): an H.264 video in 8-bit 4:2:0,
//! not HDR and at most [`MAX_LONG`]×[`MAX_SHORT`] is only put in a new MP4
//! (copied, fast); anything else (another codec, 10-bit or 4:2:2, HDR
//! transfer `smpte2084` or `arib-std-b67`, larger) is encoded with x264
//! (`veryfast`, CRF 23, at most 8 Mbit/s, a keyframe every 2 s), at most
//! 1920×1080 (1080×1920 upright), 8-bit 4:2:0, HDR tone mapped to SDR BT.709
//! (`zscale` to linear light, `tonemap=hable`, back with `zscale`). Audio that
//! is AAC or MP3 is copied, other audio becomes AAC stereo.
//!
//! **Streaming.** ffmpeg writes a fragmented MP4 (`frag_keyframe+empty_moov`)
//! to its stdout; the server appends it to `<key>.part` in the user's cache
//! as it comes, and every request for that video while it runs reads the
//! growing file from the start, waiting at its end for more ([`Job`]): the
//! first picture plays within seconds, a second request (another device, a
//! reload) does not start a second ffmpeg, and a reader that goes away
//! leaves the conversion running for the next view. Only when ffmpeg ends
//! well is the file renamed to `<key>.mp4` (the only name ever served as
//! finished, with ranges); a failed, killed or timed-out conversion removes
//! the `.part`, and the readers' responses end in an error.
//!
//! **Limits.** ffmpeg is a separate program run under the OCR worker's limits
//! (`crate::ocr::spawn_limited`: `OCR_MEMORY_MB` of address space, 1 GB by
//! default, which [`THREADS`] keeps it in; CPU time, no
//! files written, no environment, no network namespace where the kernel
//! allows it), one conversion at a time on the server (the others wait their
//! turn), with a wall time from the video's length ([`wall_time`]). It reads
//! the video only through the `file` protocol and only with the MP4/QuickTime
//! and Matroska/WebM demuxers (as the thumbnails, `crate::ocr::video`); no
//! argument comes from the user.
//!
//! **Cache.** `DATA_DIR/<user>/video-transcode/<sha256 of the
//! video>-<SETTINGS>.mp4`: the same video in chat, Files and mail is
//! converted once; a change of [`SETTINGS`] leaves the old files to age out.
//! At most `VIDEO_TRANSCODE_CACHE_MB` per user (the least recently viewed
//! go first), none kept longer than [`MAX_AGE`] after it was last viewed
//! ([`maintain`], from the per-user maintenance loop of `crate::body_cache`).
//! Left out of exports; goes with the user's directory.
//!
//! Available ([`available`], capability `video_transcode`) only where ffmpeg
//! and ffprobe are installed with x264 and the `zscale` and `tonemap`
//! filters: the Rave and all-in-one images build such an ffmpeg
//! (deploy/ffmpeg/build.sh); Debian's own ffmpeg package has them too.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use axum::body::{Body, Bytes};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{Semaphore, watch};

use crate::config::AppConfig;
use crate::ocr::{self, OcrError, video};

/// The cache directory's name under the user's data directory.
pub const DIR: &str = "video-transcode";
/// What the conversion makes, in the cache files' names: changed when the
/// encoder settings change, so older files are not served (they age out).
pub const SETTINGS: &str = "v1";
/// The long side of the picture at most, pixels.
pub const MAX_LONG: u32 = 1920;
/// The short side at most.
pub const MAX_SHORT: u32 = 1080;
/// Longest video converted.
pub const MAX_SECONDS: f64 = 4.0 * 3600.0;
/// Largest output, bytes (at most 8 Mbit/s: four hours are about 14 GB, but
/// a video that long rarely comes from a phone).
const MAX_OUTPUT: u64 = 16 << 30;
/// Cached videos not viewed for this long are removed.
pub const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 3600);
/// A `.part` or `.src` file this old belongs to no conversion (the longest
/// wall time is under it): removed by [`maintain`].
const STALE: Duration = Duration::from_secs(6 * 3600);
/// Threads for ffmpeg's decoder, filters and encoder each. Every thread
/// costs address space (its stack, a malloc arena, x264's frame buffers),
/// and the worker's limit is on address space: with two each, a 4K HEVC
/// Main 10 HLG video tone mapped to 1080p peaks at about 870 MB of it (520 MB
/// resident) and converts at about 1.6× its speed on a modern CPU; three or
/// four make x264 fail to allocate under the default 1 GB `OCR_MEMORY_MB`.
pub const THREADS: usize = 2;
/// What a reader reads at a time.
const CHUNK: usize = 64 * 1024;

/// HDR transfer functions: PQ (HDR10, Dolby Vision) and HLG.
const HDR_TRANSFERS: &[&str] = &["smpte2084", "arib-std-b67"];
/// Audio an MP4 carries that every browser plays.
const COPIED_AUDIO: &[&str] = &["aac", "mp3"];

/// ffmpeg and ffprobe with what the conversion needs.
#[derive(Clone, Debug)]
pub struct Tools {
    ffmpeg: PathBuf,
    ffprobe: PathBuf,
}

impl Tools {
    /// These two, if ffmpeg has x264 and the `zscale` and `tonemap` filters.
    pub fn check(ffmpeg: &Path, ffprobe: &Path) -> Option<Self> {
        let list = |what: &str| {
            std::process::Command::new(ffmpeg)
                .args(["-hide_banner", what])
                .env_clear()
                .stdin(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
                .unwrap_or_default()
        };
        let has = |text: &str, name: &str| text.lines().any(|l| l.split_whitespace().nth(1) == Some(name));
        let (encoders, filters) = (list("-encoders"), list("-filters"));
        (has(&encoders, "libx264") && has(&filters, "zscale") && has(&filters, "tonemap"))
            .then(|| Self { ffmpeg: ffmpeg.to_path_buf(), ffprobe: ffprobe.to_path_buf() })
    }
}

static TOOLS: LazyLock<Option<Tools>> = LazyLock::new(|| {
    let (ffmpeg, ffprobe) = video::tools()?;
    Tools::check(ffmpeg, ffprobe?)
});

/// Whether this server converts videos (capability `video_transcode`).
pub fn available() -> bool {
    TOOLS.is_some()
}

// ---------------------------------------------------------------------------
// What ffprobe says, and what is done with it
// ---------------------------------------------------------------------------

/// A video's first video and audio streams, as ffprobe gives them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Probe {
    pub video: Option<VideoStream>,
    pub audio: Option<AudioStream>,
    /// Seconds, when known.
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct VideoStream {
    pub index: u32,
    pub codec: String,
    pub pix_fmt: String,
    pub width: u32,
    pub height: u32,
    /// `color_transfer`, `color_primaries`, `color_space` (empty: unknown).
    pub transfer: String,
    pub primaries: String,
    pub matrix: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct AudioStream {
    pub index: u32,
    pub codec: String,
}

impl VideoStream {
    /// HDR: PQ or HLG.
    pub fn hdr(&self) -> bool {
        HDR_TRANSFERS.contains(&self.transfer.as_str())
    }

    /// 8-bit 4:2:0, what every browser decodes.
    pub fn eight_bit_420(&self) -> bool {
        matches!(self.pix_fmt.as_str(), "yuv420p" | "yuvj420p")
    }

    /// Within [`MAX_LONG`]×[`MAX_SHORT`], either way up.
    pub fn within_cap(&self) -> bool {
        self.width.max(self.height) <= MAX_LONG && self.width.min(self.height) <= MAX_SHORT
    }

    /// Whether browsers play this video stream as it is: H.264, VP8, VP9 or
    /// AV1, 8-bit 4:2:0, not HDR (the web app tries the original first; this
    /// is what the server reports along).
    pub fn browsers_play(&self) -> bool {
        matches!(self.codec.as_str(), "h264" | "vp8" | "vp9" | "av1") && self.eight_bit_420() && !self.hdr()
    }
}

/// ffprobe's JSON (`-print_format json -show_entries ...`) as a [`Probe`].
pub fn parse_probe(json: &[u8]) -> Option<Probe> {
    let v: serde_json::Value = serde_json::from_slice(json).ok()?;
    let s = |x: &serde_json::Value| x.as_str().unwrap_or("").to_ascii_lowercase();
    let n = |x: &serde_json::Value| x.as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
    let mut probe = Probe {
        duration: v["format"]["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).filter(|d| d.is_finite() && *d > 0.0),
        ..Default::default()
    };
    for st in v["streams"].as_array()? {
        let index = n(&st["index"]);
        match st["codec_type"].as_str() {
            // A cover picture is not the video.
            Some("video") if probe.video.is_none() && st["disposition"]["attached_pic"].as_u64() != Some(1) => {
                probe.video = Some(VideoStream {
                    index,
                    codec: s(&st["codec_name"]),
                    pix_fmt: s(&st["pix_fmt"]),
                    width: n(&st["width"]),
                    height: n(&st["height"]),
                    transfer: s(&st["color_transfer"]),
                    primaries: s(&st["color_primaries"]),
                    matrix: s(&st["color_space"]),
                });
            }
            Some("audio") if probe.audio.is_none() => probe.audio = Some(AudioStream { index, codec: s(&st["codec_name"]) }),
            _ => {}
        }
    }
    Some(probe)
}

/// How the video stream is made.
#[derive(Debug, Clone, PartialEq)]
pub enum VideoPlan {
    /// Into the new MP4 as it is.
    Copy,
    /// Through this filter graph and x264; `hdr`: tone mapped, tagged BT.709.
    Encode { filter: String, hdr: bool },
}

/// How the audio stream is made.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AudioPlan {
    None,
    Copy,
    Aac,
}

/// What ffmpeg is asked to do with a video.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub video_index: u32,
    pub video: VideoPlan,
    pub audio_index: Option<u32>,
    pub audio: AudioPlan,
    /// How long it may take.
    pub wall: Duration,
    /// Whether browsers play the original's video as it is.
    pub browsers_play: bool,
}

/// Why a video is not converted.
#[derive(Debug, Clone, PartialEq)]
pub enum Refusal {
    /// No video stream ffmpeg reads.
    NoVideo,
    /// Longer than [`MAX_SECONDS`].
    TooLong,
}

/// The scaling filter: at most [`MAX_LONG`]×[`MAX_SHORT`] (upright videos the
/// other way round), never larger than it is, even sides (4:2:0).
fn scale_filter() -> String {
    format!(
        "scale=w='min(iw,if(gte(iw,ih),{MAX_LONG},{MAX_SHORT}))':h='min(ih,if(gte(iw,ih),{MAX_SHORT},{MAX_LONG}))':force_original_aspect_ratio=decrease:force_divisible_by=2"
    )
}

/// A colour value ffprobe gave, if it is one zscale knows (else `default`).
fn zscale_value<'a>(value: &'a str, known: &[&str], default: &'a str) -> &'a str {
    if known.contains(&value) { value } else { default }
}

/// The filter graph for `v`: scaled, and HDR tone mapped to SDR BT.709.
fn encode_filter(v: &VideoStream) -> String {
    let scale = scale_filter();
    if !v.hdr() {
        return format!("{scale},format=yuv420p");
    }
    let tin = v.transfer.as_str();
    let pin = zscale_value(&v.primaries, &["bt2020", "bt709", "smpte432", "smpte431"], "bt2020");
    let min = zscale_value(&v.matrix, &["bt2020nc", "bt2020c", "bt709"], "bt2020nc");
    format!(
        "{scale},zscale=tin={tin}:pin={pin}:min={min}:t=linear:npl=100:p={pin},format=gbrpf32le,zscale=p=bt709,\
         tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
    )
}

/// The wall time for a video of `duration` seconds: two minutes and three
/// times its length (conversions run faster than it plays), at most
/// [`MAX_SECONDS`]; an hour when the length is not known.
pub fn wall_time(duration: Option<f64>) -> Duration {
    match duration {
        Some(d) => Duration::from_secs_f64((120.0 + 3.0 * d).min(MAX_SECONDS)),
        None => Duration::from_secs(3600),
    }
}

/// What to do with the video `p` describes.
pub fn plan(p: &Probe) -> Result<Plan, Refusal> {
    let v = p.video.as_ref().filter(|v| v.width > 0 && v.height > 0 && !v.codec.is_empty()).ok_or(Refusal::NoVideo)?;
    if p.duration.is_some_and(|d| d > MAX_SECONDS) {
        return Err(Refusal::TooLong);
    }
    let video = if v.codec == "h264" && v.eight_bit_420() && !v.hdr() && v.within_cap() {
        VideoPlan::Copy
    } else {
        VideoPlan::Encode { filter: encode_filter(v), hdr: v.hdr() }
    };
    let (audio_index, audio) = match &p.audio {
        None => (None, AudioPlan::None),
        Some(a) if COPIED_AUDIO.contains(&a.codec.as_str()) => (Some(a.index), AudioPlan::Copy),
        Some(a) => (Some(a.index), AudioPlan::Aac),
    };
    Ok(Plan { video_index: v.index, video, audio_index, audio, wall: wall_time(p.duration), browsers_play: v.browsers_play() })
}

/// [`THREADS`], or one on a single CPU.
fn threads() -> usize {
    std::thread::available_parallelism().map_or(THREADS, |n| n.get()).clamp(1, THREADS)
}

/// ffmpeg's arguments for `plan` on `input`: a fragmented MP4 to stdout.
pub fn ffmpeg_args(input: &Path, plan: &Plan, threads: usize) -> Vec<OsString> {
    let t = threads.to_string();
    let mut args: Vec<OsString> = ["-nostdin", "-hide_banner", "-loglevel", "error", "-threads", &t, "-filter_threads", &t].map(Into::into).to_vec();
    args.extend(video::input_args());
    args.extend(["-i".into(), video::file_url(input)]);
    args.extend(["-map".into(), format!("0:{}", plan.video_index).into()]);
    if let Some(a) = plan.audio_index {
        args.extend(["-map".into(), format!("0:{a}").into()]);
    }
    args.extend(["-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1"].map(Into::into));
    match &plan.video {
        VideoPlan::Copy => args.extend(["-c:v", "copy"].map(Into::into)),
        VideoPlan::Encode { filter, hdr } => {
            args.extend(["-vf".into(), filter.into()]);
            args.extend(
                [
                    "-c:v",
                    "libx264",
                    "-threads",
                    &t,
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-maxrate",
                    "8M",
                    "-bufsize",
                    "16M",
                    "-profile:v",
                    "high",
                    // A fragment starts at each keyframe: one every 2 s, so
                    // the first plays soon and the stream keeps coming.
                    "-force_key_frames",
                    "expr:gte(t,n_forced*2)",
                ]
                .map(Into::into),
            );
            if *hdr {
                args.extend(["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"].map(Into::into));
            }
        }
    }
    match plan.audio {
        AudioPlan::None => args.push("-an".into()),
        AudioPlan::Copy => args.extend(["-c:a", "copy"].map(Into::into)),
        AudioPlan::Aac => args.extend(["-c:a", "aac", "-b:a", "160k", "-ac", "2"].map(Into::into)),
    }
    args.extend(["-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"].map(Into::into));
    args
}

/// ffprobe on `input`, under the worker's limits.
pub async fn probe(ffprobe: &Path, input: &Path) -> Result<Probe, OcrError> {
    let mut args: Vec<OsString> = ["-v", "error", "-print_format", "json"].map(Into::into).to_vec();
    args.extend(video::input_args());
    args.extend(
        [
            "-show_entries",
            "stream=index,codec_type,codec_name,pix_fmt,width,height,color_transfer,color_primaries,color_space:stream_disposition=attached_pic:format=duration",
        ]
        .map(Into::into),
    );
    args.push(video::file_url(input));
    let run = ocr::run_limited(ffprobe, &args, &[], &ocr::render::worker_limits(), 256 * 1024).await?;
    match run.code() {
        Some(0) => parse_probe(&run.out).ok_or_else(|| OcrError::Unreadable("ffprobe gave no streams".into())),
        Some(_) => Err(OcrError::Unreadable(format!("ffprobe: {}", run.diag().lines().next().unwrap_or("")))),
        None => Err(OcrError::Failed("ffprobe killed by a signal".into())),
    }
}

// ---------------------------------------------------------------------------
// Conversions and the cache
// ---------------------------------------------------------------------------

/// What a conversion writes as it goes.
#[derive(Debug, Clone, Default)]
struct Progress {
    /// Bytes in the `.part` file.
    written: u64,
    /// How it ended; `None` while it runs.
    end: Option<Result<(), String>>,
}

/// A conversion running: its `.part` file and its progress.
struct Job {
    part: PathBuf,
    progress: watch::Receiver<Progress>,
}

/// Where a video comes from.
pub enum Input {
    /// A file Rave keeps (a Files blob): read where it is.
    File(PathBuf),
    /// Bytes (a chat file, a mail attachment): written to the cache
    /// directory for ffmpeg (MP4 keeps its index at the end, which a pipe
    /// cannot seek to), removed after.
    Bytes(Vec<u8>),
}

/// What [`Transcoder::open`] gives.
pub enum Output {
    /// The finished MP4, to serve with ranges.
    Cached(PathBuf),
    /// The MP4 as it is being made: a body that follows the conversion to
    /// its end (or ends in an error when the conversion fails).
    Live(Body),
}

#[derive(Debug)]
pub enum TranscodeError {
    /// Not a video ffmpeg reads (or no picture in it).
    Unreadable,
    /// Longer than [`MAX_SECONDS`].
    TooLong,
    /// Anything else (a disk error, ffprobe killed).
    Failed(String),
}

/// The server's video conversions.
pub struct Transcoder {
    tools: Tools,
    /// What each user's cache may hold.
    cache_bytes: u64,
    /// Running conversions by their final path.
    jobs: Mutex<HashMap<PathBuf, Arc<Job>>>,
    /// One conversion at a time.
    queue: Semaphore,
}

/// `VIDEO_TRANSCODE_CACHE_MB` in bytes, from [`init`].
static CACHE_BYTES: OnceLock<u64> = OnceLock::new();

static GLOBAL: LazyLock<Option<Transcoder>> =
    LazyLock::new(|| TOOLS.clone().map(|tools| Transcoder::new(tools, CACHE_BYTES.get().copied().unwrap_or(2000 << 20))));

/// The cache's size from the config (`VIDEO_TRANSCODE_CACHE_MB`), before
/// the first conversion.
pub fn init(config: &AppConfig) {
    let _ = CACHE_BYTES.set(config.video_transcode_cache_mb.saturating_mul(1 << 20));
}

/// The server's transcoder; `None` without ffmpeg.
pub fn global() -> Option<&'static Transcoder> {
    GLOBAL.as_ref()
}

/// The hex SHA-256 of `data`: the cache key of a video given as bytes (the
/// same as a Files blob's name, so a video in chat and in Files is one).
pub fn content_key(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// A cache key: 64 lower-case hex digits.
fn valid_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Mark `path` as viewed now (the cache goes by modification time).
fn touch(path: &Path) {
    if let Ok(f) = std::fs::OpenOptions::new().append(true).open(path) {
        let _ = f.set_modified(SystemTime::now());
    }
}

impl Transcoder {
    pub fn new(tools: Tools, cache_bytes: u64) -> Self {
        Self { tools, cache_bytes, jobs: Mutex::default(), queue: Semaphore::new(1) }
    }

    /// The video `input` (whose content hash is `key`) of `user_hash` (under
    /// `data_dir`) as an MP4 browsers play: the cached one, the one being
    /// made, or a new conversion started now.
    pub async fn open(&'static self, data_dir: &Path, user_hash: &str, key: &str, input: Input) -> Result<Output, TranscodeError> {
        if !valid_key(key) {
            return Err(TranscodeError::Failed("bad content key".into()));
        }
        let dir = user_dir(data_dir, user_hash).ok_or_else(|| TranscodeError::Failed("no such user".into()))?;
        let done = dir.join(format!("{key}-{SETTINGS}.mp4"));
        if let Some(out) = self.existing(&done) {
            return Ok(out);
        }
        tokio::fs::create_dir_all(&dir).await.map_err(|e| TranscodeError::Failed(e.to_string()))?;
        let (source, ours) = match input {
            Input::File(p) => (p, false),
            Input::Bytes(data) => {
                let p = dir.join(format!("{key}.{:08x}.src", rand::random::<u32>()));
                tokio::fs::write(&p, &data).await.map_err(|e| TranscodeError::Failed(e.to_string()))?;
                (p, true)
            }
        };
        let source = SourceFile { path: source, ours };
        let probed = probe(&self.tools.ffprobe, &source.path).await;
        let plan = match probed {
            Ok(p) => match plan(&p) {
                Ok(plan) => plan,
                Err(Refusal::NoVideo) => return Err(TranscodeError::Unreadable),
                Err(Refusal::TooLong) => return Err(TranscodeError::TooLong),
            },
            Err(OcrError::Unreadable(_)) => return Err(TranscodeError::Unreadable),
            Err(e) => return Err(TranscodeError::Failed(e.to_string())),
        };
        // Started by another request meanwhile: that one.
        if let Some(out) = self.existing(&done) {
            return Ok(out);
        }
        let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(job) = jobs.get(&done) {
            return attach(job).map_err(|e| TranscodeError::Failed(e.to_string()));
        }
        let part = dir.join(format!("{key}-{SETTINGS}.{:08x}.part", rand::random::<u32>()));
        let file = std::fs::OpenOptions::new().write(true).create_new(true).open(&part).map_err(|e| TranscodeError::Failed(e.to_string()))?;
        let (tx, rx) = watch::channel(Progress::default());
        let job = Arc::new(Job { part: part.clone(), progress: rx });
        jobs.insert(done.clone(), Arc::clone(&job));
        let out = attach(&job).map_err(|e| TranscodeError::Failed(e.to_string()));
        drop(jobs);
        let run = Run { transcoder: self, done, part, tx, finished: false };
        tokio::spawn(run.go(tokio::fs::File::from_std(file), source, plan));
        out
    }

    /// The finished file, or the conversion running for it.
    fn existing(&self, done: &Path) -> Option<Output> {
        let jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(job) = jobs.get(done) {
            return attach(job).ok();
        }
        drop(jobs);
        if std::fs::metadata(done).is_ok_and(|m| m.is_file() && m.len() > 0) {
            touch(done);
            return Some(Output::Cached(done.to_path_buf()));
        }
        None
    }

    /// Remove the user's cached videos not viewed for [`MAX_AGE`], leftovers
    /// of conversions that are not running, then the least recently viewed
    /// over the size limit; `keep` (just made) stays.
    fn trim(&self, dir: &Path, keep: Option<&Path>) {
        let running: Vec<PathBuf> = self.jobs.lock().unwrap_or_else(|e| e.into_inner()).values().map(|j| j.part.clone()).collect();
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let now = SystemTime::now();
        let age = |m: &std::fs::Metadata| now.duration_since(m.modified().unwrap_or(now)).unwrap_or_default();
        let mut kept: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
        for e in entries.flatten() {
            let (path, Ok(meta)) = (e.path(), e.metadata()) else { continue };
            if !meta.is_file() || keep == Some(path.as_path()) {
                continue;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let finished = name.ends_with(".mp4");
            let stale = if finished { age(&meta) > MAX_AGE } else { !running.contains(&path) && age(&meta) > STALE };
            if stale {
                let _ = std::fs::remove_file(&path);
            } else if finished {
                kept.push((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len(), path));
            }
        }
        let keep_len = keep.and_then(|k| std::fs::metadata(k).ok()).map_or(0, |m| m.len());
        let mut total: u64 = kept.iter().map(|(_, len, _)| len).sum::<u64>() + keep_len;
        kept.sort();
        for (_, len, path) in kept {
            if total <= self.cache_bytes {
                break;
            }
            if std::fs::remove_file(&path).is_ok() {
                total = total.saturating_sub(len);
            }
        }
    }
}

/// The user's cache directory; `None` for a user hash that is not one or a
/// user without a directory (being deleted).
fn user_dir(data_dir: &Path, user_hash: &str) -> Option<PathBuf> {
    if !crate::db::pool::valid_user_hash(user_hash) {
        return None;
    }
    let user = data_dir.join(user_hash);
    user.is_dir().then(|| user.join(DIR))
}

/// A reader of a running conversion: its `.part` file from the start.
fn attach(job: &Job) -> std::io::Result<Output> {
    let file = std::fs::File::open(&job.part)?;
    Ok(Output::Live(follow(tokio::fs::File::from_std(file), job.progress.clone())))
}

/// The body that reads `file` as the conversion writes it, to its end.
fn follow(file: tokio::fs::File, progress: watch::Receiver<Progress>) -> Body {
    struct Reader {
        file: tokio::fs::File,
        progress: watch::Receiver<Progress>,
        buf: Vec<u8>,
        over: bool,
    }
    let start = Reader { file, progress, buf: vec![0; CHUNK], over: false };
    let stream = futures::stream::unfold(start, |mut r| async move {
        if r.over {
            return None;
        }
        loop {
            // How it stands before reading: a conversion that has ended
            // wrote all it will before saying so.
            let end = r.progress.borrow_and_update().end.clone();
            match r.file.read(&mut r.buf).await {
                Ok(0) => {}
                Ok(n) => {
                    let chunk = Bytes::copy_from_slice(&r.buf[..n]);
                    return Some((Ok(chunk), r));
                }
                Err(e) => {
                    r.over = true;
                    return Some((Err(e), r));
                }
            }
            match end {
                Some(Ok(())) => return None,
                Some(Err(e)) => {
                    r.over = true;
                    return Some((Err(std::io::Error::other(e)), r));
                }
                None => {
                    if r.progress.changed().await.is_err() {
                        r.over = true;
                        return Some((Err(std::io::Error::other("the conversion stopped")), r));
                    }
                }
            }
        }
    });
    Body::from_stream(stream)
}

/// The file ffmpeg reads; removed after when Rave wrote it.
struct SourceFile {
    path: PathBuf,
    ours: bool,
}

impl Drop for SourceFile {
    fn drop(&mut self) {
        if self.ours {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// A conversion in its task. Dropped without having finished (failed,
/// timed out, panicked): the `.part` is removed, the job forgotten and the
/// readers told.
struct Run {
    transcoder: &'static Transcoder,
    done: PathBuf,
    part: PathBuf,
    tx: watch::Sender<Progress>,
    finished: bool,
}

impl Drop for Run {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        let mut jobs = self.transcoder.jobs.lock().unwrap_or_else(|e| e.into_inner());
        jobs.remove(&self.done);
        let _ = std::fs::remove_file(&self.part);
        drop(jobs);
        self.tx.send_modify(|p| {
            if p.end.is_none() {
                p.end = Some(Err("the conversion failed".into()));
            }
        });
    }
}

impl Run {
    async fn go(mut self, mut out: tokio::fs::File, source: SourceFile, plan: Plan) {
        let t = self.transcoder;
        let Ok(_turn) = t.queue.acquire().await else { return };
        let started = std::time::Instant::now();
        let threads = threads();
        let args = ffmpeg_args(&source.path, &plan, threads);
        let memory = ocr::render::worker_limits().memory_bytes;
        // CPU time over all threads: the decoder's, the filters' and the encoder's.
        let cpu = plan.wall.as_secs().saturating_mul(3 * threads as u64) + 5;
        let mut child = match ocr::spawn_limited(&t.tools.ffmpeg, &args, memory, cpu) {
            Ok(c) => c,
            Err(e) => {
                tracing::warn!(error = %e, "Video conversion could not start");
                return;
            }
        };
        let mut stdout = child.stdout.take().expect("piped");
        let mut stderr = child.stderr.take().expect("piped");
        let diag = tokio::spawn(async move {
            let mut buf = Vec::new();
            let _ = (&mut stderr).take(4096).read_to_end(&mut buf).await;
            let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
            String::from_utf8_lossy(&buf).trim().to_string()
        });
        let tx = self.tx.clone();
        let copy = async {
            let mut buf = vec![0u8; CHUNK];
            let mut written = 0u64;
            loop {
                let n = stdout.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n]).await?;
                written += n as u64;
                if written > MAX_OUTPUT {
                    return Err(std::io::Error::other("the video is over the size limit"));
                }
                tx.send_modify(|p| p.written = written);
            }
            out.flush().await?;
            Ok::<_, std::io::Error>(written)
        };
        let result = tokio::time::timeout(plan.wall, copy).await;
        let (written, error) = match result {
            Err(_) => (0, Some("took too long".to_string())),
            Ok(Err(e)) => (0, Some(e.to_string())),
            Ok(Ok(w)) => (w, None),
        };
        if error.is_some() {
            let _ = child.start_kill();
        }
        let status = child.wait().await;
        let diag = tokio::time::timeout(Duration::from_secs(1), diag).await.ok().and_then(Result::ok).unwrap_or_default();
        let ok = error.is_none() && written > 0 && status.as_ref().is_ok_and(|s| s.success());
        if !ok {
            let why = error.unwrap_or_else(|| match &status {
                Ok(s) if s.code().is_none() => "ffmpeg killed by a signal (memory or CPU limit, or a crash)".to_string(),
                Ok(s) => format!("ffmpeg exit {}: {}", s.code().unwrap_or(-1), diag.lines().next().unwrap_or("")),
                Err(e) => e.to_string(),
            });
            tracing::warn!(error = %why, secs = started.elapsed().as_secs(), "Video conversion failed");
            self.tx.send_modify(|p| p.end = Some(Err(why)));
            return;
        }
        if let Err(e) = out.sync_all().await {
            tracing::warn!(error = %e, "Video conversion could not be saved");
            return;
        }
        drop(out);
        // Renamed while no new reader can look for the job: one finds
        // either the job (and its .part) or the finished file.
        {
            let mut jobs = t.jobs.lock().unwrap_or_else(|e| e.into_inner());
            if let Err(e) = std::fs::rename(&self.part, &self.done) {
                drop(jobs);
                tracing::warn!(error = %e, "Video conversion could not be saved");
                return;
            }
            jobs.remove(&self.done);
        }
        self.finished = true;
        self.tx.send_modify(|p| p.end = Some(Ok(())));
        tracing::info!(
            secs = started.elapsed().as_secs_f32(),
            bytes = written,
            copied = matches!(plan.video, VideoPlan::Copy),
            original_plays = plan.browsers_play,
            "Video converted for the browser"
        );
        drop(_turn);
        drop(source);
        // Within the user's limit (nothing kept with a limit of 0).
        let done = self.done.clone();
        let _ = tokio::task::spawn_blocking(move || {
            if t.cache_bytes == 0 {
                let _ = std::fs::remove_file(&done);
            } else if let Some(dir) = done.parent() {
                t.trim(dir, Some(&done));
            }
        })
        .await;
    }
}

/// The per-user maintenance (`crate::body_cache`'s loop): old videos,
/// leftovers of conversions, the size limit.
pub async fn maintain(data_dir: &Path, user_hash: &str) {
    let Some(t) = global() else { return };
    let Some(dir) = user_dir(data_dir, user_hash).filter(|d| d.is_dir()) else { return };
    let _ = tokio::task::spawn_blocking(move || t.trim(&dir, None)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stream(codec: &str, pix: &str, w: u32, h: u32, trc: &str) -> VideoStream {
        VideoStream { index: 0, codec: codec.into(), pix_fmt: pix.into(), width: w, height: h, transfer: trc.into(), ..Default::default() }
    }

    fn probe_of(v: VideoStream, audio: Option<&str>, duration: Option<f64>) -> Probe {
        Probe { video: Some(v), audio: audio.map(|c| AudioStream { index: 1, codec: c.into() }), duration }
    }

    #[test]
    fn ffmpeg_stays_within_the_worker_memory_on_two_threads() {
        // Three or four threads made x264 fail to allocate under 1 GB.
        assert!((1..=2).contains(&threads()));
    }

    #[test]
    fn ffprobe_json_is_read() {
        let json = br#"{"programs":[],"streams":[
            {"index":0,"codec_name":"mjpeg","codec_type":"video","width":64,"height":64,"pix_fmt":"yuvj420p","disposition":{"attached_pic":1}},
            {"index":1,"codec_name":"hevc","codec_type":"video","width":1920,"height":1080,"pix_fmt":"yuv420p10le","color_space":"bt2020nc","color_transfer":"arib-std-b67","color_primaries":"bt2020","disposition":{"attached_pic":0}},
            {"index":2,"codec_name":"aac","codec_type":"audio"}],
            "format":{"duration":"12.500000"}}"#;
        let p = parse_probe(json).unwrap();
        let v = p.video.as_ref().unwrap();
        assert_eq!((v.index, v.codec.as_str(), v.width, v.transfer.as_str(), v.matrix.as_str()), (1, "hevc", 1920, "arib-std-b67", "bt2020nc"));
        assert_eq!(p.audio, Some(AudioStream { index: 2, codec: "aac".into() }));
        assert_eq!(p.duration, Some(12.5));
        assert!(v.hdr() && !v.eight_bit_420() && !v.browsers_play());
        assert!(parse_probe(b"not json").is_none());
    }

    #[test]
    fn what_browsers_play_is_copied_and_the_rest_encoded() {
        // H.264 8-bit SDR 1080p with AAC: copied whole.
        let p = plan(&probe_of(stream("h264", "yuv420p", 1920, 1080, "bt709"), Some("aac"), Some(10.0))).unwrap();
        assert_eq!((p.video.clone(), p.audio, p.browsers_play), (VideoPlan::Copy, AudioPlan::Copy, true));
        // Upright 1080x1920 too.
        assert_eq!(plan(&probe_of(stream("h264", "yuvj420p", 1080, 1920, ""), None, None)).unwrap().video, VideoPlan::Copy);
        // HEVC Main 10 HLG: encoded and tone mapped; Opus becomes AAC.
        let p = plan(&probe_of(stream("hevc", "yuv420p10le", 3840, 2160, "arib-std-b67"), Some("opus"), Some(10.0))).unwrap();
        let VideoPlan::Encode { filter, hdr } = &p.video else { panic!("encoded") };
        assert!(*hdr && filter.contains("tin=arib-std-b67") && filter.contains("tonemap=tonemap=hable") && filter.ends_with("format=yuv420p"));
        assert_eq!((p.audio, p.browsers_play), (AudioPlan::Aac, false));
        // PQ, 10-bit H.264, 4K H.264, HEVC 8-bit SDR: encoded; only PQ tone mapped.
        for (v, tone) in [
            (stream("hevc", "yuv420p10le", 1920, 1080, "smpte2084"), true),
            (stream("h264", "yuv420p10le", 1920, 1080, "bt709"), false),
            (stream("h264", "yuv420p", 3840, 2160, "bt709"), false),
            (stream("hevc", "yuv420p", 1280, 720, ""), false),
            (stream("h264", "yuv422p", 1280, 720, ""), false),
        ] {
            let VideoPlan::Encode { hdr, .. } = plan(&probe_of(v.clone(), None, None)).unwrap().video else { panic!("{v:?} encoded") };
            assert_eq!(hdr, tone, "{v:?}");
        }
        // VP9 8-bit plays in browsers, but goes into the MP4 as H.264.
        let p = plan(&probe_of(stream("vp9", "yuv420p", 1280, 720, ""), None, None)).unwrap();
        assert!(p.browsers_play && matches!(p.video, VideoPlan::Encode { .. }));
    }

    #[test]
    fn no_picture_and_too_long_are_refused() {
        assert_eq!(plan(&Probe::default()), Err(Refusal::NoVideo));
        assert_eq!(plan(&probe_of(stream("h264", "yuv420p", 0, 0, ""), None, None)), Err(Refusal::NoVideo));
        assert_eq!(plan(&probe_of(stream("h264", "yuv420p", 640, 480, ""), None, Some(MAX_SECONDS + 1.0))), Err(Refusal::TooLong));
        assert_eq!(wall_time(Some(10.0)), Duration::from_secs(150));
        assert_eq!(wall_time(None), Duration::from_secs(3600));
    }

    #[test]
    fn ffmpeg_reads_only_the_file_and_writes_a_fragmented_mp4_to_stdout() {
        let p = plan(&probe_of(stream("hevc", "yuv420p10le", 1920, 1080, "smpte2084"), Some("aac"), Some(5.0))).unwrap();
        let args: Vec<String> = ffmpeg_args(Path::new("/data/u/clip.mov"), &p, 2).iter().map(|a| a.to_string_lossy().into_owned()).collect();
        let joined = args.join(" ");
        assert!(joined.contains("-protocol_whitelist file -format_whitelist mov,matroska -i file:/data/u/clip.mov"), "{joined}");
        assert!(joined.contains("-c:v libx264") && joined.contains("-color_trc bt709") && joined.contains("-c:a copy"));
        assert!(joined.ends_with("-movflags frag_keyframe+empty_moov+default_base_moof -f mp4 pipe:1"));
    }

    #[test]
    fn keys_are_hex_digests() {
        let k = content_key(b"video");
        assert!(valid_key(&k));
        assert!(!valid_key("../../etc") && !valid_key(&k.to_uppercase()) && !valid_key(&k[1..]));
    }

    /// The tools on this machine with what the conversion needs, if any.
    fn local_tools() -> Option<Tools> {
        let ffmpeg = video::on_path("ffmpeg")?;
        let ffprobe = video::on_path("ffprobe")?;
        let t = Tools::check(&ffmpeg, &ffprobe);
        if t.is_none() {
            eprintln!("skipped: this ffmpeg has no libx264 or zscale");
        }
        t
    }

    /// A 10-bit HEVC clip tagged HLG if this ffmpeg has x265, else a 10-bit
    /// H.264 one tagged HLG (both need encoding and tone mapping).
    fn hdr_clip(dir: &Path, seconds: u32) -> Option<PathBuf> {
        let ffmpeg = video::on_path("ffmpeg")?;
        let path = dir.join("hdr.mov");
        let tags = ["-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc"];
        let make = |codec: &[&str]| {
            std::process::Command::new(&ffmpeg)
                .args(["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", &format!("testsrc2=d={seconds}:s=640x360:r=25"), "-f", "lavfi", "-i", &format!("sine=d={seconds}")])
                .args(codec)
                .args(tags)
                .args(["-c:a", "aac", "-shortest"])
                .arg(&path)
                .status()
                .is_ok_and(|s| s.success())
        };
        (make(&["-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=error"])
            || make(&["-c:v", "libx264", "-pix_fmt", "yuv420p10le", "-profile:v", "high10"]))
        .then_some(path)
    }

    async fn collect(body: Body) -> Result<Vec<u8>, String> {
        use http_body_util::BodyExt;
        body.collect().await.map(|b| b.to_bytes().to_vec()).map_err(|e| e.to_string())
    }

    fn leak(t: Transcoder) -> &'static Transcoder {
        Box::leak(Box::new(t))
    }

    #[tokio::test]
    async fn a_video_is_streamed_while_converted_then_served_from_the_cache() {
        let Some(tools) = local_tools() else { return };
        let data = tempfile::TempDir::new().unwrap();
        let user = "a1b2c3d4e5f60718";
        std::fs::create_dir_all(data.path().join(user)).unwrap();
        let Some(clip) = hdr_clip(data.path(), 4) else {
            eprintln!("skipped: no 10-bit encoder");
            return;
        };
        let bytes = std::fs::read(&clip).unwrap();
        let key = content_key(&bytes);
        let t = leak(Transcoder::new(tools.clone(), 100 << 20));
        // Two at once: one conversion, two readers of it.
        let first = t.open(data.path(), user, &key, Input::Bytes(bytes.clone())).await.unwrap();
        let second = t.open(data.path(), user, &key, Input::File(clip.clone())).await.unwrap();
        let (Output::Live(a), Output::Live(b)) = (first, second) else { panic!("both live") };
        let (a, b) = tokio::join!(collect(a), collect(b));
        let (a, b) = (a.unwrap(), b.unwrap());
        assert_eq!(a, b);
        assert_eq!(&a[4..8], b"ftyp");
        // Finished: the cache file, the same bytes; no .part or .src left.
        let Output::Cached(path) = t.open(data.path(), user, &key, Input::Bytes(bytes)).await.unwrap() else { panic!("cached") };
        assert_eq!(std::fs::read(&path).unwrap(), a);
        let names: Vec<String> = std::fs::read_dir(path.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, [format!("{key}-{SETTINGS}.mp4")]);
        // What it is: H.264 8-bit 4:2:0, BT.709.
        let out = probe(&tools.ffprobe, &path).await.unwrap();
        let v = out.video.unwrap();
        assert_eq!((v.codec.as_str(), v.pix_fmt.as_str(), v.transfer.as_str()), ("h264", "yuv420p", "bt709"));
        assert_eq!(out.audio.map(|a| a.codec), Some("aac".to_string()));
    }

    #[tokio::test]
    async fn what_is_no_video_is_refused_and_nothing_is_left() {
        let Some(tools) = local_tools() else { return };
        let data = tempfile::TempDir::new().unwrap();
        let user = "0123456789abcdef";
        std::fs::create_dir_all(data.path().join(user)).unwrap();
        let t = leak(Transcoder::new(tools, 100 << 20));
        let junk = b"not a video at all".to_vec();
        assert!(matches!(t.open(data.path(), user, &content_key(&junk), Input::Bytes(junk)).await, Err(TranscodeError::Unreadable)));
        // A playlist named .mp4 pointing at another file: not followed.
        let list = data.path().join("list.mp4");
        std::fs::write(&list, "#EXTM3U\n#EXTINF:1,\n/etc/passwd\n#EXT-X-ENDLIST\n").unwrap();
        assert!(matches!(t.open(data.path(), user, &content_key(b"list"), Input::File(list)).await, Err(TranscodeError::Unreadable)));
        let left: Vec<_> = std::fs::read_dir(data.path().join(user).join(DIR)).unwrap().collect();
        assert!(left.is_empty(), "{left:?}");
        // Not a user, or a bad key: refused before anything is written.
        assert!(matches!(t.open(data.path(), "../x", &content_key(b"x"), Input::Bytes(vec![])).await, Err(TranscodeError::Failed(_))));
        assert!(matches!(t.open(data.path(), user, "abc", Input::Bytes(vec![])).await, Err(TranscodeError::Failed(_))));
    }

    #[tokio::test]
    async fn a_failed_conversion_leaves_no_file_marked_finished() {
        let Some(tools) = local_tools() else { return };
        let data = tempfile::TempDir::new().unwrap();
        let user = "fedcba9876543210";
        std::fs::create_dir_all(data.path().join(user)).unwrap();
        let Some(clip) = hdr_clip(data.path(), 2) else { return };
        // Half the file: ffprobe still reads its header (MP4 index first
        // with faststart is not given, so cut a Matroska instead).
        let mkv = data.path().join("clip.mkv");
        let ok = std::process::Command::new(video::on_path("ffmpeg").unwrap())
            .args(["-nostdin", "-v", "error", "-y", "-i"])
            .arg(&clip)
            .args(["-c", "copy"])
            .arg(&mkv)
            .status()
            .is_ok_and(|s| s.success());
        assert!(ok);
        let mut bytes = std::fs::read(&mkv).unwrap();
        // Garbage after the first quarter: decoding fails part way (or
        // gives up early); either way no finished file unless ffmpeg ended well.
        let cut = bytes.len() / 4;
        for b in &mut bytes[cut..] {
            *b = 0x5a;
        }
        let t = leak(Transcoder::new(tools, 100 << 20));
        let key = content_key(&bytes);
        match t.open(data.path(), user, &key, Input::Bytes(bytes)).await {
            Ok(Output::Live(body)) => {
                let _ = collect(body).await;
            }
            Ok(Output::Cached(_)) => panic!("nothing was cached"),
            Err(_) => {}
        }
        // Nothing half-made left, whatever ffmpeg made of it.
        let dir = data.path().join(user).join(DIR);
        for e in std::fs::read_dir(&dir).unwrap() {
            let name = e.unwrap().file_name().to_string_lossy().into_owned();
            assert!(!name.ends_with(".part") && !name.ends_with(".src"), "{name}");
        }
    }

    #[test]
    fn the_cache_keeps_to_its_limit_and_removes_leftovers() {
        let data = tempfile::TempDir::new().unwrap();
        let user = "00112233445566ff";
        let dir = data.path().join(user).join(DIR);
        std::fs::create_dir_all(&dir).unwrap();
        let t = Transcoder::new(Tools { ffmpeg: "/x".into(), ffprobe: "/y".into() }, 25);
        let old = SystemTime::now() - Duration::from_secs(3600);
        let write = |name: &str, len: usize, at: SystemTime| {
            let p = dir.join(name);
            std::fs::write(&p, vec![0u8; len]).unwrap();
            std::fs::File::options().append(true).open(&p).unwrap().set_modified(at).unwrap();
            p
        };
        let a = write("a-v1.mp4", 10, old);
        let b = write("b-v1.mp4", 10, SystemTime::now());
        let c = write("c-v1.mp4", 10, SystemTime::now());
        let ancient = write("d-v1.mp4", 1, SystemTime::now() - MAX_AGE - Duration::from_secs(60));
        let stale = write("e-v1.1234.part", 5, SystemTime::now() - STALE - Duration::from_secs(60));
        let fresh = write("f-v1.1234.part", 5, SystemTime::now());
        t.trim(&dir, Some(&c));
        assert!(!a.exists() && b.exists() && c.exists(), "the least recently viewed went");
        assert!(!ancient.exists() && !stale.exists() && fresh.exists());
    }
}
