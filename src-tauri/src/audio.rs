use anyhow::{anyhow, Context, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use hound::{SampleFormat, WavSpec, WavWriter};
use std::io::Cursor;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const TARGET_SAMPLE_RATE: u32 = 16_000;
const MAX_RECORDING_SECONDS: usize = 600; // 10 minutes max buffer
const VAD_FRAME_MS: usize = 20;
const VAD_RMS_THRESHOLD: f32 = 0.012;
const VAD_MIN_SPEECH_FRAMES: usize = 4; // >= 80ms of speech
const VAD_PADDING_MS: usize = 220;

pub struct RecordingResult {
    pub wav_bytes: Vec<u8>,
    pub has_speech: bool,
}

struct RecordingSession {
    stop_tx: mpsc::Sender<Option<bool>>,
    done_rx: mpsc::Receiver<Result<RecordingResult>>,
}

#[derive(Default)]
pub struct AudioRecorder {
    session: Mutex<Option<RecordingSession>>,
}

impl AudioRecorder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_recording(&self) -> bool {
        self.session
            .lock()
            .map(|guard| guard.is_some())
            .unwrap_or(false)
    }

    pub fn start<F>(&self, on_level: F) -> Result<()>
    where
        F: Fn(f32) + Send + 'static,
    {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| anyhow!("Audio recorder lock poisoned"))?;
        if guard.is_some() {
            return Err(anyhow!("Already recording"));
        }

        let (stop_tx, stop_rx) = mpsc::channel::<Option<bool>>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<()>>();
        let (done_tx, done_rx) = mpsc::channel::<Result<RecordingResult>>();

        thread::spawn(move || {
            let res = run_capture_loop(stop_rx, ready_tx, Box::new(on_level));
            let _ = done_tx.send(res);
        });

        ready_rx
            .recv()
            .context("Audio capture thread terminated unexpectedly")??;

        *guard = Some(RecordingSession { stop_tx, done_rx });
        Ok(())
    }

    pub fn stop(&self, vad_enabled: bool) -> Result<RecordingResult> {
        let session = {
            let mut guard = self
                .session
                .lock()
                .map_err(|_| anyhow!("Audio recorder lock poisoned"))?;
            guard
                .take()
                .ok_or_else(|| anyhow!("Not currently recording"))?
        };

        let _ = session.stop_tx.send(Some(vad_enabled));
        session
            .done_rx
            .recv()
            .context("Failed to receive recorded audio")?
    }

    pub fn cancel(&self) -> Result<()> {
        let session = {
            let mut guard = self
                .session
                .lock()
                .map_err(|_| anyhow!("Audio recorder lock poisoned"))?;
            guard.take()
        };

        if let Some(session) = session {
            let _ = session.stop_tx.send(None);
            let _ = session.done_rx.recv();
        }
        Ok(())
    }
}

