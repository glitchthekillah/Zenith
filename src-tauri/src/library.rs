// Local media: folders the person picks are scanned for music and video, song tags and cover art
// are read from the files, and files are handed to the player through the zlocal:// protocol.
// Only files found by a scan can be served (by id), never an arbitrary path.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

pub const AUDIO: &[&str] = &["mp3", "flac", "m4a", "aac", "ogg", "oga", "opus", "wav", "aif", "aiff", "wma", "alac", "ape", "wv"];
pub const VIDEO: &[&str] = &["mp4", "m4v", "mkv", "webm", "mov", "avi", "wmv", "ts", "m2ts"];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Entry {
    pub id: String,
    pub kind: String, // "audio" or "video"
    pub path: String,
    pub folder: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub track: u32,
    pub disc: u32,
    pub year: u32,
    pub genre: String,
    pub duration: f64,
    pub art: bool,
    pub size: u64,
    pub mtime: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Library {
    pub folders: Vec<String>,
    pub entries: Vec<Entry>,
    pub scanned: u64,
}

pub fn id_of(path: &Path) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.to_string_lossy().hash(&mut h);
    format!("{:016x}", h.finish())
}
fn ext_of(p: &Path) -> String { p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default() }
pub fn kind_of(p: &Path) -> Option<&'static str> {
    let e = ext_of(p);
    if AUDIO.contains(&e.as_str()) { Some("audio") } else if VIDEO.contains(&e.as_str()) { Some("video") } else { None }
}

// Walks a folder (no symlinks, skips hidden folders), at most 200k files so a mistake like picking C:\ can't run forever
fn walk(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 24 || out.len() > 200_000 { return; }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let Ok(ft) = e.file_type() else { continue };
        let p = e.path();
        if ft.is_symlink() { continue; }
        if ft.is_dir() {
            if p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(false) { continue; }
            walk(&p, out, depth + 1);
        } else if ft.is_file() && kind_of(&p).is_some() { out.push(p); }
    }
}

// "Artist - Title" or "01 Title" from a file name, for files without tags
fn from_name(p: &Path) -> (String, String, u32) {
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let digits: String = stem.chars().take_while(|c| c.is_ascii_digit()).collect();
    let track = if !digits.is_empty() && digits.len() <= 3 { digits.parse().unwrap_or(0) } else { 0 };
    let rest = if track > 0 { stem[digits.len()..].trim_start_matches(|c: char| c == ' ' || c == '.' || c == '-' || c == '_').to_string() } else { stem.clone() };
    match rest.split_once(" - ") { Some((a, t)) if track == 0 => (a.trim().to_string(), t.trim().to_string(), 0), _ => (String::new(), rest.trim().to_string(), track) }
}

pub fn read_entry(p: &Path, folder: &str) -> Entry {
    use lofty::prelude::*;
    let meta = fs::metadata(p).ok();
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let mtime = meta.and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let kind = kind_of(p).unwrap_or("audio").to_string();
    let (n_artist, n_title, n_track) = from_name(p);
    let parent = p.parent().and_then(|d| d.file_name()).map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let mut e = Entry { id: id_of(p), kind: kind.clone(), path: p.to_string_lossy().to_string(), folder: folder.to_string(), title: n_title, artist: n_artist, album: if kind == "audio" { parent } else { String::new() }, track: n_track, size, mtime, ..Default::default() };
    if kind == "audio" {
        if let Ok(f) = lofty::read_from_path(p) {
            e.duration = f.properties().duration().as_secs_f64();
            if let Some(t) = f.primary_tag().or_else(|| f.first_tag()) {
                if let Some(v) = t.title() { if !v.trim().is_empty() { e.title = v.trim().to_string(); } }
                if let Some(v) = t.artist() { if !v.trim().is_empty() { e.artist = v.trim().to_string(); } }
                if let Some(v) = t.album() { if !v.trim().is_empty() { e.album = v.trim().to_string(); } }
                if let Some(v) = t.get_string(&lofty::tag::ItemKey::AlbumArtist) { e.album_artist = v.trim().to_string(); }
                if let Some(v) = t.genre() { e.genre = v.trim().to_string(); }
                e.track = t.track().unwrap_or(e.track);
                e.disc = t.disk().unwrap_or(0);
                e.year = t.year().unwrap_or(0);
                e.art = !t.pictures().is_empty();
            }
        }
        if !e.art { e.art = folder_art(p).is_some(); }
    }
    if e.album_artist.is_empty() { e.album_artist = e.artist.clone(); }
    e
}

// cover.jpg / folder.jpg next to the songs, when the files have no picture inside
fn folder_art(p: &Path) -> Option<PathBuf> {
    let dir = p.parent()?;
    for n in ["cover.jpg", "cover.png", "folder.jpg", "folder.png", "front.jpg", "front.png", "Cover.jpg", "Folder.jpg", "AlbumArt.jpg"] { let c = dir.join(n); if c.is_file() { return Some(c); } }
    None
}
pub fn art(p: &Path) -> Option<(String, Vec<u8>)> {
    if let Ok(f) = lofty::read_from_path(p) {
        use lofty::prelude::*;
        if let Some(pic) = f.primary_tag().or_else(|| f.first_tag()).and_then(|t| t.pictures().first().cloned()) {
            let mime = pic.mime_type().map(|m| m.as_str().to_string()).unwrap_or_else(|| "image/jpeg".into());
            return Some((mime, pic.data().to_vec()));
        }
    }
    let c = folder_art(p)?;
    let mime = if ext_of(&c) == "png" { "image/png" } else { "image/jpeg" };
    fs::read(c).ok().map(|b| (mime.to_string(), b))
}

