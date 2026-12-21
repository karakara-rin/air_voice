# Air Voice

**自分の API キー（BYOK）だけで動く、日本語特化の高速音声入力 ＋ AI整形デスクトップアプリ**

[![License: MIT](https://img.shields.io/badge/License-MIT-sky.svg)](LICENSE)

高額なサブスクリプションや重いローカルモデルのダウンロードなしで、**「APIキーを1つ貼るだけ」**で即座に使える Windows 向け音声入力アプリです（Tauri v2 / Rust + React）。

---

## 主な特徴

- **APIキー1本で即起動（モデルDL不要）**
  - **Groq API キー**を1つ貼るだけで、文字起こし（Whisper）と日本語整形（LLM）の両方がすぐ動きます。
  - お好みに応じて **OpenAI**（STT / LLM）や **Google Gemini**（LLM）との組み合わせも可能です。
  - API キーは OS の資格情報ストア（Windows 資格情報マネージャー等）に保存され、外部サーバーへ送信されません。
- **日本語特化の AI 整形**
  - **フィラー除去**: 「えっと」「あの」「まあ」などを自動削除。
  - **言い直し補正**: 「3時から、いや3時半から」→「3時半から」のように自然に修正。
  - **文体モード切替**: `チャット` / `メール` / `議事録・メモ` / `整形なし` をワンクリックで切替（プロンプトも自由にカスタマイズ可能）。
- **固有名詞・専門用語辞書**
  - 登録した単語・読み仮名を **Whisper の `prompt`** と **LLM 整形プロンプト** の両方に自動注入し、技術用語や人名の誤変換を防ぎます。
- **軽量な操作感 & 安心の履歴**
  - グローバルショートカット（デフォルト `Ctrl+Shift+Space`、トグル／プッシュ・トゥ・トーク切替可）で録音 → 自動整形 → カーソル位置へ貼り付け（元のクリップボードを自動復元）。
  - 画面下部の小型フローティングオーバーレイで録音・処理状況を表示。
  - 履歴から STT 原文の確認・コピー・別モードでの再整形が可能です。

---

## コスト目安（BYOK）

Groq Whisper（`whisper-large-v3-turbo`: \$0.04/時間）＋ 整形 LLM を利用した場合、1日30分（月15時間）話しても **月額 \$0.6〜1.7 程度** で運用できます。

---

## インストール（Windows）

1. [Releases](../../releases) から最新の `.exe`（NSIS）または `.msi` インストーラをダウンロードします。
2. 起動後、画面の案内に従って Groq（または OpenAI / Gemini）の API キーを入力してください。

> **Note**: 初期リリースはコード署名なしのため、Windows SmartScreen の警告が表示される場合があります。「詳細情報」→「実行」で起動できます。

---

## 開発・ローカルビルド

### 前提条件
- Node.js 22+
- Rust (stable) + Cargo
- Tauri v2 のビルド依存関係

### コマンド
```bash
# 依存関係のインストール
npm install

# 開発サーバー起動
npm run tauri dev

# フロントエンドのビルド & 型チェック
npm run build

# Rust バックエンドのテスト
cargo test --manifest-path src-tauri/Cargo.toml

# インストーラのビルド
npm run tauri build
```

---

## コントリビュート
バグ報告・機能提案・PR を歓迎します。詳細は [CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。

## ライセンス
[MIT License](LICENSE)
