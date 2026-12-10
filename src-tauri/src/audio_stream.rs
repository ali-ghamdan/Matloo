use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use futures_util::StreamExt;
use reqwest::header::{CONTENT_LENGTH, CONTENT_RANGE, RANGE, USER_AGENT};
use serde::Serialize;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;

pub const AUDIO_STREAM_TIME_EVENT: &str = "audio-stream-time";
pub const AUDIO_STREAM_STATE_EVENT: &str = "audio-stream-state";
const STREAM_CACHE_FILENAME: &str = "active_audio_stream.tmp";
const PRE_SYNC_MARGIN_BYTES: u64 = 4 * 1024;
const HEADER_PROBE_BYTES: u64 = 32 * 1024;
const STREAM_CHANNEL_CAPACITY: usize = 32;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStreamTimePayload {
    pub position_ms: u64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStreamStatePayload {
    pub state: String,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct Mp3SeekIndex {
    pub total_bytes: u64,
    pub id3_end: u64,
    pub bitrate_bps: u64,
    pub duration_ms: u64,
    pub xing_toc: Option<[u8; 100]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SeekPlan {
    pub fetch_byte: u64,
    pub actual_fetch_ms: u64,
}

#[derive(Default)]
struct ActiveCacheMeta {
    url: String,
    total_bytes: u64,
    cached_start_byte: u64,
    cached_end_byte: u64,
    cache_path: Option<PathBuf>,
    seek_index: Option<Mp3SeekIndex>,
}

#[derive(Default)]
struct StreamController {
    generation: u64,
    cancel: Option<CancellationToken>,
    paused: Arc<AtomicBool>,
    duration_ms: u64,
    cache: ActiveCacheMeta,
}

#[derive(Default)]
pub struct AudioStreamState(Mutex<StreamController>);

impl Drop for AudioStreamState {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(token) = guard.cancel.take() {
                token.cancel();
            }
            if let Some(ref path) = guard.cache.cache_path {
                let _ = fs::remove_file(path);
            }
        }
    }
}

struct ChunkedStreamReader {
    rx: Mutex<Receiver<Vec<u8>>>,
    current: Vec<u8>,
    offset: usize,
    eof: bool,
}

impl ChunkedStreamReader {
    fn new(rx: Receiver<Vec<u8>>) -> Self {
        Self {
            rx: Mutex::new(rx),
            current: Vec::new(),
            offset: 0,
            eof: false,
        }
    }
}

impl Read for ChunkedStreamReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.eof || buf.is_empty() {
            return Ok(0);
        }
        while self.offset >= self.current.len() {
            let Ok(rx) = self.rx.lock() else {
                return Err(io::Error::other("Stream receiver lock poisoned"));
            };
            match rx.recv() {
                Ok(chunk) if chunk.is_empty() => continue,
                Ok(chunk) => {
                    self.current = chunk;
                    self.offset = 0;
                }
                Err(_) => {
                    self.eof = true;
                    return Ok(0);
                }
            }
        }
        let available = &self.current[self.offset..];
        let n = available.len().min(buf.len());
        buf[..n].copy_from_slice(&available[..n]);
        self.offset += n;
        Ok(n)
    }
}

impl Seek for ChunkedStreamReader {
    fn seek(&mut self, _pos: SeekFrom) -> io::Result<u64> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Chunked HTTP stream is not seekable",
        ))
    }
}

impl MediaSource for ChunkedStreamReader {
    fn is_seekable(&self) -> bool {
        false
    }

    fn byte_len(&self) -> Option<u64> {
        None
    }
}

pub(crate) fn parse_id3v2_size(buf: &[u8]) -> u64 {
    if buf.len() < 10 || &buf[..3] != b"ID3" {
        return 0;
    }
    let flags = buf[5];
    let footer = if (flags & 0x10) != 0 { 10u64 } else { 0u64 };
    let b0 = u64::from(buf[6] & 0x7f);
    let b1 = u64::from(buf[7] & 0x7f);
    let b2 = u64::from(buf[8] & 0x7f);
    let b3 = u64::from(buf[9] & 0x7f);
    let size = (b0 << 21) | (b1 << 14) | (b2 << 7) | b3;
    10 + size + footer
}

