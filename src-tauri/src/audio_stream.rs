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
const PRE_SYNC_MARGIN_BYTES: u64 = 16 * 1024;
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

#[derive(Default)]
struct ActiveCacheMeta {
    url: String,
    total_bytes: u64,
    cached_start_byte: u64,
    cached_end_byte: u64,
    cache_path: Option<PathBuf>,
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

pub(crate) fn compute_start_byte(
    start_ms: u64,
    duration_ms: u64,
    total_bytes: u64,
) -> u64 {
    if start_ms == 0 || duration_ms == 0 || total_bytes == 0 {
        return 0;
    }
    let ratio = (start_ms as f64 / duration_ms as f64).clamp(0.0, 0.995);
    let raw = (ratio * total_bytes as f64) as u64;
    raw.saturating_sub(PRE_SYNC_MARGIN_BYTES)
        .min(total_bytes.saturating_sub(1))
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let (_, total_str) = header_val.split_once('/')?;
    total_str.trim().parse::<u64>().ok()
}

fn user_agent_header() -> String {
    format!("Matloo/{}", env!("CARGO_PKG_VERSION"))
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
        Err(err) => {
            if !token.is_cancelled() {
                emit_stream_state(
                    &app,
                    "error",
                    start_ms,
                    duration_ms,
                    Some(format!("تعذر فك ترميز البث الصوتي: {err}")),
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
        Err(err) => {
            if !token.is_cancelled() {
                emit_stream_state(
                    &app,
                    "error",
                    start_ms,
                    duration_ms,
                    Some(format!("تعذر تهيئة مفكك الترميز: {err}")),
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
        Err(err) => {
            emit_stream_state(
                &app,
                "error",
                start_ms,
                duration_ms,
                Some(format!("تعذر تشغيل مخرج الصوت: {err}")),
            );
            return;
        }
    };

    if let Err(err) = stream.play() {
        emit_stream_state(
            &app,
            "error",
            start_ms,
            duration_ms,
            Some(format!("تعذر بدء البث الصوتي: {err}")),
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
                if !resampled.is_empty()
                    && let Ok(mut q) = ring_buf.lock()
                {
                    q.extend(resampled);
                }

                if !started_playing_emitted {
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

    let (generation, paused, cached_hit) = {
        let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        if let Some(prev) = guard.cancel.take() {
            prev.cancel();
        }
        guard.generation += 1;
        guard.paused = Arc::new(AtomicBool::new(false));
        guard.duration_ms = est_duration_ms;
        guard.cancel = Some(token.clone());

        let same_url = guard.cache.url == url && guard.cache.total_bytes > 0;
        let hit = if same_url {
            let target_byte =
                compute_start_byte(start_ms, est_duration_ms, guard.cache.total_bytes);
            if target_byte >= guard.cache.cached_start_byte
                && target_byte < guard.cache.cached_end_byte
            {
                Some((
                    target_byte,
                    guard.cache.cached_start_byte,
                    guard.cache.cached_end_byte,
                    guard.cache.total_bytes,
                ))
            } else {
                None
            }
        } else {
            remove_cache_file(&mut guard.cache);
            None
        };

        (guard.generation, Arc::clone(&guard.paused), hit)
    };

    emit_stream_state(&app, "loading", start_ms, est_duration_ms, None);

    let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(STREAM_CHANNEL_CAPACITY);
    let app_decode = app.clone();
    let token_decode = token.clone();
    thread::spawn(move || {
        run_decode_and_playback(
            app_decode,
            rx,
            token_decode,
            paused,
            start_ms,
            est_duration_ms,
        );
    });

    let app_net = app.clone();
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder().build() {
            Ok(c) => c,
            Err(err) => {
                if !token.is_cancelled() {
                    emit_stream_state(&app_net, "error", start_ms, est_duration_ms, Some(err.to_string()));
                }
                return;
            }
        };

        // 1. If the requested byte offset is already cached on disk for the active surah, feed from disk first.
        let mut next_remote_byte = 0u64;
        let mut known_total_bytes = 0u64;
        let writing_from_start;

        if let Some((target_byte, c_start, c_end, total)) = cached_hit {
            known_total_bytes = total;
            next_remote_byte = c_end;
            writing_from_start = c_start;
            if let Ok(mut f) = File::open(&cache_path)
                && f.seek(SeekFrom::Start(target_byte - c_start)).is_ok()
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
            if start_ms > 0
                && est_duration_ms > 0
                && let Ok(head_resp) = client
                    .head(&url)
                    .header(USER_AGENT, user_agent_header())
                    .send()
                    .await
                && let Some(len) = head_resp
                    .headers()
                    .get(CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
            {
                known_total_bytes = len;
                next_remote_byte = compute_start_byte(start_ms, est_duration_ms, len);
            }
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
                    emit_stream_state(
                        &app_net,
                        "error",
                        start_ms,
                        est_duration_ms,
                        Some(format!("تعذر بث التلاوة (HTTP {})", r.status())),
                    );
                }
                return;
            }
            Err(err) => {
                if !token.is_cancelled() {
                    emit_stream_state(&app_net, "error", start_ms, est_duration_ms, Some(err.to_string()));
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
                        emit_stream_state(
                            &app_net,
                            "error",
                            start_ms,
                            est_duration_ms,
                            Some(err.to_string()),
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
    fn compute_start_byte_estimates_offset_with_margin() {
        assert_eq!(compute_start_byte(0, 100_000, 1_000_000), 0);
        let offset = compute_start_byte(50_000, 100_000, 1_000_000);
        assert_eq!(offset, 500_000 - PRE_SYNC_MARGIN_BYTES);
    }
}
