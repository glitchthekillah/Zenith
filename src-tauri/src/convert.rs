// Local files the built-in player can't decode (AC3/DTS/TrueHD audio, HEVC or 10-bit video in an mkv...)
// are converted on the fly with ffmpeg and streamed to the player from 127.0.0.1 as fragmented MP4.
// ffmpeg comes from PATH, or is downloaded once into the app's data folder (Windows and Mac).
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use serde::Serialize;
use tauri::{AppHandle, Manager};

static PORT: OnceLock<u16> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();

#[derive(Serialize)]
pub struct Info { port: u16, duration: f64 }

fn cmd(exe: &std::path::Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}

fn exe_name() -> &'static str { if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" } }

fn own(app: &AppHandle) -> Option<PathBuf> { app.path().app_data_dir().ok().map(|d| d.join("ffmpeg").join(exe_name())) }

fn works(p: &std::path::Path) -> bool { cmd(p).arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false) }

fn find(app: &AppHandle) -> Option<PathBuf> {
    if let Some(p) = own(app).filter(|p| p.exists() && works(p)) { return Some(p); }
    let sys = PathBuf::from(exe_name());
    if works(&sys) { return Some(sys); }
    for d in ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"] { let p = PathBuf::from(d); if p.exists() && works(&p) { return Some(p); } }
    None
}

async fn fetch(app: &AppHandle) -> Result<PathBuf, String> {
    let url = if cfg!(windows) { "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip" }
        else if cfg!(target_os = "macos") { "https://evermeet.cx/ffmpeg/getrelease/zip" }
        else if cfg!(target_os = "android") { return Err("This file's format can't play on this device.".into()) }
        else { return Err("Install ffmpeg from your distribution's packages to play this file here.".into()) };
    let dest = own(app).ok_or("No app data folder")?;
    let dir = dest.parent().unwrap().to_path_buf();
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let zip = dir.join("ffmpeg.zip");
    let bytes = reqwest::Client::new().get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("Couldn't download the video converter: {e}"))?
        .bytes().await.map_err(|e| format!("Couldn't download the video converter: {e}"))?;
    std::fs::write(&zip, &bytes).map_err(|e| e.to_string())?;
    let ok = if cfg!(windows) { cmd(std::path::Path::new("tar")).arg("-xf").arg(&zip).arg("-C").arg(&dir).status() }
        else { Command::new("ditto").arg("-x").arg("-k").arg(&zip).arg(&dir).status() };
    if !ok.map(|s| s.success()).unwrap_or(false) { return Err("Couldn't unpack the video converter".into()); }
    let _ = std::fs::remove_file(&zip);
    // The Windows zip keeps it in <build>/bin/ffmpeg.exe; the Mac zip has it at the top
    if !dest.exists() {
        let found = std::fs::read_dir(&dir).ok().into_iter().flatten().flatten().map(|e| e.path().join("bin").join(exe_name())).find(|p| p.exists());
        let found = found.ok_or("The video converter download was missing ffmpeg")?;
        std::fs::rename(&found, &dest).map_err(|e| e.to_string())?;
    }
    #[cfg(unix)]
    { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&dest, std::fs::Permissions::from_mode(0o755)); }
    for e in std::fs::read_dir(&dir).ok().into_iter().flatten().flatten() { if e.path().is_dir() { let _ = std::fs::remove_dir_all(e.path()); } }
    if works(&dest) { Ok(dest) } else { Err("The video converter won't run on this computer".into()) }
}

// Duration, and whether the video can be copied as is (8-bit H.264) or must be re-encoded
fn probe(ff: &std::path::Path, file: &str) -> (f64, bool) {
    let out = cmd(ff).args(["-hide_banner", "-i", file]).stdout(Stdio::null()).stderr(Stdio::piped()).output();
    let text = out.map(|o| String::from_utf8_lossy(&o.stderr).to_string()).unwrap_or_default();
    let duration = text.split("Duration: ").nth(1).and_then(|s| s.split(',').next()).map(|t| t.trim().split(':').filter_map(|x| x.parse::<f64>().ok()).fold(0.0, |a, x| a * 60.0 + x)).unwrap_or(0.0);
    let video = text.lines().find(|l| l.contains("Video: ")).unwrap_or("");
    let copy = video.contains("Video: h264") && !video.contains("10le") && !video.contains("p10");
    (duration, copy)
}

fn serve(mut s: TcpStream) {
    let mut first = String::new();
    { let mut r = BufReader::new(match s.try_clone() { Ok(c) => c, Err(_) => return }); if r.read_line(&mut first).is_err() { return; }
      let mut l = String::new(); while r.read_line(&mut l).map(|n| n > 2).unwrap_or(false) { l.clear(); } }
    let target = first.split_whitespace().nth(1).unwrap_or("");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let id = path.strip_prefix("/convert/").unwrap_or("");
    let t: f64 = query.split('&').find_map(|kv| kv.strip_prefix("t=")).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let Some(app) = APP.get() else { return };
    let file = crate::local::path_of(app, id);
    let ff = find(app);
    let (Some(file), Some(ff)) = (file, ff) else { let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); return };
    let (_, copy) = probe(&ff, &file);
    let mut c = cmd(&ff);
    c.args(["-hide_banner", "-loglevel", "error", "-ss", &format!("{t:.2}"), "-i", &file, "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn"]);
    if copy { c.args(["-c:v", "copy"]); } else { c.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p"]); }
    c.args(["-c:a", "aac", "-ac", "2", "-b:a", "192k", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]);
    let Ok(mut child) = c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return };
    let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
    let mut out = child.stdout.take().unwrap();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        match out.read(&mut buf) { Ok(0) | Err(_) => break, Ok(n) => if s.write_all(&buf[..n]).is_err() { break } }
    }
    let _ = child.kill(); let _ = child.wait();
}

fn start(app: &AppHandle) -> Result<u16, String> {
    if let Some(p) = PORT.get() { return Ok(*p); }
    let _ = APP.set(app.clone());
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = l.local_addr().map_err(|e| e.to_string())?.port();
    std::thread::spawn(move || { for s in l.incoming().flatten() { std::thread::spawn(move || serve(s)); } });
    Ok(*PORT.get_or_init(|| port))
}

#[tauri::command]
pub async fn convert_prepare(app: AppHandle, id: String) -> Result<Info, String> {
    let ff = match find(&app) { Some(p) => p, None => fetch(&app).await? };
    let file = crate::local::path_of(&app, &id).ok_or("That file isn't in your library anymore")?;
    let (duration, _) = tauri::async_runtime::spawn_blocking(move || probe(&ff, &file)).await.map_err(|e| e.to_string())?;
    Ok(Info { port: start(&app)?, duration })
}

#[tauri::command]
pub fn convert_have(app: AppHandle) -> bool { find(&app).is_some() }