fn mpeg_bitrate_kbps(version_bits: u8, bitrate_idx: usize) -> u64 {
    const V1_L3: [u64; 16] = [
        0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
    ];
    const V2_L3: [u64; 16] = [
        0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
    ];
    if bitrate_idx >= 16 {
        return 0;
    }
    if version_bits == 3 {
        V1_L3[bitrate_idx]
    } else {
        V2_L3[bitrate_idx]
    }
}

fn mpeg_sample_rate(version_bits: u8, sr_idx: usize) -> u64 {
    const V1: [u64; 4] = [44_100, 48_000, 32_000, 0];
    const V2: [u64; 4] = [22_050, 24_000, 16_000, 0];
    const V25: [u64; 4] = [11_025, 12_000, 8_000, 0];
    if sr_idx >= 4 {
        return 0;
    }
    match version_bits {
        3 => V1[sr_idx],
        2 => V2[sr_idx],
        0 => V25[sr_idx],
        _ => 0,
    }
}

fn parse_xing_header(frame: &[u8], version_bits: u8, channel_mode: u8) -> (Option<[u8; 100]>, Option<u64>) {
    let side_info_len = match (version_bits, channel_mode) {
        (3, 3) => 17usize,
        (3, _) => 32usize,
        (_, 3) => 9usize,
        _ => 17usize,
    };
    let xing_off = 4 + side_info_len;
    if frame.len() < xing_off + 8 {
        return (None, None);
    }
    let tag = &frame[xing_off..xing_off + 4];
    if tag != b"Xing" {
        return (None, None);
    }
    let flags = u32::from_be_bytes([
        frame[xing_off + 4],
        frame[xing_off + 5],
        frame[xing_off + 6],
        frame[xing_off + 7],
    ]);
    let mut cursor = xing_off + 8;
    let frames = if (flags & 0x01) != 0 && frame.len() >= cursor + 4 {
        let f = u32::from_be_bytes([
            frame[cursor],
            frame[cursor + 1],
            frame[cursor + 2],
            frame[cursor + 3],
        ]);
        cursor += 4;
        Some(u64::from(f))
    } else {
        None
    };
    if (flags & 0x02) != 0 {
        cursor += 4;
    }
    let toc = if (flags & 0x04) != 0 && frame.len() >= cursor + 100 {
        let mut arr = [0u8; 100];
        arr.copy_from_slice(&frame[cursor..cursor + 100]);
        Some(arr)
    } else {
        None
    };
    (toc, frames)
}

pub(crate) fn parse_mp3_seek_index(
    audio_probe_bytes: &[u8],
    id3_end: u64,
    total_bytes: u64,
    fallback_duration_ms: u64,
) -> Mp3SeekIndex {
    let mut p = 0usize;
    let mut bitrates: Vec<u64> = Vec::with_capacity(12);
    let mut first_sr = 0u64;
    let mut first_ver = 3u8;
    let mut xing_toc: Option<[u8; 100]> = None;
    let mut xing_frames: Option<u64> = None;

    for _ in 0..12 {
        while p + 4 <= audio_probe_bytes.len()
            && !(audio_probe_bytes[p] == 0xff && (audio_probe_bytes[p + 1] & 0xe0) == 0xe0)
        {
            p += 1;
        }
        if p + 4 > audio_probe_bytes.len() {
            break;
        }
        let hdr = u32::from_be_bytes([
            audio_probe_bytes[p],
            audio_probe_bytes[p + 1],
            audio_probe_bytes[p + 2],
            audio_probe_bytes[p + 3],
        ]);
        let ver = ((hdr >> 19) & 3) as u8;
        let layer = (hdr >> 17) & 3;
        let br_idx = ((hdr >> 12) & 0xf) as usize;
        let sr_idx = ((hdr >> 10) & 3) as usize;
        let pad = ((hdr >> 9) & 1) as usize;
        let ch_mode = ((hdr >> 6) & 3) as u8;
        let br_kbps = mpeg_bitrate_kbps(ver, br_idx);
        let sr = mpeg_sample_rate(ver, sr_idx);
        if layer != 1 || br_kbps == 0 || sr == 0 {
            p += 1;
            continue;
        }
        let flen = if ver == 3 {
            144 * (br_kbps as usize) * 1000 / (sr as usize) + pad
        } else {
            72 * (br_kbps as usize) * 1000 / (sr as usize) + pad
        };
        if flen < 4 {
            p += 1;
            continue;
        }
        if bitrates.is_empty() {
            first_sr = sr;
            first_ver = ver;
            if p + flen <= audio_probe_bytes.len() {
                let (toc, frames) = parse_xing_header(&audio_probe_bytes[p..p + flen], ver, ch_mode);
                xing_toc = toc;
                xing_frames = frames;
            }
        }
        bitrates.push(br_kbps);
        p += flen;
    }

    let audio_bytes = total_bytes.saturating_sub(id3_end);
    let is_cbr = xing_toc.is_none()
        && !bitrates.is_empty()
        && bitrates.iter().all(|&b| b == bitrates[0]);
    let bitrate_bps = if is_cbr { bitrates[0] * 1000 } else { 0 };

    let duration_ms = if bitrate_bps > 0 && audio_bytes > 0 {
        audio_bytes.saturating_mul(8_000) / bitrate_bps
    } else if let Some(frames) = xing_frames
        && first_sr > 0
    {
        let samples_per_frame = if first_ver == 3 { 1152u64 } else { 576u64 };
        frames.saturating_mul(samples_per_frame).saturating_mul(1000) / first_sr
    } else {
        fallback_duration_ms
    };

    Mp3SeekIndex {
        total_bytes,
        id3_end,
        bitrate_bps,
        duration_ms,
        xing_toc,
    }
}

