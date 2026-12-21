use crate::config::{ApiKeys, AppSettings, DictionaryEntry, LlmProvider, ToneMode};
use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};

pub fn build_system_prompt(settings: &AppSettings, dictionary: &[DictionaryEntry], mode: &ToneMode) -> String {
    let mode_instruction = match mode {
        ToneMode::Chat => settings.custom_prompts.chat.as_str(),
        ToneMode::Email => settings.custom_prompts.email.as_str(),
        ToneMode::Memo => settings.custom_prompts.memo.as_str(),
        ToneMode::Raw => "",
    };

    let dict_section = if dictionary.is_empty() {
        String::new()
    } else {
        let lines: Vec<String> = dictionary
            .iter()
            .map(|d| {
                let mut parts = vec![d.word.clone()];
                if let Some(r) = &d.reading {
                    if !r.trim().is_empty() {
                        parts.push(format!("読み: {}", r.trim()));
                    }
                }
                if let Some(n) = &d.note {
                    if !n.trim().is_empty() {
                        parts.push(format!("補足: {}", n.trim()));
                    }
                }
                format!("- {}", parts.join(" / "))
            })
            .collect();
        format!("\n## 固有名詞・表記辞書（誤変換があれば必ずこの表記に統一）\n{}\n", lines.join("\n"))
    };

    format!(
        r#"あなたは日本語音声入力のテキスト整形アシスタントです。
音声認識（STT）の生テキストを受け取り、そのままカーソル位置に貼り付けられる自然な日本語に整形してください。

## 基本ルール
1. フィラー（「えっと」「あの」「そのー」「まあ」「えー」など）は削除する。
2. 言い直し（「3時から、いや3時半から」「〜じゃなくて〜」など）は、訂正後の内容のみを残して自然につなぐ。
3. 適切な句読点（「、」「。」）を補い、読みやすい表記にする。
4. 英語の技術用語・固有名詞・数字は崩さず正確に表記する。
5. 意味を勝手に創作・追加せず、話者の意図を忠実に整える。
6. **出力は整形後のテキストのみ**を返す（前置き、解説、引用符、Markdownコードブロックは一切不要）。

## 文体モード指示
{mode_instruction}
{dict_section}"#
    )
}

pub async fn format_transcript(
    raw_text: &str,
    settings: &AppSettings,
    keys: &ApiKeys,
    dictionary: &[DictionaryEntry],
    override_mode: Option<&ToneMode>,
) -> Result<String> {
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }

    let mode = override_mode.unwrap_or(&settings.tone_mode);
    if *mode == ToneMode::Raw {
        return Ok(trimmed.to_string());
    }

    let system_prompt = build_system_prompt(settings, dictionary, mode);

    match settings.llm_provider {
        LlmProvider::Groq => {
            let key = keys
                .groq
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("Groq APIキーが設定されていません"))?;
            call_openai_compatible(
                "https://api.groq.com/openai/v1/chat/completions",
                key,
                &settings.llm_model,
                &system_prompt,
                trimmed,
            )
            .await
        }
        LlmProvider::OpenAi => {
            let key = keys
                .openai
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("OpenAI APIキーが設定されていません"))?;
            call_openai_compatible(
                "https://api.openai.com/v1/chat/completions",
                key,
                &settings.llm_model,
                &system_prompt,
                trimmed,
            )
            .await
        }
        LlmProvider::Gemini => {
            let key = keys
                .gemini
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("Gemini APIキーが設定されていません"))?;
            call_gemini(key, &settings.llm_model, &system_prompt, trimmed).await
        }
    }
}

#[derive(Serialize)]
struct ChatCompletionRequest<'a> {
    model: &'a str,
    temperature: f32,
    messages: Vec<ChatMessage<'a>>,
}

#[derive(Serialize)]
struct ChatMessage<'a> {
    role: &'a str,
    content: &'a str,
}

#[derive(Deserialize)]
struct ChatCompletionResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Deserialize)]
struct ChatChoice {
    message: ChatChoiceMessage,
}

#[derive(Deserialize)]
struct ChatChoiceMessage {
    content: String,
}

async fn call_openai_compatible(
    endpoint: &str,
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_text: &str,
) -> Result<String> {
    let payload = ChatCompletionRequest {
        model,
        temperature: 0.2,
        messages: vec![
            ChatMessage {
                role: "system",
                content: system_prompt,
            },
            ChatMessage {
                role: "user",
                content: user_text,
            },
        ],
    };

    let client = reqwest::Client::new();
    let res = client
        .post(endpoint)
        .bearer_auth(api_key.trim())
        .json(&payload)
        .send()
        .await
        .context("整形LLM APIへの接続に失敗しました")?;

    let status = res.status();
    if !status.is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(anyhow!("整形LLMエラー ({status}): {body}"));
    }

    let parsed: ChatCompletionResponse = res.json().await.context("LLMレスポンスの解析に失敗しました")?;
    let text = parsed
        .choices
        .into_iter()
        .next()
        .map(|c| c.message.content.trim().to_string())
        .unwrap_or_default();

    Ok(text)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiRequest<'a> {
    system_instruction: GeminiContent<'a>,
    contents: Vec<GeminiContent<'a>>,
    generation_config: GeminiGenerationConfig,
}

#[derive(Serialize)]
struct GeminiContent<'a> {
    parts: Vec<GeminiPart<'a>>,
}

#[derive(Serialize)]
struct GeminiPart<'a> {
    text: &'a str,
}

#[derive(Serialize)]
struct GeminiGenerationConfig {
    temperature: f32,
}

#[derive(Deserialize)]
struct GeminiResponse {
    candidates: Option<Vec<GeminiCandidate>>,
}

#[derive(Deserialize)]
struct GeminiCandidate {
    content: GeminiCandidateContent,
}

#[derive(Deserialize)]
struct GeminiCandidateContent {
    parts: Vec<GeminiCandidatePart>,
}

#[derive(Deserialize)]
struct GeminiCandidatePart {
    text: Option<String>,
}

async fn call_gemini(
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_text: &str,
) -> Result<String> {
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
        model.trim(),
        api_key.trim()
    );

    let payload = GeminiRequest {
        system_instruction: GeminiContent {
            parts: vec![GeminiPart { text: system_prompt }],
        },
        contents: vec![GeminiContent {
            parts: vec![GeminiPart { text: user_text }],
        }],
        generation_config: GeminiGenerationConfig { temperature: 0.2 },
    };

    let client = reqwest::Client::new();
    let res = client
        .post(&url)
        .json(&payload)
        .send()
        .await
        .context("Gemini APIへの接続に失敗しました")?;

    let status = res.status();
    if !status.is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(anyhow!("Gemini APIエラー ({status}): {body}"));
    }

    let parsed: GeminiResponse = res.json().await.context("Geminiレスポンスの解析に失敗しました")?;
    let text = parsed
        .candidates
        .and_then(|c| c.into_iter().next())
        .and_then(|c| c.content.parts.into_iter().next())
        .and_then(|p| p.text)
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_system_prompt_includes_dictionary_and_mode() {
        let settings = AppSettings::default();
        let dict = vec![DictionaryEntry {
            id: "1".into(),
            word: "Air Voice".into(),
            reading: Some("エアーボイス".into()),
            note: None,
        }];
        let prompt = build_system_prompt(&settings, &dict, &ToneMode::Email);
        assert!(prompt.contains("ビジネスメール向け"));
        assert!(prompt.contains("Air Voice"));
        assert!(prompt.contains("エアーボイス"));
    }
}
