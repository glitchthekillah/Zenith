// Phones can't open a second sign-in window; the page falls back to its normal sign-in.
use serde_json::Value;
use tauri::AppHandle;

pub async fn run(_app: AppHandle, _url: String) -> Option<Value> { None }