pub(crate) fn compute_seek_plan(
    index: &Mp3SeekIndex,
    start_ms: u64,
    fallback_duration_ms: u64,
) -> SeekPlan {
    if start_ms == 0 || index.total_bytes == 0 {
        return SeekPlan {
            fetch_byte: 0,
            actual_fetch_ms: 0,
        };
    }

    let audio_bytes = index.total_bytes.saturating_sub(index.id3_end);
    let effective_dur = if index.duration_ms > 0 {
        index.duration_ms
    } else {
        fallback_duration_ms
    };

    if index.bitrate_bps > 0 && index.xing_toc.is_none() {
        let exact_offset = ((start_ms as f64 / 1000.0) * (index.bitrate_bps as f64 / 8.0)) as u64;
        let exact_byte = index
            .id3_end
            .saturating_add(exact_offset)
            .min(index.total_bytes.saturating_sub(1));
        let fetch_byte = exact_byte
            .saturating_sub(PRE_SYNC_MARGIN_BYTES)
            .max(index.id3_end);
        let actual_fetch_ms = fetch_byte
            .saturating_sub(index.id3_end)
            .saturating_mul(8_000)
            / index.bitrate_bps;
        return SeekPlan {
            fetch_byte,
            actual_fetch_ms,
        };
    }

    if effective_dur == 0 || audio_bytes == 0 {
        return SeekPlan {
            fetch_byte: 0,
            actual_fetch_ms: 0,
        };
    }

    let exact_byte = if let Some(ref toc) = index.xing_toc {
        let pct = (start_ms as f64 / effective_dur as f64 * 100.0).clamp(0.0, 99.999);
        let idx = pct.floor() as usize;
        let frac = pct - (idx as f64);
        let a = f64::from(toc[idx]);
        let b = if idx + 1 < 100 {
            f64::from(toc[idx + 1])
        } else {
            256.0
        };
        let toc_pos = a + (b - a) * frac;
        index.id3_end + ((toc_pos / 256.0) * (audio_bytes as f64)) as u64
    } else {
        let ratio = (start_ms as f64 / effective_dur as f64).clamp(0.0, 0.995);
        index.id3_end + ((ratio * audio_bytes as f64) as u64)
    }
    .min(index.total_bytes.saturating_sub(1));

    let fetch_byte = exact_byte
        .saturating_sub(PRE_SYNC_MARGIN_BYTES)
        .max(index.id3_end);
    let actual_fetch_ms = ((fetch_byte.saturating_sub(index.id3_end) as f64 / audio_bytes as f64)
        * (effective_dur as f64)) as u64;

    SeekPlan {
        fetch_byte,
        actual_fetch_ms,
    }
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let (_, total_str) = header_val.split_once('/')?;
    total_str.trim().parse::<u64>().ok()
}

fn user_agent_header() -> String {
    format!("Matloo/{}", env!("CARGO_PKG_VERSION"))
}

fn format_network_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "انتهت مهلة الاتصال بخادم التلاوة. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى."
            .to_string()
    } else if err.is_connect() {
        "تعذر الاتصال بخادم التلاوة. يرجى التحقق من اتصال الإنترنت.".to_string()
    } else {
        "انقطع اتصال بث التلاوة أثناء التحميل. يرجى المحاولة مرة أخرى.".to_string()
    }
}

