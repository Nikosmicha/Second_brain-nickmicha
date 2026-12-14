//! Model files (.gguf) live in the app's data folder, outside the vault.
//! Downloads resume after an interruption and are checked with sha256.

use crate::fsops::sha256_file;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub const ALLOWED_PREFIX: &str = "https://huggingface.co/";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModel {
    pub file_name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub received_bytes: u64,
    pub total_bytes: u64,
}

/// Only plain names like `qwen3.5-2b.Q4_K_M.gguf`: no folders, no tricks.
pub fn valid_model_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name.ends_with(".gguf")
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

pub fn model_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if !valid_model_name(name) {
        return Err(format!("invalid_model_name:{name}"));
    }
    Ok(dir.join(name))
}

pub fn list(dir: &Path) -> Result<Vec<LocalModel>, String> {
    let mut out = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(e.to_string()),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if valid_model_name(&name) {
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(LocalModel { file_name: name, size_bytes });
        }
    }
    out.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(out)
}

pub fn remove(dir: &Path, name: &str) -> Result<(), String> {
    let path = model_path(dir, name)?;
    for p in [path.clone(), path.with_extension("gguf.part")] {
        match fs::remove_file(&p) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

pub fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("SecondBrain/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

pub fn check_url(url: &str) -> Result<(), String> {
    if url.starts_with(ALLOWED_PREFIX) {
        Ok(())
    } else {
        Err(format!("url_not_allowed:{url}"))
    }
}

pub async fn get_json(url: &str) -> Result<serde_json::Value, String> {
    check_url(url)?;
    let resp = http_client()?.get(url).send().await.map_err(|e| format!("network:{e}"))?;
    let resp = resp.error_for_status().map_err(|e| format!("http:{e}"))?;
    let bytes = resp.bytes().await.map_err(|e| format!("network:{e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("json:{e}"))
}

pub struct DownloadRequest<'a> {
    pub url: &'a str,
    pub file_name: &'a str,
    pub sha256: Option<&'a str>,
    pub size_bytes: Option<u64>,
}

/// Downloads to `<name>.part` (resuming if it exists), verifies, then renames.
pub async fn download(
    dir: &Path,
    req: DownloadRequest<'_>,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(Progress),
) -> Result<(), String> {
    check_url(req.url)?;
    let final_path = model_path(dir, req.file_name)?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part_path = dir.join(format!("{}.part", req.file_name));
    let mut existing = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

    let client = http_client()?;
    let mut request = client.get(req.url);
    if existing > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={existing}-"));
    }
    let mut resp = request.send().await.map_err(|e| format!("network:{e}"))?;
    let status = resp.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        // The partial file is already complete (or bigger than the source): start over.
        let _ = fs::remove_file(&part_path);
        return Err("download_restart_needed".into());
    }
    if !status.is_success() {
        return Err(format!("http:{status}"));
    }
    let resuming = status == reqwest::StatusCode::PARTIAL_CONTENT && existing > 0;
    if !resuming {
        existing = 0;
    }
    let total = existing + resp.content_length().unwrap_or(0);
    let total = req.size_bytes.unwrap_or(total).max(total);

    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .append(resuming)
        .truncate(!resuming)
        .open(&part_path)
        .map_err(|e| e.to_string())?;

    let mut received = existing;
    let mut last_report = Instant::now();
    on_progress(Progress { received_bytes: received, total_bytes: total });
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("network:{e}"))? {
        if cancel.load(Ordering::Relaxed) {
            let _ = file.sync_all();
            return Err("cancelled".into());
        }
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        if last_report.elapsed() >= Duration::from_millis(250) {
            on_progress(Progress { received_bytes: received, total_bytes: total });
            last_report = Instant::now();
        }
    }
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    on_progress(Progress { received_bytes: received, total_bytes: total.max(received) });

    if let Some(expected) = req.sha256 {
        let part = part_path.clone();
        let actual = tauri::async_runtime::spawn_blocking(move || sha256_file(&part))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(&part_path);
            return Err("checksum_mismatch".into());
        }
    }
    fs::rename(&part_path, &final_path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names_are_strict() {
        assert!(valid_model_name("qwen3.5-2b.Q4_K_M.gguf"));
        for bad in ["", "../x.gguf", "a/b.gguf", "x.bin", ".hidden.gguf", "x y.gguf", "κ.gguf"] {
            assert!(!valid_model_name(bad), "{bad}");
        }
    }

    #[test]
    fn only_hugging_face_urls() {
        assert!(check_url("https://huggingface.co/api/models/x/tree/main").is_ok());
        assert!(check_url("http://huggingface.co/x").is_err());
        assert!(check_url("https://huggingface.co.evil.com/x").is_err());
        assert!(check_url("https://example.com/x").is_err());
    }

    #[test]
    fn list_and_remove() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.Q4_K_M.gguf"), b"1234").unwrap();
        fs::write(dir.path().join("a.Q4_K_M.gguf.part"), b"12").unwrap();
        fs::write(dir.path().join("notes.txt"), b"x").unwrap();
        let listed = list(dir.path()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].size_bytes, 4);
        remove(dir.path(), "a.Q4_K_M.gguf").unwrap();
        assert!(list(dir.path()).unwrap().is_empty());
        assert!(!dir.path().join("a.Q4_K_M.gguf.part").exists());
    }
}
