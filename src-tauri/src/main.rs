// Prevents an extra console window on Windows in release builds. No effect on macOS.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    retro_media_player_lib::run()
}