fn resolve_cache_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join(STREAM_CACHE_FILENAME))
}

fn remove_cache_file(cache: &mut ActiveCacheMeta) {
    if let Some(ref path) = cache.cache_path {
        let _ = fs::remove_file(path);
    }
    cache.url.clear();
    cache.total_bytes = 0;
    cache.cached_start_byte = 0;
    cache.cached_end_byte = 0;
    cache.cache_path = None;
    cache.seek_index = None;
}

fn emit_stream_state(
    app: &AppHandle,
    state: &str,
    position_ms: u64,
    duration_ms: u64,
    error: Option<String>,
) {
    let _ = app.emit(
        AUDIO_STREAM_STATE_EVENT,
        AudioStreamStatePayload {
            state: state.to_string(),
            position_ms,
            duration_ms,
            error,
        },
    );
}

fn emit_stream_time(app: &AppHandle, position_ms: u64, duration_ms: u64) {
    let _ = app.emit(
        AUDIO_STREAM_TIME_EVENT,
        AudioStreamTimePayload {
            position_ms,
            duration_ms,
        },
    );
}

fn send_chunk_checked(
    tx: &SyncSender<Vec<u8>>,
    token: &CancellationToken,
    mut chunk: Vec<u8>,
) -> bool {
    if token.is_cancelled() {
        return false;
    }
    loop {
        if token.is_cancelled() {
            return false;
        }
        match tx.try_send(chunk) {
            Ok(()) => return true,
            Err(mpsc::TrySendError::Full(returned)) => {
                chunk = returned;
                thread::sleep(Duration::from_millis(10));
            }
            Err(mpsc::TrySendError::Disconnected(_)) => return false,
        }
    }
}

fn resample_and_remix(
    samples: &[f32],
    src_channels: usize,
    src_rate: u32,
    dst_channels: usize,
    dst_rate: u32,
) -> Vec<f32> {
    if samples.is_empty() || src_channels == 0 || dst_channels == 0 {
        return Vec::new();
    }
    let src_frames = samples.len() / src_channels;
    if src_frames == 0 {
        return Vec::new();
    }

    let get_channel_sample = |frame_idx: usize, ch: usize| -> f32 {
        let base = frame_idx * src_channels;
        if ch < src_channels {
            samples[base + ch]
        } else {
            samples[base]
        }
    };

    if src_rate == dst_rate {
        let mut out = Vec::with_capacity(src_frames * dst_channels);
        for f in 0..src_frames {
            for ch in 0..dst_channels {
                out.push(get_channel_sample(f, ch));
            }
        }
        return out;
    }

    let dst_frames =
        ((src_frames as f64) * (dst_rate as f64) / (src_rate as f64)).round() as usize;
    let mut out = Vec::with_capacity(dst_frames * dst_channels);
    let step = src_rate as f64 / dst_rate as f64;
    for df in 0..dst_frames {
        let pos = df as f64 * step;
        let idx0 = (pos.floor() as usize).min(src_frames - 1);
        let idx1 = (idx0 + 1).min(src_frames - 1);
        let frac = (pos - idx0 as f64) as f32;
        for ch in 0..dst_channels {
            let s0 = get_channel_sample(idx0, ch);
            let s1 = get_channel_sample(idx1, ch);
            out.push(s0 + (s1 - s0) * frac);
        }
    }
    out
}

