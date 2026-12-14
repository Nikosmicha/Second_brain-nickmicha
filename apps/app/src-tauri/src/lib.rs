//! Second Brain — native layer. The UI and the core logic are TypeScript; this
//! crate gives them safe access to files, SQLite and the on-device AI model.

mod db;
mod fsops;
mod llm;
mod models;
mod sys;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

type CmdResult<T> = Result<T, String>;

pub struct AppState {
    vault_root: Mutex<PathBuf>,
    db: Mutex<Option<Connection>>,
    config_file: PathBuf,
    models_dir: PathBuf,
    llm: llm::LlmState,
    download_cancel: Arc<AtomicBool>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    vault_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultInfo {
    path: String,
    can_choose_folder: bool,
}

fn default_vault(app: &AppHandle) -> tauri::Result<PathBuf> {
    let app_storage = app.path().app_data_dir()?.join("vault");
    if cfg!(target_os = "android") {
        // Private app storage on the phone. Backed up by sync later (Phase 5).
        return Ok(app_storage);
    }
    // Documents folder; some systems have none configured, so fall back step by step.
    let folder = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir().map(|h| h.join("Documents")))
        .map(|d| d.join("Second Brain"))
        .unwrap_or(app_storage);
    Ok(folder)
}

impl AppState {
    fn init(app: &AppHandle) -> tauri::Result<Self> {
        let config_dir = app.path().app_config_dir()?;
        let config_file = config_dir.join("settings.json");
        let settings: Settings = std::fs::read(&config_file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let vault = settings.vault_path.map(PathBuf::from).unwrap_or(default_vault(app)?);
        std::fs::create_dir_all(&vault)?;
        Ok(Self {
            vault_root: Mutex::new(vault),
            db: Mutex::new(None),
            config_file,
            models_dir: app.path().app_data_dir()?.join("models"),
            llm: llm::LlmState::default(),
            download_cancel: Arc::new(AtomicBool::new(false)),
        })
    }

    fn root(&self) -> PathBuf {
        self.vault_root.lock().expect("vault lock").clone()
    }

    fn with_db<T>(&self, f: impl FnOnce(&mut Connection) -> CmdResult<T>) -> CmdResult<T> {
        let mut guard = self.db.lock().map_err(|_| "db lock poisoned".to_string())?;
        if guard.is_none() {
            *guard = Some(db::open(&self.root().join(".kos").join("index.sqlite"))?);
        }
        f(guard.as_mut().expect("db just opened"))
    }
}

fn fs_err(e: fsops::FsError) -> String {
    e.to_message()
}

// ---------- vault ----------

#[tauri::command]
fn vault_info(state: State<'_, AppState>) -> VaultInfo {
    VaultInfo { path: state.root().to_string_lossy().into_owned(), can_choose_folder: !cfg!(target_os = "android") }
}

#[tauri::command]
fn vault_set_folder(state: State<'_, AppState>, path: String) -> CmdResult<VaultInfo> {
    if cfg!(target_os = "android") {
        return Err("not_supported_on_android".into());
    }
    let folder = PathBuf::from(&path);
    if !folder.is_absolute() {
        return Err("folder must be absolute".into());
    }
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    // Close the old index before switching.
    *state.db.lock().map_err(|_| "db lock poisoned")? = None;
    *state.vault_root.lock().map_err(|_| "vault lock poisoned")? = folder.clone();
    let settings = Settings { vault_path: Some(path) };
    if let Some(dir) = state.config_file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fsops::write_atomic(&state.config_file, &json, None).map_err(fs_err)?;
    Ok(VaultInfo { path: folder.to_string_lossy().into_owned(), can_choose_folder: true })
}

#[tauri::command]
fn fs_list_markdown(state: State<'_, AppState>) -> CmdResult<Vec<fsops::FileEntry>> {
    fsops::list_markdown(&state.root()).map_err(fs_err)
}

#[tauri::command]
fn fs_read_text(state: State<'_, AppState>, path: String) -> CmdResult<String> {
    let full = fsops::safe_join(&state.root(), &path).map_err(fs_err)?;
    fsops::read_text(&full).map_err(fs_err)
}

#[tauri::command]
fn fs_hash_of(state: State<'_, AppState>, path: String) -> CmdResult<Option<String>> {
    let full = fsops::safe_join(&state.root(), &path).map_err(fs_err)?;
    fsops::hash_of(&full).map_err(fs_err)
}

#[tauri::command]
fn fs_write_atomic(
    state: State<'_, AppState>,
    path: String,
    content: String,
    check: bool,
    expected_hash: Option<String>,
) -> CmdResult<()> {
    let full = fsops::safe_join(&state.root(), &path).map_err(fs_err)?;
    let expected = if check { Some(expected_hash.as_deref()) } else { None };
    fsops::write_atomic(&full, &content, expected).map_err(fs_err)
}

#[tauri::command]
fn fs_trash(state: State<'_, AppState>, path: String) -> CmdResult<()> {
    fsops::trash(&state.root(), &path).map_err(fs_err)
}

// ---------- index (SQLite) ----------

#[tauri::command]
fn db_exec(state: State<'_, AppState>, sql: String) -> CmdResult<()> {
    state.with_db(|c| db::exec(c, &sql))
}

#[tauri::command]
fn db_all(
    state: State<'_, AppState>,
    sql: String,
    params: Vec<serde_json::Value>,
) -> CmdResult<Vec<serde_json::Map<String, serde_json::Value>>> {
    state.with_db(|c| db::all(c, &sql, &params))
}

#[tauri::command]
fn db_batch(state: State<'_, AppState>, statements: Vec<db::Statement>) -> CmdResult<()> {
    state.with_db(|c| db::batch(c, &statements))
}

// ---------- network (Hugging Face only) ----------

#[tauri::command]
async fn net_get_json(url: String) -> CmdResult<serde_json::Value> {
    models::get_json(&url).await
}

// ---------- models ----------

#[tauri::command]
fn models_list(state: State<'_, AppState>) -> CmdResult<Vec<models::LocalModel>> {
    models::list(&state.models_dir)
}

#[tauri::command]
async fn models_download(
    state: State<'_, AppState>,
    url: String,
    file_name: String,
    sha256: Option<String>,
    size_bytes: Option<u64>,
    on_progress: Channel<models::Progress>,
) -> CmdResult<()> {
    state.download_cancel.store(false, Ordering::Relaxed);
    let request = models::DownloadRequest {
        url: &url,
        file_name: &file_name,
        sha256: sha256.as_deref(),
        size_bytes,
    };
    models::download(&state.models_dir, request, &state.download_cancel, |p| {
        let _ = on_progress.send(p);
    })
    .await
}

#[tauri::command]
fn models_cancel_download(state: State<'_, AppState>) {
    state.download_cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn models_remove(state: State<'_, AppState>, file_name: String) -> CmdResult<()> {
    let mut loaded = state.llm.loaded.lock().map_err(|_| "llm lock poisoned")?;
    if loaded.as_ref().is_some_and(|l| l.file_name == file_name) {
        *loaded = None;
    }
    drop(loaded);
    models::remove(&state.models_dir, &file_name)
}

// ---------- AI model ----------

#[tauri::command]
async fn llm_load(app: AppHandle, file_name: String, n_ctx: u32, n_threads: i32) -> CmdResult<llm::LoadResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = models::model_path(&state.models_dir, &file_name)?;
        let backend = state.llm.backend()?;
        // Free the previous model first: two models may not fit in RAM.
        *state.llm.loaded.lock().map_err(|_| "llm lock poisoned")? = None;
        let (loaded, result) = llm::load(backend, &path, &file_name, n_ctx, n_threads)?;
        *state.llm.loaded.lock().map_err(|_| "llm lock poisoned")? = Some(Arc::new(loaded));
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn llm_unload(state: State<'_, AppState>) -> CmdResult<()> {
    *state.llm.loaded.lock().map_err(|_| "llm lock poisoned")? = None;
    Ok(())
}

#[tauri::command]
fn llm_loaded(state: State<'_, AppState>) -> CmdResult<Option<String>> {
    Ok(state.llm.loaded.lock().map_err(|_| "llm lock poisoned")?.as_ref().map(|l| l.file_name.clone()))
}

#[tauri::command]
async fn llm_generate(
    app: AppHandle,
    prompt: String,
    max_tokens: u32,
    temperature: f32,
    seed: Option<u32>,
    on_text: Channel<String>,
) -> CmdResult<llm::GenerateStats> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _busy = state.llm.busy.lock().map_err(|_| "llm busy lock poisoned")?;
        let loaded = state
            .llm
            .loaded
            .lock()
            .map_err(|_| "llm lock poisoned")?
            .clone()
            .ok_or("no_model_loaded")?;
        let backend = state.llm.backend()?;
        state.llm.cancel.store(false, Ordering::Relaxed);
        let options = llm::GenerateOptions { max_tokens, temperature, seed: seed.unwrap_or(42) };
        llm::generate(backend, &loaded, &prompt, &options, &state.llm.cancel, |t| {
            let _ = on_text.send(t.to_string());
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn llm_cancel(state: State<'_, AppState>) {
    state.llm.cancel.store(true, Ordering::Relaxed);
}

// ---------- device ----------

#[tauri::command]
fn sys_info(app: AppHandle) -> sys::SysInfo {
    sys::info(&app.package_info().version.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let state = AppState::init(app.handle())?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_info,
            vault_set_folder,
            fs_list_markdown,
            fs_read_text,
            fs_hash_of,
            fs_write_atomic,
            fs_trash,
            db_exec,
            db_all,
            db_batch,
            net_get_json,
            models_list,
            models_download,
            models_cancel_download,
            models_remove,
            llm_load,
            llm_unload,
            llm_loaded,
            llm_generate,
            llm_cancel,
            sys_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Second Brain");
}
