//! Vault file operations. Every path from the UI is relative and checked here
//! again (the TypeScript side checks too): nothing can leave the vault folder.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, PartialEq)]
pub enum FsError {
    InvalidPath(String),
    /// The file on disk is not the version the caller expected. Holds the disk hash (None = missing).
    Conflict(Option<String>),
    Io(String),
}

impl FsError {
    /// Stable strings the TypeScript side understands.
    pub fn to_message(&self) -> String {
        match self {
            FsError::InvalidPath(p) => format!("invalid_path:{p}"),
            FsError::Conflict(Some(h)) => format!("conflict:{h}"),
            FsError::Conflict(None) => "conflict:".to_string(),
            FsError::Io(e) => format!("io:{e}"),
        }
    }
}

impl From<std::io::Error> for FsError {
    fn from(e: std::io::Error) -> Self {
        FsError::Io(e.to_string())
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    pub mtime_ms: f64,
}

/// Joins a vault-relative path to the root, refusing anything that could escape it.
pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, FsError> {
    let bad = |why: &str| FsError::InvalidPath(format!("{rel} ({why})"));
    if rel.is_empty() {
        return Err(bad("empty"));
    }
    if rel.starts_with('/') || rel.contains('\\') {
        return Err(bad("absolute or backslash"));
    }
    let mut out = root.to_path_buf();
    for (i, part) in rel.split('/').enumerate() {
        if part.is_empty() || part == "." || part == ".." {
            return Err(bad("dot or empty segment"));
        }
        if part.chars().any(|c| c.is_control() || matches!(c, ':' | '<' | '>' | '"' | '|' | '?' | '*')) {
            return Err(bad("forbidden character"));
        }
        if i == 0 && part == ".kos" {
            return Err(bad("app folder"));
        }
        out.push(part);
    }
    Ok(out)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// sha256 of a whole file, streamed (works for multi-GB model files).
pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

pub fn hash_of(path: &Path) -> Result<Option<String>, FsError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(sha256_hex(&bytes))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn read_text(path: &Path) -> Result<String, FsError> {
    let bytes = fs::read(path)?;
    String::from_utf8(bytes).map_err(|_| FsError::Io("file is not valid UTF-8".into()))
}

/// Atomic write: temp file in the same folder → flush to disk → rename over the target.
/// `expected`: None = no check; Some(None) = must not exist; Some(Some(hash)) = disk must match.
pub fn write_atomic(target: &Path, content: &str, expected: Option<Option<&str>>) -> Result<(), FsError> {
    if let Some(expected) = expected {
        let disk = hash_of(target)?;
        if disk.as_deref() != expected {
            return Err(FsError::Conflict(disk));
        }
    }
    let dir = target.parent().ok_or_else(|| FsError::Io("no parent folder".into()))?;
    fs::create_dir_all(dir)?;
    let name = target.file_name().and_then(|n| n.to_str()).unwrap_or("note");
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
    let tmp = dir.join(format!(".{name}.tmp-{}-{nanos}", std::process::id()));
    {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
    }
    if let Err(e) = rename_with_retry(&tmp, target) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    sync_dir(dir);
    Ok(())
}

/// On Windows an antivirus or indexer can hold a file for a moment: retry briefly.
fn rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut attempt = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied && attempt < 10 => {
                attempt += 1;
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(e) => return Err(e),
        }
    }
}

#[cfg(unix)]
fn sync_dir(dir: &Path) {
    if let Ok(d) = File::open(dir) {
        let _ = d.sync_all();
    }
}

#[cfg(not(unix))]
fn sync_dir(_dir: &Path) {}

/// All .md files under root, skipping hidden folders/files (like `.kos`).
pub fn list_markdown(root: &Path) -> Result<Vec<FileEntry>, FsError> {
    let mut out = Vec::new();
    walk(root, "", &mut out)?;
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

fn walk(dir: &Path, prefix: &str, out: &mut Vec<FileEntry>) -> Result<(), FsError> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.into()),
    };
    for entry in entries {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_string) else { continue };
        if name.starts_with('.') {
            continue;
        }
        let rel = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
        let ft = entry.file_type()?;
        if ft.is_dir() {
            walk(&entry.path(), &rel, out)?;
        } else if ft.is_file() && name.to_lowercase().ends_with(".md") {
            let meta = entry.metadata()?;
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs_f64() * 1000.0)
                .unwrap_or(0.0);
            out.push(FileEntry { path: rel, size: meta.len(), mtime_ms });
        }
    }
    Ok(())
}

/// Moves a note into `.kos/trash/` (never deletes).
pub fn trash(root: &Path, rel: &str) -> Result<(), FsError> {
    let source = safe_join(root, rel)?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let trash_dir = root.join(".kos").join("trash");
    fs::create_dir_all(&trash_dir)?;
    let dest = trash_dir.join(format!("{stamp}__{}", rel.replace('/', "__")));
    rename_with_retry(&source, &dest)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_join_rejects_escapes() {
        let root = Path::new("/vault");
        for bad in ["", "../x.md", "a/../b.md", "/etc/passwd", "a//b.md", "C:/x.md", "a\\b.md", ".kos/index.sqlite", "a/./b.md"] {
            assert!(safe_join(root, bad).is_err(), "should reject {bad}");
        }
        assert_eq!(safe_join(root, "Σπουδές/Αστικό.md").unwrap(), root.join("Σπουδές").join("Αστικό.md"));
    }

    #[test]
    fn sha256_matches_known_value() {
        // Same value the TypeScript side computes for "abc".
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn atomic_write_roundtrip_and_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let note = safe_join(root, "Σπουδές/Σημείωση.md").unwrap();
        let text = "# Σημείωση\n\nΣωματείο: ένωση 20 προσώπων.\n";

        write_atomic(&note, text, Some(None)).unwrap();
        assert_eq!(read_text(&note).unwrap(), text);
        // Creating again must fail: the file exists now.
        assert!(matches!(write_atomic(&note, "x", Some(None)), Err(FsError::Conflict(Some(_)))));

        let h = hash_of(&note).unwrap().unwrap();
        write_atomic(&note, "v2", Some(Some(&h))).unwrap();
        // Stale hash: refused, and the file keeps v2.
        assert!(matches!(write_atomic(&note, "v3", Some(Some(&h))), Err(FsError::Conflict(_))));
        assert_eq!(read_text(&note).unwrap(), "v2");

        // No temp files left behind.
        let leftovers: Vec<_> = fs::read_dir(note.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn list_skips_hidden_and_non_markdown() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write_atomic(&safe_join(root, "a.md").unwrap(), "a", None).unwrap();
        write_atomic(&safe_join(root, "Φάκελος/b.md").unwrap(), "b", None).unwrap();
        write_atomic(&safe_join(root, "c.txt").unwrap(), "c", None).unwrap();
        fs::create_dir_all(root.join(".kos")).unwrap();
        fs::write(root.join(".kos").join("hidden.md"), "h").unwrap();
        let paths: Vec<_> = list_markdown(root).unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(paths, vec!["a.md".to_string(), "Φάκελος/b.md".to_string()]);
    }

    #[test]
    fn trash_moves_instead_of_deleting() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write_atomic(&safe_join(root, "Φάκελος/x.md").unwrap(), "x", None).unwrap();
        trash(root, "Φάκελος/x.md").unwrap();
        assert!(!root.join("Φάκελος").join("x.md").exists());
        let trashed: Vec<_> = fs::read_dir(root.join(".kos").join("trash")).unwrap().collect();
        assert_eq!(trashed.len(), 1);
    }
}