fn run_capture_loop(
    stop_rx: mpsc::Receiver<Option<bool>>,
    ready_tx: mpsc::Sender<Result<()>>,
    on_level: Box<dyn Fn(f32) + Send>,
) -> Result<RecordingResult> {
    let host = cpal::default_host();
    let device = match host.default_input_device() {
        Some(d) => d,
        None => {
            let err = anyhow!("マイクデバイスが見つかりません");
            let _ = ready_tx.send(Err(anyhow!("{err}")));
            return Err(err);
        }
    };

    let supported_config = match device.default_input_config() {
        Ok(c) => c,
        Err(e) => {
            let _ = ready_tx.send(Err(anyhow!("入力設定の取得に失敗しました: {e}")));
            return Err(anyhow!(e));
        }
    };

    let sample_rate = supported_config.sample_rate().0;
    let channels = supported_config.channels() as usize;
    let max_samples = (sample_rate as usize).saturating_mul(MAX_RECORDING_SECONDS);
    let samples: Arc<Mutex<Vec<f32>>> =
        Arc::new(Mutex::new(Vec::with_capacity(sample_rate as usize * 10)));
    let samples_clone = Arc::clone(&samples);

    let level_state = Arc::new(Mutex::new((Instant::now(), on_level)));

    let err_fn = |err| {
        eprintln!("Audio stream error: {err}");
    };

    let stream = match supported_config.sample_format() {
        cpal::SampleFormat::F32 => {
            let ls = Arc::clone(&level_state);
            device.build_input_stream(
                &supported_config.into(),
                move |data: &[f32], _| {
                    push_mono_and_emit(data, channels, max_samples, &samples_clone, &ls);
                },
                err_fn,
                None,
            )
        }
        cpal::SampleFormat::I16 => {
            let ls = Arc::clone(&level_state);
            device.build_input_stream(
                &supported_config.into(),
                move |data: &[i16], _| {
                    let converted: Vec<f32> =
                        data.iter().map(|&s| s as f32 / i16::MAX as f32).collect();
                    push_mono_and_emit(&converted, channels, max_samples, &samples_clone, &ls);
                },
                err_fn,
                None,
            )
        }
        cpal::SampleFormat::U16 => {
            let ls = Arc::clone(&level_state);
            device.build_input_stream(
                &supported_config.into(),
                move |data: &[u16], _| {
                    let converted: Vec<f32> = data
                        .iter()
                        .map(|&s| (s as f32 / u16::MAX as f32) * 2.0 - 1.0)
                        .collect();
                    push_mono_and_emit(&converted, channels, max_samples, &samples_clone, &ls);
                },
                err_fn,
                None,
            )
        }
        fmt => {
            let err = anyhow!("Unsupported sample format: {fmt:?}");
            let _ = ready_tx.send(Err(anyhow!("{err}")));
            return Err(err);
        }
    };

    let stream = match stream {
        Ok(s) => s,
        Err(e) => {
            let _ = ready_tx.send(Err(anyhow!("マイクストリームの作成に失敗しました: {e}")));
            return Err(anyhow!(e));
        }
    };

    if let Err(e) = stream.play() {
        let _ = ready_tx.send(Err(anyhow!("録音の開始に失敗しました: {e}")));
        return Err(anyhow!(e));
    }

    let _ = ready_tx.send(Ok(()));
    let stop_cmd = stop_rx.recv().unwrap_or(None);
    drop(stream);

    let Some(vad_enabled) = stop_cmd else {
        return Ok(RecordingResult {
            wav_bytes: Vec::new(),
            has_speech: false,
        });
    };

    let recorded = samples
        .lock()
        .map_err(|_| anyhow!("Sample buffer lock poisoned"))?
        .clone();

    if recorded.is_empty() {
        return Err(anyhow!("音声が録音されませんでした"));
    }

    let resampled = resample_linear(&recorded, sample_rate, TARGET_SAMPLE_RATE);

    if vad_enabled {
        let (trimmed, has_speech) = trim_silence_vad(&resampled, TARGET_SAMPLE_RATE);
        if !has_speech {
            return Ok(RecordingResult {
                wav_bytes: Vec::new(),
                has_speech: false,
            });
        }
        let wav_bytes = encode_wav_i16(&trimmed, TARGET_SAMPLE_RATE)?;
        Ok(RecordingResult {
            wav_bytes,
            has_speech: true,
        })
    } else {
        let wav_bytes = encode_wav_i16(&resampled, TARGET_SAMPLE_RATE)?;
        Ok(RecordingResult {
            wav_bytes,
            has_speech: true,
        })
    }
}

fn push_mono_and_emit(
    data: &[f32],
    channels: usize,
    max_samples: usize,
    target: &Arc<Mutex<Vec<f32>>>,
    level_state: &Arc<Mutex<(Instant, Box<dyn Fn(f32) + Send>)>>,
) {
    let mut sum_sq = 0.0f32;
    let mut count = 0usize;

    if let Ok(mut buf) = target.lock() {
        let remaining = max_samples.saturating_sub(buf.len());
        if remaining > 0 {
            if channels <= 1 {
                let take = data.len().min(remaining);
                buf.extend_from_slice(&data[..take]);
                for &s in &data[..take] {
                    sum_sq += s * s;
                }
                count = take;
            } else {
                for frame in data.chunks(channels).take(remaining) {
                    let sum: f32 = frame.iter().copied().sum();
                    let mono = sum / frame.len() as f32;
                    buf.push(mono);
                    sum_sq += mono * mono;
                    count += 1;
                }
            }
        }
    }

    if count > 0 {
        if let Ok(mut state) = level_state.lock() {
            if state.0.elapsed() >= Duration::from_millis(33) {
                state.0 = Instant::now();
                let rms = (sum_sq / count as f32).sqrt();
                // Perceptual scaling so normal speech spans ~0.2..1.0
                let normalized = (rms * 10.0).sqrt().clamp(0.0, 1.0);
                (state.1)(normalized);
            }
        }
    }
}

