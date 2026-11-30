// Updates: the Windows installer, the AppImage and the Mac app update themselves (signed, from the
// GitHub release's latest.json). The .deb downloads by itself too and installs with one password
// prompt on restart. The portable exe and Android get a direct download link.
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::AppHandle;
#[cfg(desktop)]
use tauri_plugin_updater::{Update, UpdaterExt};

pub const PUBKEY: &str = include_str!("../updater.pub");

pub fn repo() -> String {
    let pkg: Value = serde_json::from_str(include_str!("../../package.json")).unwrap_or(Value::Null);
    pkg["zenith"]["repo"].as_str().unwrap_or("").to_string()
}

pub fn can_self_update() -> bool {
    !cfg!(debug_assertions)
        && !PUBKEY.trim().is_empty()
        && !repo().is_empty()
        && cfg!(desktop)
        && (cfg!(windows) && !portable() || cfg!(target_os = "macos") || std::env::var_os("APPIMAGE").is_some())
}

/// Installed from the .deb (lives under /usr, not an AppImage): Zenith downloads the new .deb itself,
/// checks its signature, and installs it through pkexec when the user restarts.
pub fn deb_install() -> bool {
    cfg!(target_os = "linux")
        && !cfg!(debug_assertions)
        && !PUBKEY.trim().is_empty()
        && std::env::var_os("APPIMAGE").is_none()
        && std::env::current_exe().map(|p| p.starts_with("/usr")).unwrap_or(false)
}

#[cfg(target_os = "linux")]
static DEB: Mutex<Option<(String, std::path::PathBuf)>> = Mutex::new(None);

#[cfg(target_os = "linux")]
fn verify(bytes: &[u8], sig_b64: &str) -> Result<(), String> {
    use base64::Engine;
    let text = |s: &str| base64::engine::general_purpose::STANDARD.decode(s.trim()).ok().and_then(|b| String::from_utf8(b).ok()).ok_or("bad base64".to_string());
    let pk = minisign_verify::PublicKey::decode(&text(PUBKEY)?).map_err(|e| e.to_string())?;
    let sig = minisign_verify::Signature::decode(&text(sig_b64)?).map_err(|e| e.to_string())?;
    pk.verify(bytes, &sig, true).map_err(|e| e.to_string())
}

#[cfg(any(target_os = "linux", target_os = "android"))]
async fn download(app: &AppHandle, version: &str, url: &str) -> Result<Vec<u8>, String> {
    crate::send(app, "update", json!({ "state": "downloading", "version": version }));
    let mut resp = crate::http::client().get(url).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?;
    let total = resp.content_length().unwrap_or(0);
    let (mut bytes, mut last) = (Vec::with_capacity(total as usize), 0u64);
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&chunk);
        if total > 0 {
            let pct = (bytes.len() as u64 * 100 / total).min(100);
            if pct != last { last = pct; crate::send(app, "update", json!({ "state": "downloading", "percent": pct })); }
        }
    }
    Ok(bytes)
}

// Android: the new APK downloads in the background; Install hands it to Android's installer (one tap)
#[cfg(target_os = "android")]
static APK: Mutex<Option<(String, String)>> = Mutex::new(None);
#[cfg(target_os = "android")]
async fn apk_update(app: &AppHandle, version: &str, url: &str) -> Result<(), String> {
    use tauri::Manager;
    let have = APK.lock().unwrap().clone();
    if let Some((v, p)) = have { if v == version && std::path::Path::new(&p).exists() { crate::send(app, "update", json!({ "state": "ready", "version": version, "apk": p })); return Ok(()); } }
    let bytes = download(app, version, url).await?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("Zenith_{version}.apk"));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    let p = path.to_string_lossy().to_string();
    *APK.lock().unwrap() = Some((version.to_string(), p.clone()));
    crate::send(app, "update", json!({ "state": "ready", "version": version, "apk": p }));
    Ok(())
}

#[cfg(target_os = "linux")]
async fn deb_update(app: &AppHandle, version: &str, url: &str) -> Result<(), String> {
    let have = DEB.lock().unwrap().as_ref().map(|(v, _)| v.clone());
    if have.as_deref() == Some(version) { crate::send(app, "update", json!({ "state": "ready", "version": version, "deb": true })); return Ok(()); }
    let sig = crate::http::client().get(format!("{url}.sig")).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
    let bytes = download(app, version, url).await?;
    verify(&bytes, &sig).map_err(|e| format!("The download didn't pass the signature check ({e})."))?;
    let path = std::env::temp_dir().join(format!("zenith_{version}_amd64.deb"));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    *DEB.lock().unwrap() = Some((version.to_string(), path));
    crate::send(app, "update", json!({ "state": "ready", "version": version, "deb": true }));
    Ok(())
}

/// The portable Windows exe (no installer) can't update itself; it gets a download link instead
pub fn portable() -> bool {
    std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase().contains("portable"))).unwrap_or(false)
}

#[cfg(desktop)]
#[derive(Default)]
pub struct Pending(pub Mutex<Option<(Update, Vec<u8>)>>);
// Phones update through a new APK from the release page
#[cfg(mobile)]
#[derive(Default)]
pub struct Pending(pub Mutex<Option<()>>);

pub fn newer(a: &str, b: &str) -> bool {
    let p = |s: &str| s.split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (x, y) = (p(a), p(b));
    for i in 0..3 {
        let (l, r) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0));
        if l != r { return l > r; }
    }
    false
}

