use crate::config::{ApiKeys, AppSettings, DictionaryEntry, SttProvider};
use anyhow::{anyhow, Context, Result};
use reqwest::multipart::{Form, Part};
use serde::Deserialize;

#[derive(Deserialize)]
struct TranscriptionResponse {
    text: String,
}

pub fn build_whisper_prompt(dictionary: &[DictionaryEntry]) -> String {
    if dictionary.is_empty() {
        return "日本語の音声入力。句読点を含め、固有名詞や英語の技術用語は正確に表記してください。"
            .to_string();
    }
    let words: Vec<String> = dictionary
        .iter()
        .map(|d| match &d.reading {
            Some(r) if !r.trim().is_empty() => format!("{}({})", d.word, r.trim()),
            _ => d.word.clone(),
        })
        .collect();
    format!("固有名詞・専門用語: {}", words.join(", "))
}

pub async fn transcribe_wav(
    client: &reqwest::Client,
    wav_bytes: Vec<u8>,
    settings: &AppSettings,
    keys: &ApiKeys,
    dictionary: &[DictionaryEntry],
) -> Result<String> {
    if !crate::formatter::is_valid_model_id(&settings.stt_model) {
        return Err(anyhow!("不正なSTTモデル名が指定されています"));
    }

    let (endpoint, api_key) = match settings.stt_provider {
        SttProvider::Groq => (
            "https://api.groq.com/openai/v1/audio/transcriptions",
            keys.groq
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("Groq APIキーが設定されていません"))?,
        ),
        SttProvider::OpenAi => (
            "https://api.openai.com/v1/audio/transcriptions",
            keys.openai
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("OpenAI APIキーが設定されていません"))?,
        ),
    };

    let file_part = Part::bytes(wav_bytes)
        .file_name("audio.wav")
        .mime_str("audio/wav")
        .context("Failed to build audio multipart")?;

    let mut form = Form::new()
        .part("file", file_part)
        .text("model", settings.stt_model.trim().to_string())
        .text("response_format", "json")
        .text("prompt", build_whisper_prompt(dictionary));

    if !settings.language.trim().is_empty() {
        form = form.text("language", settings.language.trim().to_string());
    }

    let res = client
        .post(endpoint)
        .bearer_auth(api_key.trim())
        .multipart(form)
        .send()
        .await
        .map_err(|_| anyhow!("STT APIへの接続に失敗しました"))?;

    let status = res.status();
    if !status.is_success() {
        let body = res.text().await.unwrap_or_default();
        eprintln!("STT API error ({status}): {body}");
        return Err(anyhow!("STT APIエラー (HTTP {})", status.as_u16()));
    }

    let parsed: TranscriptionResponse = res
        .json()
        .await
        .map_err(|_| anyhow!("STTレスポンスの解析に失敗しました"))?;
    Ok(parsed.text.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_whisper_prompt_with_dictionary() {
        let dict = vec![
            DictionaryEntry {
                id: "1".into(),
                word: "Tauri".into(),
                reading: Some("タウリ".into()),
                note: None,
            },
            DictionaryEntry {
                id: "2".into(),
                word: "GroupKFold".into(),
                reading: None,
                note: None,
            },
        ];
        let prompt = build_whisper_prompt(&dict);
        assert!(prompt.contains("Tauri(タウリ)"));
        assert!(prompt.contains("GroupKFold"));
    }
}
