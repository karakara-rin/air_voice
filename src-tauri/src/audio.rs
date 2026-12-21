use anyhow::{anyhow, Context, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use hound::{SampleFormat, WavSpec, WavWriter};
use std::io::Cursor;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

const TARGET_SAMPLE_RATE: u32 = 16_000;

struct RecordingSession {
    stop_tx: mpsc::Sender<()>,
    done_rx: mpsc::Receiver<Result<Vec<u8>>>,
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

    pub fn start(&self) -> Result<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| anyhow!("Audio recorder lock poisoned"))?;
        if guard.is_some() {
            return Err(anyhow!("Already recording"));
        }

        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<()>>();
        let (done_tx, done_rx) = mpsc::channel::<Result<Vec<u8>>>();

        thread::spawn(move || {
            let res = run_capture_loop(stop_rx, ready_tx);
            let _ = done_tx.send(res);
        });

        ready_rx
            .recv()
            .context("Audio capture thread terminated unexpectedly")??;

        *guard = Some(RecordingSession { stop_tx, done_rx });
        Ok(())
    }

    pub fn stop(&self) -> Result<Vec<u8>> {
        let session = {
            let mut guard = self
                .session
                .lock()
                .map_err(|_| anyhow!("Audio recorder lock poisoned"))?;
            guard
                .take()
                .ok_or_else(|| anyhow!("Not currently recording"))?
        };

        let _ = session.stop_tx.send(());
        session
            .done_rx
            .recv()
            .context("Failed to receive recorded audio")?
    }
}

fn run_capture_loop(
    stop_rx: mpsc::Receiver<()>,
    ready_tx: mpsc::Sender<Result<()>>,
) -> Result<Vec<u8>> {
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
    let samples: Arc<Mutex<Vec<f32>>> = Arc::new(Mutex::new(Vec::with_capacity(sample_rate as usize * 10)));
    let samples_clone = Arc::clone(&samples);

    let err_fn = |err| {
        eprintln!("Audio stream error: {err}");
    };

    let stream = match supported_config.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &supported_config.into(),
            move |data: &[f32], _| push_mono_f32(data, channels, &samples_clone),
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &supported_config.into(),
            move |data: &[i16], _| {
                let converted: Vec<f32> = data.iter().map(|&s| s as f32 / i16::MAX as f32).collect();
                push_mono_f32(&converted, channels, &samples_clone);
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &supported_config.into(),
            move |data: &[u16], _| {
                let converted: Vec<f32> = data
                    .iter()
                    .map(|&s| (s as f32 / u16::MAX as f32) * 2.0 - 1.0)
                    .collect();
                push_mono_f32(&converted, channels, &samples_clone);
            },
            err_fn,
            None,
        ),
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
    let _ = stop_rx.recv();
    drop(stream);

    let recorded = samples
        .lock()
        .map_err(|_| anyhow!("Sample buffer lock poisoned"))?
        .clone();

    if recorded.is_empty() {
        return Err(anyhow!("音声が録音されませんでした"));
    }

    let resampled = resample_linear(&recorded, sample_rate, TARGET_SAMPLE_RATE);
    encode_wav_i16(&resampled, TARGET_SAMPLE_RATE)
}

fn push_mono_f32(data: &[f32], channels: usize, target: &Arc<Mutex<Vec<f32>>>) {
    if let Ok(mut buf) = target.lock() {
        if channels <= 1 {
            buf.extend_from_slice(data);
        } else {
            for frame in data.chunks(channels) {
                let sum: f32 = frame.iter().copied().sum();
                buf.push(sum / frame.len() as f32);
            }
        }
    }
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