/// Trims leading and trailing silence using frame-level RMS VAD.
/// Returns `(trimmed_samples, has_speech)`.
pub fn trim_silence_vad(samples: &[f32], sample_rate: u32) -> (Vec<f32>, bool) {
    let frame_len = ((sample_rate as usize) * VAD_FRAME_MS / 1000).max(1);
    if samples.len() < frame_len {
        return (Vec::new(), false);
    }

    let mut active_frames = 0usize;
    let mut first_active: Option<usize> = None;
    let mut last_active: Option<usize> = None;

    for (idx, chunk) in samples.chunks(frame_len).enumerate() {
        let sum_sq: f32 = chunk.iter().map(|&s| s * s).sum();
        let rms = (sum_sq / chunk.len() as f32).sqrt();
        if rms >= VAD_RMS_THRESHOLD {
            active_frames += 1;
            if first_active.is_none() {
                first_active = Some(idx);
            }
            last_active = Some(idx);
        }
    }

    if active_frames < VAD_MIN_SPEECH_FRAMES {
        return (Vec::new(), false);
    }

    let pad_frames = (VAD_PADDING_MS / VAD_FRAME_MS).max(1);
    let total_frames = samples.len().div_ceil(frame_len);
    let start_frame = first_active.unwrap_or(0).saturating_sub(pad_frames);
    let end_frame = (last_active.unwrap_or(0) + pad_frames + 1).min(total_frames);

    let start_sample = (start_frame * frame_len).min(samples.len());
    let end_sample = (end_frame * frame_len).min(samples.len());

    (samples[start_sample..end_sample].to_vec(), true)
}

fn resample_linear(input: &[f32], from_rate: u32, to_rate: u32) -> Vec<f32> {
    if from_rate == to_rate || input.is_empty() {
        return input.to_vec();
    }
    let ratio = from_rate as f64 / to_rate as f64;
    let out_len = ((input.len() as f64) / ratio).ceil() as usize;
    let mut output = Vec::with_capacity(out_len);

    for i in 0..out_len {
        let src_pos = i as f64 * ratio;
        let idx = src_pos.floor() as usize;
        let frac = (src_pos - idx as f64) as f32;
        let s0 = input.get(idx).copied().unwrap_or(0.0);
        let s1 = input.get(idx + 1).copied().unwrap_or(s0);
        output.push(s0 + (s1 - s0) * frac);
    }
    output
}

fn encode_wav_i16(samples: &[f32], sample_rate: u32) -> Result<Vec<u8>> {
    let spec = WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut cursor = Cursor::new(Vec::with_capacity(samples.len() * 2 + 44));
    {
        let mut writer = WavWriter::new(&mut cursor, spec)?;
        for &s in samples {
            let clamped = s.clamp(-1.0, 1.0);
            let val = (clamped * i16::MAX as f32) as i16;
            writer.write_sample(val)?;
        }
        writer.finalize()?;
    }
    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_vad_detects_pure_silence() {
        let silence = vec![0.001f32; 16_000]; // 1 second of near-silence
        let (trimmed, has_speech) = trim_silence_vad(&silence, 16_000);
        assert!(!has_speech);
        assert!(trimmed.is_empty());
    }

    #[test]
    fn test_vad_trims_leading_and_trailing_silence() {
        let mut samples = vec![0.0f32; 16_000]; // 1s leading silence
        samples.extend(vec![0.15f32; 8_000]); // 0.5s speech
        samples.extend(vec![0.0f32; 16_000]); // 1s trailing silence

        let (trimmed, has_speech) = trim_silence_vad(&samples, 16_000);
        assert!(has_speech);
        // Should keep 0.5s speech + ~0.22s padding on each side (< 1.2s total vs 2.5s original)
        assert!(trimmed.len() > 8_000);
        assert!(trimmed.len() < 18_000);
    }
}
