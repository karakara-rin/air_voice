use anyhow::{anyhow, Result};
use arboard::Clipboard;
use enigo::{Direction, Enigo, Key, Keyboard, Settings};
use std::thread;
use std::time::Duration;

pub fn paste_text(text: &str, restore_clipboard: bool) -> Result<()> {
    let mut clipboard = Clipboard::new().map_err(|e| anyhow!("クリップボードを開けませんでした: {e}"))?;
    let previous = if restore_clipboard {
        clipboard.get_text().ok()
    } else {
        None
    };

    let expected_pasted = text.to_string();
    clipboard
        .set_text(expected_pasted.clone())
        .map_err(|e| anyhow!("クリップボードへの書き込みに失敗しました: {e}"))?;

    // Give the OS a brief moment to settle clipboard ownership
    thread::sleep(Duration::from_millis(60));

    simulate_paste()?;

    if let Some(prev) = previous {
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(280));
            if let Ok(mut cb) = Clipboard::new() {
                if cb.get_text().ok().as_deref() == Some(expected_pasted.as_str()) {
                    let _ = cb.set_text(prev);
                }
            }
        });
    }

    Ok(())
}

fn simulate_paste() -> Result<()> {
    let mut enigo =
        Enigo::new(&Settings::default()).map_err(|e| anyhow!("キー入力エミュレータの初期化に失敗: {e}"))?;

    #[cfg(target_os = "macos")]
    let modifier = Key::Meta;
    #[cfg(not(target_os = "macos"))]
    let modifier = Key::Control;

    enigo
        .key(modifier, Direction::Press)
        .map_err(|e| anyhow!("修飾キー押下に失敗: {e}"))?;
    enigo
        .key(Key::Unicode('v'), Direction::Click)
        .map_err(|e| anyhow!("Vキー入力に失敗: {e}"))?;
    enigo
        .key(modifier, Direction::Release)
        .map_err(|e| anyhow!("修飾キー解放に失敗: {e}"))?;

    Ok(())
}