fn run_decode_and_playback(
    app: AppHandle,
    rx: Receiver<Vec<u8>>,
    token: CancellationToken,
    paused: Arc<AtomicBool>,
    start_ms: u64,
    actual_fetch_ms: u64,
    duration_ms: u64,
) {
    let reader = ChunkedStreamReader::new(rx);
    let mss = MediaSourceStream::new(Box::new(reader), Default::default());

    let mut hint = Hint::new();
    hint.with_extension("mp3");

    let probed = match symphonia::default::get_probe().format(
        &hint,
        mss,
        &FormatOptions {
            enable_gapless: true,
            ..Default::default()
        },
        &MetadataOptions::default(),
    ) {
        Ok(p) => p,
        Err(_) => {
            if !token.is_cancelled() {
                emit_stream_state(
                    &app,
                    "error",
                    start_ms,
                    duration_ms,
                    Some(
                        "تعذر قراءة صيغة البث الصوتي. يرجى المحاولة مرة أخرى أو اختيار قارئ آخر."
                            .to_string(),
                    ),
                );
            }
            return;
        }
    };

    let mut format = probed.format;
    let Some(track) = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != symphonia::core::codecs::CODEC_TYPE_NULL)
    else {
        if !token.is_cancelled() {
            emit_stream_state(
                &app,
                "error",
                start_ms,
                duration_ms,
                Some("لم يتم العثور على مسار صوتي صالح.".to_string()),
            );
        }
        return;
    };
    let track_id = track.id;

    let mut decoder = match symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
    {
        Ok(d) => d,
        Err(_) => {
            if !token.is_cancelled() {
                emit_stream_state(
                    &app,
                    "error",
                    start_ms,
                    duration_ms,
                    Some("تعذر تهيئة مشغّل الصوت لهذه التلاوة.".to_string()),
                );
            }
            return;
        }
    };

    let host = cpal::default_host();
    let Some(device) = host.default_output_device() else {
        emit_stream_state(
            &app,
            "error",
            start_ms,
            duration_ms,
            Some("لم يتم العثور على جهاز إخراج صوتي.".to_string()),
        );
        return;
    };
    let Ok(supported_config) = device.default_output_config() else {
        emit_stream_state(
            &app,
            "error",
            start_ms,
            duration_ms,
            Some("تعذر قراءة إعدادات جهاز الصوت.".to_string()),
        );
        return;
    };

    let dst_channels = supported_config.channels() as usize;
    let dst_rate = supported_config.sample_rate().0;
    let config: cpal::StreamConfig = supported_config.into();
    let preroll_ms = start_ms.saturating_sub(actual_fetch_ms);
    let mut skip_samples_remaining = ((preroll_ms as f64 / 1000.0)
        * f64::from(dst_rate)
        * (dst_channels as f64)) as usize;

    let ring_buf: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::new()));
    let played_frames = Arc::new(AtomicU64::new(0));

    let ring_cb = Arc::clone(&ring_buf);
    let paused_cb = Arc::clone(&paused);
    let played_cb = Arc::clone(&played_frames);

    let stream = match device.build_output_stream(
        &config,
        move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
            if paused_cb.load(Ordering::Relaxed) {
                data.fill(0.0);
                return;
            }
            let Ok(mut q) = ring_cb.lock() else {
                data.fill(0.0);
                return;
            };
            let mut written_samples = 0usize;
            for sample in data.iter_mut() {
                if let Some(val) = q.pop_front() {
                    *sample = val;
                    written_samples += 1;
                } else {
                    *sample = 0.0;
                }
            }
            if dst_channels > 0 && written_samples > 0 {
                played_cb.fetch_add((written_samples / dst_channels) as u64, Ordering::Relaxed);
            }
        },
        |err| {
            log::warn!("cpal audio stream error: {err}");
        },
        None,
    ) {
        Ok(s) => s,
        Err(_) => {
            emit_stream_state(
                &app,
                "error",
                start_ms,
                duration_ms,
                Some("تعذر فتح مخرج الصوت في الجهاز.".to_string()),
            );
            return;
        }
    };

    if stream.play().is_err() {
        emit_stream_state(
            &app,
            "error",
            start_ms,
            duration_ms,
            Some("تعذر بدء التشغيل على جهاز الصوت.".to_string()),
        );
        return;
    }

    let max_ring_samples = (dst_rate as usize) * dst_channels * 2;
    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    let mut started_playing_emitted = false;
    let mut last_time_emit = Instant::now();

    loop {
        if token.is_cancelled() {
            break;
        }

        if paused.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(25));
            continue;
        }

        let current_ring_len = ring_buf.lock().map(|q| q.len()).unwrap_or(0);
        if current_ring_len > max_ring_samples {
            if last_time_emit.elapsed() >= Duration::from_millis(40) {
                let elapsed_ms =
                    played_frames.load(Ordering::Relaxed) * 1000 / u64::from(dst_rate.max(1));
                emit_stream_time(&app, start_ms.saturating_add(elapsed_ms), duration_ms);
                last_time_emit = Instant::now();
            }
            thread::sleep(Duration::from_millis(20));
            continue;
        }

        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref err))
                if err.kind() == io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(_) => break,
        };

        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let buf = sample_buf.get_or_insert_with(|| {
                    SampleBuffer::<f32>::new(decoded.capacity() as u64, spec)
                });
                buf.copy_interleaved_ref(decoded);
                let src_channels = spec.channels.count();
                let src_rate = spec.rate;
                let resampled = resample_and_remix(
                    buf.samples(),
                    src_channels,
                    src_rate,
                    dst_channels,
                    dst_rate,
                );
                let slice_to_push = if skip_samples_remaining >= resampled.len() {
                    skip_samples_remaining -= resampled.len();
                    &[][..]
                } else if skip_samples_remaining > 0 {
                    let s = &resampled[skip_samples_remaining..];
                    skip_samples_remaining = 0;
                    s
                } else {
                    &resampled[..]
                };
                if !slice_to_push.is_empty()
                    && let Ok(mut q) = ring_buf.lock()
                {
                    q.extend(slice_to_push.iter().copied());
                }

                if !started_playing_emitted && !slice_to_push.is_empty() {
                    started_playing_emitted = true;
                    emit_stream_state(&app, "playing", start_ms, duration_ms, None);
                }

                if last_time_emit.elapsed() >= Duration::from_millis(40) {
                    let elapsed_ms =
                        played_frames.load(Ordering::Relaxed) * 1000 / u64::from(dst_rate.max(1));
                    emit_stream_time(&app, start_ms.saturating_add(elapsed_ms), duration_ms);
                    last_time_emit = Instant::now();
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        }
    }

    // Drain remaining queued audio unless cancelled.
    while !token.is_cancelled() {
        let rem = ring_buf.lock().map(|q| q.len()).unwrap_or(0);
        if rem == 0 {
            break;
        }
        if !paused.load(Ordering::Relaxed) && last_time_emit.elapsed() >= Duration::from_millis(40) {
            let elapsed_ms =
                played_frames.load(Ordering::Relaxed) * 1000 / u64::from(dst_rate.max(1));
            emit_stream_time(&app, start_ms.saturating_add(elapsed_ms), duration_ms);
            last_time_emit = Instant::now();
        }
        thread::sleep(Duration::from_millis(20));
    }

    drop(stream);
    if let Ok(mut q) = ring_buf.lock() {
        q.clear();
    }

    if !token.is_cancelled() {
        let elapsed_ms =
            played_frames.load(Ordering::Relaxed) * 1000 / u64::from(dst_rate.max(1));
        emit_stream_state(
            &app,
            "ended",
            start_ms.saturating_add(elapsed_ms),
            duration_ms,
            None,
        );
    }
}

