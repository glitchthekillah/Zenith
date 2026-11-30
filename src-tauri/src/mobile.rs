// Phones have one full-screen window: the title bar buttons and mini player do nothing.
use std::sync::Mutex;
use tauri::AppHandle;

#[derive(Default)]
pub struct Live;
pub struct WinState(pub Mutex<Live>);

pub fn action(_app: &AppHandle, _action: &str, _arg: Option<serde_json::Value>) -> serde_json::Value {
    serde_json::json!({ "maximized": true, "fullscreen": false, "mini": false, "pinned": false })
}
