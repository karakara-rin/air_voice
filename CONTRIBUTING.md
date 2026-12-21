# Contributing to Air Voice

Air Voice へのコントリビュートを歓迎します！バグ報告、機能提案、ドキュメント改善、プルリクエストなど、どんな形でも大歓迎です。

## 開発環境のセットアップ

### 前提条件
- **Node.js** 22 以上
- **Rust** (stable) + Cargo
- **Tauri v2** のシステム依存関係
  - Windows: Microsoft Edge WebView2（Windows 10/11 には標準搭載）、Visual Studio C++ Build Tools
  - Linux: `libwebkit2gtk-4.1-dev`, `libasound2-dev`, `libxdo-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`

### ローカル実行
```bash
npm install
npm run tauri dev
```

### テストとビルド確認
```bash
# フロントエンドの型チェック・ビルド
npm run build

# Rust バックエンドのテスト
cargo test --manifest-path src-tauri/Cargo.toml
```

## プルリクエストの手順
1. リポジトリを Fork し、`main` から作業用ブランチを作成してください（例: `feat/custom-hotkey`、`fix/paste-delay`）。
2. 変更を加えた後、`npm run build` と `cargo test --manifest-path src-tauri/Cargo.toml` が通ることを確認してください。
3. コミットメッセージは分かりやすく簡潔にお願いします。
4. Pull Request を作成し、変更内容・背景・テスト結果を記載してください。

## プライバシーとセキュリティ
- ユーザーの API キーは OS の資格情報ストアに保存され、開発者サーバー等へ送信されることはありません。
- API キーや個人情報をログ出力・コミットしないようご注意ください。