async fn probe_mp3_seek_index(
    client: &reqwest::Client,
    url: &str,
    fallback_duration_ms: u64,
) -> Option<Mp3SeekIndex> {
    let resp = client
        .get(url)
        .header(USER_AGENT, user_agent_header())
        .header(RANGE, format!("bytes=0-{}", HEADER_PROBE_BYTES - 1))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let total_bytes = resp
        .headers()
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_range_total)
        .or_else(|| {
            resp.headers()
                .get(CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok())
        })
        .unwrap_or(0);
    let head_bytes = resp.bytes().await.ok()?;
    let id3_end = parse_id3v2_size(&head_bytes);
    if (id3_end as usize) < head_bytes.len() {
        let slice = &head_bytes[(id3_end as usize)..];
        return Some(parse_mp3_seek_index(slice, id3_end, total_bytes, fallback_duration_ms));
    }
    let resp2 = client
        .get(url)
        .header(USER_AGENT, user_agent_header())
        .header(RANGE, format!("bytes={id3_end}-{}", id3_end + 8191))
        .send()
        .await
        .ok()?;
    if !resp2.status().is_success() {
        return Some(Mp3SeekIndex {
            total_bytes,
            id3_end,
            bitrate_bps: 0,
            duration_ms: fallback_duration_ms,
            xing_toc: None,
        });
    }
    let audio_bytes = resp2.bytes().await.ok()?;
    Some(parse_mp3_seek_index(
        &audio_bytes,
        id3_end,
        total_bytes,
        fallback_duration_ms,
    ))
}

