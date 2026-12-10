// Local media for the interface: the folder list and scan results (kept in library.json in the app's
// data folder), the folder picker, and the zlocal:// protocol that hands files and cover art to the player.
use crate::library::{self, Library};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::http::{Request, Response};
use tauri::{AppHandle, Manager};

pub struct Local(pub Mutex<Library>);

fn store(app: &AppHandle) -> Option<PathBuf> { app.path().app_data_dir().ok().map(|d| d.join("library.json")) }
pub fn load(app: &AppHandle) {
    let lib: Library = store(app).and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    app.manage(Local(Mutex::new(lib)));
}
fn save(app: &AppHandle, lib: &Library) {
    if let Some(p) = store(app) { if let Some(d) = p.parent() { let _ = std::fs::create_dir_all(d); } let _ = std::fs::write(p, serde_json::to_vec(lib).unwrap_or_default()); }
}
fn snapshot(app: &AppHandle) -> Library { app.state::<Local>().0.lock().map(|l| l.clone()).unwrap_or_default() }

async fn rescan(app: AppHandle) -> Result<Library, String> {
    let lib = snapshot(&app);
    let (folders, old) = (lib.folders.clone(), lib.entries.clone());
    let entries = tauri::async_runtime::spawn_blocking(move || library::scan(&folders, &old)).await.map_err(|_| "The scan stopped unexpectedly".to_string())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let state = app.state::<Local>();
    let mut l = state.0.lock().map_err(|_| "busy".to_string())?;
    l.entries = entries; l.scanned = now;
    save(&app, &l);
    Ok(l.clone())
}

#[tauri::command]
pub fn library_get(app: AppHandle) -> Library { snapshot(&app) }
#[tauri::command]
pub async fn library_scan(app: AppHandle) -> Result<Library, String> { rescan(app).await }
#[tauri::command]
pub async fn library_remove(app: AppHandle, folder: String) -> Result<Library, String> {
    { let state = app.state::<Local>(); let mut l = state.0.lock().map_err(|_| "busy".to_string())?; l.folders.retain(|f| f != &folder); l.entries.retain(|e| e.folder != folder); save(&app, &l); }
    Ok(snapshot(&app))
}
// Asks for a folder with the system's own picker, adds it and scans
#[tauri::command]
pub async fn library_add(app: AppHandle) -> Result<Option<Library>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let a = app.clone();
        let picked = tauri::async_runtime::spawn_blocking(move || a.dialog().file().set_title("Pick a folder with music or videos").blocking_pick_folder()).await.map_err(|_| "The folder picker closed unexpectedly".to_string())?;
        let Some(dir) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
        let d = dir.to_string_lossy().to_string();
        if dir.parent().is_none() { return Err("Pick a folder rather than a whole drive.".into()); }
        { let state = app.state::<Local>(); let mut l = state.0.lock().map_err(|_| "busy".to_string())?; if !l.folders.contains(&d) { l.folders.push(d); } }
        return rescan(app).await.map(Some);
    }
    #[cfg(mobile)]
    { let _ = app; Err("Local folders work in the Windows, Mac and Linux apps for now.".into()) }
}

// Opens a library file in the system's own app for it (only files a scan found)
pub fn path_of(app: &AppHandle, id: &str) -> Option<String> { app.state::<Local>().0.lock().ok().and_then(|l| l.entries.iter().find(|e| e.id == id).map(|e| e.path.clone())) }

#[tauri::command]
pub fn library_open(app: AppHandle, id: String) -> bool {
    let path = app.state::<Local>().0.lock().ok().and_then(|l| l.entries.iter().find(|e| e.id == id).map(|e| e.path.clone()));
    #[cfg(desktop)]
    if let Some(p) = path { use tauri_plugin_opener::OpenerExt; return app.opener().open_path(p, None::<&str>).is_ok(); }
    #[cfg(mobile)]
    let _ = path;
    false
}

// zlocal://localhost/file/<id> and /art/<id> (on Windows and Android: http://zlocal.localhost/...)
pub fn protocol(app: &AppHandle, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let resp = |status: u16, mime: &str, body: Vec<u8>| Response::builder().status(status).header("Content-Type", mime).header("Access-Control-Allow-Origin", "*").header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges").header("Accept-Ranges", "bytes").body(body).unwrap();
    let path = req.uri().path().trim_start_matches('/').to_string();
    let Some((what, id)) = path.split_once('/') else { return resp(404, "text/plain", b"Not found".to_vec()) };
    if what == "sub" {
        let (vid, n) = id.split_once('.').unwrap_or((id, "0"));
        let sub = app.state::<Local>().0.lock().ok().and_then(|l| l.entries.iter().find(|e| e.id == vid).and_then(|e| e.subs.get(n.parse::<usize>().unwrap_or(0)).map(|s| s.path.clone())));
        return match sub.and_then(|p| std::fs::read(p).ok()) { Some(b) => resp(200, "text/vtt; charset=utf-8", library::to_vtt(&String::from_utf8_lossy(&b)).into_bytes()), None => resp(404, "text/plain", Vec::new()) };
    }
    let file = app.state::<Local>().0.lock().ok().and_then(|l| l.entries.iter().find(|e| e.id == id).map(|e| e.path.clone()));
    let Some(file) = file else { return resp(404, "text/plain", b"Not in your library".to_vec()) };
    let p = Path::new(&file);
    match what {
        "lyrics" => match library::lyrics(p) { Some(t) => resp(200, "text/plain; charset=utf-8", t.into_bytes()), None => resp(404, "text/plain", Vec::new()) },
        "art" => match library::art(p) { Some((mime, b)) => { let mut r = resp(200, &mime, b); r.headers_mut().insert("Cache-Control", "max-age=86400".parse().unwrap()); r } None => resp(404, "text/plain", Vec::new()) },
        "file" => {
            // Music asks for ?whole=1: it decodes the entire song at once, so it must never get a 4 MB slice (long FLACs cut off at 0:21)
            let whole = req.uri().query().map(|q| q.split('&').any(|kv| kv == "whole=1")).unwrap_or(false);
            if whole { return match std::fs::read(p) { Ok(b) => resp(200, library::mime_of(p), b), Err(_) => resp(404, "text/plain", b"That file is gone. Rescan your folders.".to_vec()) }; }
            let range = req.headers().get("range").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
            match library::read_range(p, range.as_deref()) {
                Ok(s) if s.status == 416 => { let mut r = resp(416, "text/plain", Vec::new()); r.headers_mut().insert("Content-Range", format!("bytes */{}", s.total).parse().unwrap()); r }
                Ok(s) => { let mut r = resp(s.status, library::mime_of(p), s.body); if s.status == 206 { r.headers_mut().insert("Content-Range", format!("bytes {}-{}/{}", s.start, s.end, s.total).parse().unwrap()); } r }
                Err(_) => resp(404, "text/plain", b"That file is gone. Rescan your folders.".to_vec()),
            }
        }
        _ => resp(404, "text/plain", Vec::new()),
    }
}