// A rescan reuses what it already knows about files that haven't changed
pub fn scan(folders: &[String], old: &[Entry]) -> Vec<Entry> {
    let known: HashMap<&str, &Entry> = old.iter().map(|e| (e.path.as_str(), e)).collect();
    let mut out = Vec::new();
    for f in folders {
        let mut files = Vec::new();
        walk(Path::new(f), &mut files, 0);
        for p in files {
            let ps = p.to_string_lossy();
            if let Some(k) = known.get(ps.as_ref()) {
                if let Ok(m) = fs::metadata(&p) {
                    let mt = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                    if m.len() == k.size && mt == k.mtime { out.push((*k).clone()); continue; }
                }
            }
            out.push(read_entry(&p, f));
        }
    }
    out.sort_by(|a, b| (a.album_artist.to_lowercase(), a.album.to_lowercase(), a.disc, a.track, a.title.to_lowercase()).cmp(&(b.album_artist.to_lowercase(), b.album.to_lowercase(), b.disc, b.track, b.title.to_lowercase())));
    out.dedup_by(|a, b| a.id == b.id);
    out
}

pub fn mime_of(p: &Path) -> &'static str {
    match ext_of(p).as_str() {
        "mp3" => "audio/mpeg", "flac" => "audio/flac", "m4a" | "alac" | "aac" => "audio/mp4", "ogg" | "oga" => "audio/ogg", "opus" => "audio/ogg", "wav" => "audio/wav",
        "aif" | "aiff" => "audio/aiff", "wma" => "audio/x-ms-wma", "mp4" | "m4v" => "video/mp4", "webm" => "video/webm", "mkv" => "video/x-matroska", "mov" => "video/quicktime",
        "avi" => "video/x-msvideo", "ts" | "m2ts" => "video/mp2t", _ => "application/octet-stream",
    }
}

pub struct Slice { pub status: u16, pub start: u64, pub end: u64, pub total: u64, pub body: Vec<u8> }
// One HTTP range (or the whole file, for small ones); big files come in pieces of at most 4 MB so video and seeking start fast
pub fn read_range(p: &Path, range: Option<&str>) -> std::io::Result<Slice> {
    const CHUNK: u64 = 4 * 1024 * 1024;
    let mut f = fs::File::open(p)?;
    let total = f.metadata()?.len();
    let (mut start, mut end, partial) = match range.and_then(|r| r.trim().strip_prefix("bytes=")).and_then(|r| r.split(',').next()) {
        Some(r) => {
            let (a, b) = r.split_once('-').unwrap_or((r, ""));
            if a.is_empty() { let n: u64 = b.parse().unwrap_or(0).min(total); (total - n, total.saturating_sub(1), true) }
            else { let s: u64 = a.parse().unwrap_or(0); let e: u64 = b.parse().unwrap_or(total.saturating_sub(1)); (s, e.min(total.saturating_sub(1)), true) }
        }
        None => (0, total.saturating_sub(1), false),
    };
    if total == 0 || start >= total { return Ok(Slice { status: 416, start: 0, end: 0, total, body: Vec::new() }); }
    if !partial && total <= CHUNK * 8 { start = 0; end = total - 1; } else if end - start + 1 > CHUNK { end = start + CHUNK - 1; }
    let mut body = vec![0u8; (end - start + 1) as usize];
    f.seek(SeekFrom::Start(start))?;
    f.read_exact(&mut body)?;
    Ok(Slice { status: if partial || end + 1 < total { 206 } else { 200 }, start, end, total, body })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_without_tags() {
        assert_eq!(from_name(Path::new("/m/03 - Airbag.flac")), (String::new(), "Airbag".into(), 3));
        assert_eq!(from_name(Path::new("/m/Radiohead - Lucky.mp3")), ("Radiohead".into(), "Lucky".into(), 0));
        assert_eq!(from_name(Path::new("/m/1989.mp3")).1, "1989"); // a year-like name isn't a track number
    }
    #[test]
    fn ranges() {
        let dir = std::env::temp_dir().join("zenith-lib-test"); let _ = fs::create_dir_all(&dir);
        let p = dir.join("a.bin"); fs::write(&p, (0..100u8).collect::<Vec<_>>()).unwrap();
        let s = read_range(&p, Some("bytes=10-19")).unwrap(); assert_eq!((s.status, s.start, s.end, s.body[0], s.body.len()), (206, 10, 19, 10, 10));
        let s = read_range(&p, Some("bytes=90-")).unwrap(); assert_eq!((s.start, s.end, s.body.len()), (90, 99, 10));
        let s = read_range(&p, Some("bytes=-5")).unwrap(); assert_eq!((s.start, s.end), (95, 99));
        let s = read_range(&p, None).unwrap(); assert_eq!((s.status, s.body.len()), (200, 100));
        assert_eq!(read_range(&p, Some("bytes=500-")).unwrap().status, 416);
    }
}