pub async fn check(app: AppHandle) -> Value {
    #[cfg(desktop)]
    if can_self_update() {
        use tauri::Manager;
        if app.state::<Pending>().0.lock().unwrap().is_some() { return json!({ "self": true, "status": "update" }); }
        let endpoint = format!("https://github.com/{}/releases/latest/download/latest.json", repo());
        let Ok(url) = endpoint.parse() else { return json!({ "self": true, "status": "error" }) };
        let updater = app.updater_builder().pubkey(PUBKEY.trim()).endpoints(vec![url]).and_then(|b| b.build());
        let Ok(updater) = updater else { return json!({ "self": true, "status": "error" }) };
        let status = match updater.check().await {
            Ok(Some(u)) => {
                let version = u.version.clone();
                crate::send(&app, "update", json!({ "state": "downloading", "version": version }));
                let (mut got, mut last) = (0usize, 0u64);
                let a2 = app.clone();
                let bytes = u.download(move |chunk, total| {
                    got += chunk;
                    if let Some(t) = total.filter(|t| *t > 0) {
                        let pct = (got as u64 * 100 / t).min(100);
                        if pct != last { last = pct; crate::send(&a2, "update", json!({ "state": "downloading", "percent": pct })); }
                    }
                }, || {}).await;
                match bytes {
                    Ok(b) => {
                        *app.state::<Pending>().0.lock().unwrap() = Some((u, b));
                        crate::send(&app, "update", json!({ "state": "ready", "version": version }));
                    }
                    Err(e) => crate::send(&app, "update", json!({ "state": "error", "message": e.to_string().chars().take(200).collect::<String>() })),
                }
                "update"
            }
            Ok(None) => "uptodate",
            Err(e) => { crate::send(&app, "update", json!({ "state": "error", "message": e.to_string().chars().take(200).collect::<String>() })); "error" }
        };
        return json!({ "self": true, "status": status });
    }
    // Fallback: ask GitHub for the newest release and compare versions
    let repo = repo();
    if repo.is_empty() { return json!({ "self": false, "status": "error" }); }
    let r = crate::http::client().get(format!("https://api.github.com/repos/{repo}/releases/latest"))
        .header("Accept", "application/vnd.github+json").send().await;
    if let Ok(r) = r {
        if let Some(rel) = r.text().await.ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            let latest = rel["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
            if latest.is_empty() { return json!({ "self": false, "status": "error" }); }
            if !newer(&latest, &app.package_info().version.to_string()) { return json!({ "self": false, "status": "uptodate" }); }
            // A direct download of the right file, so nobody has to visit the release page
            let want = if cfg!(target_os = "android") { "_android.apk" } else if cfg!(target_os = "macos") { "_universal.dmg" } else if cfg!(windows) { if portable() { "_x64-portable.exe" } else { "_x64-setup.exe" } } else { "_amd64.deb" };
            let direct = rel["assets"].as_array().and_then(|a| a.iter().find(|x| x["name"].as_str().is_some_and(|n| n.ends_with(want)))).and_then(|x| x["browser_download_url"].as_str()).map(str::to_string);
            let url = direct.unwrap_or_else(|| rel["html_url"].as_str().unwrap_or("").to_string());
            #[cfg(target_os = "android")]
            if url.ends_with(want) {
                return match apk_update(&app, &latest, &url).await {
                    Ok(()) => json!({ "self": true, "status": "update" }),
                    Err(e) => { crate::send(&app, "update", json!({ "state": "manual", "version": latest, "url": url, "direct": true, "note": e })); json!({ "self": false, "status": "update" }) }
                };
            }
            #[cfg(target_os = "linux")]
            if deb_install() && url.ends_with(want) {
                return match deb_update(&app, &latest, &url).await {
                    Ok(()) => json!({ "self": true, "status": "update" }),
                    Err(e) => { crate::send(&app, "update", json!({ "state": "manual", "version": latest, "url": url, "direct": true, "note": e })); json!({ "self": false, "status": "update" }) }
                };
            }
            crate::send(&app, "update", json!({ "state": "manual", "version": latest, "url": url, "direct": url.ends_with(want) }));
            return json!({ "self": false, "status": "update" });
        }
    }
    json!({ "self": false, "status": "error" })
}

/// Installs a downloaded update. `restart` is false when the app is closing anyway.
#[cfg(mobile)]
pub fn install(_app: &AppHandle, _restart: bool) {}
#[cfg(desktop)]
pub fn install(app: &AppHandle, restart: bool) {
    use tauri::Manager;
    // .deb: installing needs the user's password, so only when they choose Restart, never while quitting
    #[cfg(target_os = "linux")]
    if restart {
        let pending = DEB.lock().unwrap().take();
        if let Some((version, path)) = pending {
            let app = app.clone();
            std::thread::spawn(move || {
                let run = |args: &[&str]| std::process::Command::new("pkexec").args(args).status().map(|s| s.success()).unwrap_or(false);
                let p = path.to_string_lossy().to_string();
                let ok = run(&["apt-get", "install", "-y", &p]) || run(&["dpkg", "-i", &p]);
                if ok { let _ = std::fs::remove_file(&path); app.restart(); }
                else {
                    *DEB.lock().unwrap() = Some((version.clone(), path));
                    crate::send(&app, "update", json!({ "state": "ready", "version": version, "deb": true, "note": "The update wasn't installed. Try again and enter your password when asked." }));
                }
            });
            return;
        }
    }
    let pending = app.state::<Pending>().0.lock().unwrap().take();
    if let Some((u, bytes)) = pending {
        if u.install(bytes).is_ok() && restart { app.restart(); }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn versions() {
        assert!(super::newer("0.2.1", "0.2.0"));
        assert!(super::newer("1.0", "0.9.9"));
        assert!(!super::newer("0.2.0", "0.2.0"));
        assert!(!super::newer("0.1.9", "0.2.0"));
    }
}
