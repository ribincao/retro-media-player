// Retro Media Player is a static HTML/CSS/JS frontend wrapped by Tauri.
// There's no custom backend logic — Tauri just hosts the webview, and all the
// window controls are driven from the frontend via withGlobalTauri. So `run()`
// is the stock Tauri builder with the generated context (window config,
// capabilities, bundle metadata).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
