// Crash reports: a Rust panic is written to crash.json before the app goes down, and a "running" marker
// that is only removed on a clean exit catches hard crashes (graphics driver, WebKit) on the next start.
// The page asks the user whether to send them (see app/js/zenith-report.js); nothing is sent from here.
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::OnceLock;

static DIR: OnceLock<PathBuf> = OnceLock::new();
static UNCLEAN: OnceLock<bool> = OnceLock::new();

pub fn init(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let marker = dir.join("running");
    // Android stops apps in the background without a clean exit, so only panics count there
    // An update (in-app or from Hub) closes the old version without a clean exit: a different version in the marker isn't a crash
    let same = std::fs::read_to_string(&marker).map(|v| v.trim() == env!("CARGO_PKG_VERSION")).unwrap_or(false);
    let _ = UNCLEAN.set(!cfg!(target_os = "android") && same);
    let _ = std::fs::write(&marker, env!("CARGO_PKG_VERSION"));
    let _ = DIR.set(dir);
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(d) = DIR.get() {
            let msg = info.payload().downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| info.payload().downcast_ref::<String>().cloned()).unwrap_or_else(|| "panic".into());
            let at = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
            let bt = std::backtrace::Backtrace::force_capture().to_string();
            let _ = std::fs::write(d.join("crash.json"), json!({ "message": msg, "at": at, "thread": std::thread::current().name().unwrap_or("?"), "stack": bt.chars().take(12000).collect::<String>() }).to_string());
        }
        prev(info);
    }));
}

pub fn clean_exit() { if let Some(d) = DIR.get() { let _ = std::fs::remove_file(d.join("running")); } }

fn read(p: &str) -> String { std::fs::read_to_string(p).unwrap_or_default() }
fn specs() -> Value {
    let mut os = String::new(); let mut cpu = String::new(); let mut ram = 0u64;
    #[cfg(target_os = "linux")]
    {
        os = read("/etc/os-release").lines().find_map(|l| l.strip_prefix("PRETTY_NAME=")).unwrap_or("Linux").trim_matches('"').to_string();
        let k = read("/proc/sys/kernel/osrelease"); if !k.is_empty() { os = format!("{os} (kernel {})", k.trim()); }
        let session = std::env::var("XDG_SESSION_TYPE").unwrap_or_default(); let desk = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
        if !session.is_empty() || !desk.is_empty() { os = format!("{os}, {desk} {session}").trim().to_string(); }
        if std::env::var("APPIMAGE").is_ok() { os.push_str(", AppImage"); }
        cpu = read("/proc/cpuinfo").lines().find_map(|l| l.strip_prefix("model name").and_then(|r| r.split(':').nth(1))).unwrap_or("").trim().to_string();
        ram = read("/proc/meminfo").lines().find_map(|l| l.strip_prefix("MemTotal:")).and_then(|r| r.trim().trim_end_matches("kB").trim().parse::<u64>().ok()).unwrap_or(0) / 1024;
    }
    #[cfg(windows)]
    { cpu = std::env::var("PROCESSOR_IDENTIFIER").unwrap_or_default(); }
    let _ = (&mut os, &mut cpu, &mut ram, read as fn(&str) -> String);
    json!({ "os": os, "arch": std::env::consts::ARCH, "cpu": cpu, "ramMB": ram })
}

// For the page: a panic or hard crash from last time (once), and system details the browser can't see
#[tauri::command]
pub fn crash_take() -> Value {
    let mut panic = Value::Null;
    if let Some(d) = DIR.get() { let p = d.join("crash.json"); if let Ok(t) = std::fs::read_to_string(&p) { panic = serde_json::from_str(&t).unwrap_or(Value::Null); let _ = std::fs::remove_file(p); } }
    // Reported once per run: reloading the page (Ctrl+Shift+R) must not offer the same crash again
    static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let first = !TAKEN.swap(true, std::sync::atomic::Ordering::SeqCst);
    let unclean = first && UNCLEAN.get().copied().unwrap_or(false) && panic.is_null();
    json!({ "panic": panic, "unclean": unclean, "specs": specs() })
}