#[tauri::command]
pub async fn audio_stream_play(
    url: String,
    start_ms: u64,
    duration_ms: Option<u64>,
    app: AppHandle,
    state: State<'_, AudioStreamState>,
) -> Result<(), AppError> {
    let est_duration_ms = duration_ms.unwrap_or(0);
    let cache_path = resolve_cache_path(&app)?;
    let token = CancellationToken::new();

    let (generation, paused, existing_index, cached_hit) = {
        let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        if let Some(prev) = guard.cancel.take() {
            prev.cancel();
        }
        guard.generation += 1;
        guard.paused = Arc::new(AtomicBool::new(false));
        guard.duration_ms = est_duration_ms;
        guard.cancel = Some(token.clone());

        let same_url = guard.cache.url == url && guard.cache.total_bytes > 0;
        let idx = if same_url {
            guard.cache.seek_index.clone()
        } else {
            remove_cache_file(&mut guard.cache);
            None
        };
        let hit = if let Some(ref seek_idx) = idx {
            let plan = compute_seek_plan(seek_idx, start_ms, est_duration_ms);
            if plan.fetch_byte >= guard.cache.cached_start_byte
                && plan.fetch_byte < guard.cache.cached_end_byte
            {
                Some((
                    plan,
                    guard.cache.cached_start_byte,
                    guard.cache.cached_end_byte,
                    guard.cache.total_bytes,
                ))
            } else {
                None
            }
        } else {
            None
        };

        (guard.generation, Arc::clone(&guard.paused), idx, hit)
    };

    emit_stream_state(&app, "loading", start_ms, est_duration_ms, None);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| AppError::Network("تعذر تهيئة اتصال الشبكة لتشغيل التلاوة.".to_string()))?;

    let (seek_index, resolved_plan) = if let Some((plan, _, _, _)) = cached_hit {
        (existing_index, plan)
    } else if let Some(idx) = existing_index {
        let plan = compute_seek_plan(&idx, start_ms, est_duration_ms);
        (Some(idx), plan)
    } else if let Some(idx) = probe_mp3_seek_index(&client, &url, est_duration_ms).await {
        let plan = compute_seek_plan(&idx, start_ms, est_duration_ms);
        (Some(idx), plan)
    } else {
        (
            None,
            SeekPlan {
                fetch_byte: 0,
                actual_fetch_ms: start_ms,
            },
        )
    };

    if token.is_cancelled() {
        return Ok(());
    }

    let effective_duration_ms = seek_index
        .as_ref()
        .map(|i| i.duration_ms)
        .filter(|&d| d > 0)
        .unwrap_or(est_duration_ms);

    let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(STREAM_CHANNEL_CAPACITY);
    let app_decode = app.clone();
    let token_decode = token.clone();
    let actual_fetch_ms = resolved_plan.actual_fetch_ms;
    thread::spawn(move || {
        run_decode_and_playback(
            app_decode,
            rx,
            token_decode,
            paused,
            start_ms,
            actual_fetch_ms,
            effective_duration_ms,
        );
    });

    let app_net = app.clone();
    tauri::async_runtime::spawn(async move {
        // 1. If the requested byte offset is already cached on disk for the active surah, feed from disk first.
        let mut known_total_bytes = seek_index.as_ref().map(|i| i.total_bytes).unwrap_or(0);
        let mut next_remote_byte = resolved_plan.fetch_byte;
        let writing_from_start;

        if let Some((plan, c_start, c_end, total)) = cached_hit {
            known_total_bytes = total;
            next_remote_byte = c_end;
            writing_from_start = c_start;
            if let Ok(mut f) = File::open(&cache_path)
                && f.seek(SeekFrom::Start(plan.fetch_byte - c_start)).is_ok()
            {
                let mut buf = vec![0u8; 32 * 1024];
                loop {
                    if token.is_cancelled() {
                        return;
                    }
                    match f.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            if !send_chunk_checked(&tx, &token, buf[..n].to_vec()) {
                                return;
                            }
                        }
                        Err(_) => break,
                    }
                }
            }
            if next_remote_byte >= known_total_bytes {
                return;
            }
        } else {
            writing_from_start = next_remote_byte;
            let _ = fs::remove_file(&cache_path);
        }

        let mut req = client.get(&url).header(USER_AGENT, user_agent_header());
        if next_remote_byte > 0 {
            req = req.header(RANGE, format!("bytes={next_remote_byte}-"));
        }

        let resp = match req.send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                if !token.is_cancelled() {
                    token.cancel();
                    emit_stream_state(
                        &app_net,
                        "error",
                        start_ms,
                        effective_duration_ms,
                        Some(format!(
                            "تعذر تحميل التلاوة من الخادم (رمز {}).",
                            r.status().as_u16()
                        )),
                    );
                }
                return;
            }
            Err(err) => {
                if !token.is_cancelled() {
                    token.cancel();
                    emit_stream_state(&app_net, "error", start_ms, effective_duration_ms, Some(format_network_error(&err)));
                }
                return;
            }
        };

        if known_total_bytes == 0 {
            if let Some(cr) = resp
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(parse_content_range_total)
            {
                known_total_bytes = cr;
            } else if let Some(cl) = resp
                .headers()
                .get(CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok())
            {
                known_total_bytes = next_remote_byte + cl;
            }
        }

        let mut cache_file = if cached_hit.is_some() {
            OpenOptions::new().create(true).append(true).open(&cache_path).ok()
        } else {
            OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&cache_path)
                .ok()
        };

        {
            let state_ref = app_net.state::<AudioStreamState>();
            if let Ok(mut guard) = state_ref.0.lock()
                && guard.generation == generation
            {
                guard.cache.url = url.clone();
                guard.cache.total_bytes = known_total_bytes;
                guard.cache.cached_start_byte = writing_from_start;
                guard.cache.cached_end_byte = next_remote_byte;
                guard.cache.cache_path = Some(cache_path.clone());
                guard.cache.seek_index = seek_index;
            }
        }

        let mut stream = resp.bytes_stream();
        while let Some(item) = stream.next().await {
            if token.is_cancelled() {
                break;
            }
            match item {
                Ok(bytes) => {
                    if let Some(ref mut f) = cache_file
                        && f.write_all(&bytes).is_ok()
                    {
                        let state_ref = app_net.state::<AudioStreamState>();
                        if let Ok(mut guard) = state_ref.0.lock()
                            && guard.generation == generation
                        {
                            guard.cache.cached_end_byte += bytes.len() as u64;
                        }
                    }
                    if !send_chunk_checked(&tx, &token, bytes.to_vec()) {
                        break;
                    }
                }
                Err(err) => {
                    if !token.is_cancelled() {
                        token.cancel();
                        emit_stream_state(
                            &app_net,
                            "error",
                            start_ms,
                            effective_duration_ms,
                            Some(format_network_error(&err)),
                        );
                    }
                    break;
                }
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn audio_stream_pause(state: State<'_, AudioStreamState>) -> Result<(), AppError> {
    let guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    guard.paused.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn audio_stream_resume(state: State<'_, AudioStreamState>) -> Result<(), AppError> {
    let guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    guard.paused.store(false, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn audio_stream_stop(state: State<'_, AudioStreamState>) -> Result<(), AppError> {
    let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    guard.generation += 1;
    if let Some(token) = guard.cancel.take() {
        token.cancel();
    }
    guard.paused.store(false, Ordering::Relaxed);
    guard.duration_ms = 0;
    remove_cache_file(&mut guard.cache);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_id3v2_size_reads_syncsafe_header() {
        let mut buf = [0u8; 16];
        buf[..3].copy_from_slice(b"ID3");
        buf[6..10].copy_from_slice(&[0x00, 0x01, 0x10, 0x05]);
        assert_eq!(parse_id3v2_size(&buf), 10 + ((1 << 14) | (0x10 << 7) | 5));
    }

    #[test]
    fn parse_mp3_seek_index_detects_cbr_128kbps_and_exact_seek() {
        // Build 4 valid MPEG1 Layer3 128kbps 44100Hz frames (417 bytes each, header 0xFFFB9000)
        let mut data = vec![0u8; 417 * 4];
        for i in 0..4 {
            let off = i * 417;
            data[off] = 0xff;
            data[off + 1] = 0xfb;
            data[off + 2] = 0x90;
            data[off + 3] = 0x00;
        }
        let total_bytes = 9_003 + 108_498_024;
        let idx = parse_mp3_seek_index(&data, 9_003, total_bytes, 6_976_000);
        assert_eq!(idx.bitrate_bps, 128_000);
        assert_eq!(idx.duration_ms, 6_781_126);

        let plan = compute_seek_plan(&idx, 5_729_140, 6_976_000);
        let expected_exact = 9_003 + (5_729_140u64 * 16);
        assert_eq!(plan.fetch_byte, expected_exact - PRE_SYNC_MARGIN_BYTES);
        assert!(plan.actual_fetch_ms <= 5_729_140);
        assert!(5_729_140 - plan.actual_fetch_ms <= 300);
    }
}
