use std::path::Path;
use std::sync::Mutex;

use npd_core::{drafts, files, format, highlight, Data, DraftStore, LanguageInfo, Store};
use tauri::{Manager, State};

struct AppState {
    store: Mutex<Store>,
    drafts: DraftStore,
}

struct OpenedFromCli(Vec<String>);

fn result_of(store: &Mutex<Store>, f: impl FnOnce(&mut Store) -> Result<(), String>) -> Result<Data, String> {
    let mut guard = store.lock().map_err(|_| "状态锁已损坏".to_string())?;
    f(&mut guard)?;
    Ok(guard.data().clone())
}

#[tauri::command]
fn app_state(state: State<'_, AppState>) -> Result<Data, String> {
    let guard = state.store.lock().map_err(|_| "状态锁已损坏".to_string())?;
    Ok(guard.data().clone())
}

#[tauri::command]
fn read_file(path: String) -> Result<files::FileDoc, String> {
    files::read(Path::new(&path))
}

#[tauri::command]
fn save_file(
    path: String,
    text: String,
    mtime_ms: u64,
    encoding: String,
    eol: String,
    force: bool,
) -> Result<files::SaveResult, String> {
    files::save(Path::new(&path), &text, mtime_ms, &encoding, &eol, force)
}

#[tauri::command]
fn highlight_text(path: String, text: String, language: Option<String>) -> highlight::Highlight {
    highlight::highlight(&path, &text, language.as_deref())
}

#[tauri::command]
fn format_text(path: String, text: String, language: Option<String>) -> Result<String, String> {
    format::format(&path, &text, language.as_deref())
}

#[tauri::command]
fn languages() -> Vec<LanguageInfo> {
    highlight::languages()
}

#[tauri::command]
fn save_file_as(path: String, text: String, encoding: String, eol: String) -> Result<files::SaveResult, String> {
    files::save(Path::new(&path), &text, 0, &encoding, &eol, true)
}

#[tauri::command]
fn draft_list(state: State<'_, AppState>) -> Vec<npd_core::Draft> {
    state.drafts.list()
}

#[tauri::command]
fn draft_save(
    state: State<'_, AppState>,
    id: String,
    name: String,
    text: String,
    language: Option<String>,
    doc_type: Option<String>,
) -> Result<(), String> {
    state
        .drafts
        .save(&id, &name, &text, language.as_deref(), doc_type.as_deref())
}

#[tauri::command]
fn draft_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.drafts.delete(&id)
}

#[tauri::command]
fn filter_files(paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|p| Path::new(p).is_file())
        .collect()
}

#[tauri::command]
fn mtimes(paths: Vec<String>) -> Vec<Option<u64>> {
    paths
        .iter()
        .map(|p| files::mtime_of(Path::new(p)))
        .collect()
}

#[tauri::command]
fn record_open(state: State<'_, AppState>, path: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.record_open(&path))
}

#[tauri::command]
fn forget_recent(state: State<'_, AppState>, path: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.forget_recent(&path))
}

#[tauri::command]
fn create_group(state: State<'_, AppState>, name: String, path: Option<String>) -> Result<Data, String> {
    result_of(&state.store, |s| s.create_group(&name, path.as_deref()).map(|_| ()))
}

#[tauri::command]
fn rename_group(state: State<'_, AppState>, id: String, name: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.rename_group(&id, &name))
}

#[tauri::command]
fn delete_group(state: State<'_, AppState>, id: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.delete_group(&id))
}

#[tauri::command]
fn add_to_group(state: State<'_, AppState>, id: String, path: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.add_to_group(&id, &path))
}

#[tauri::command]
fn remove_from_group(state: State<'_, AppState>, id: String, path: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.remove_from_group(&id, &path))
}

#[tauri::command]
fn initial_files(files: State<'_, OpenedFromCli>) -> Vec<String> {
    files.0.clone()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            app.manage(AppState {
                store: Mutex::new(Store::open(config_dir.join("state.json"))),
                drafts: DraftStore::new(drafts::default_dir(&config_dir)),
            });
            let args = std::env::args()
                .skip(1)
                .filter(|a| !a.starts_with('-'))
                .filter(|a| Path::new(a).is_file())
                .collect();
            app.manage(OpenedFromCli(args));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_state,
            read_file,
            save_file,
            highlight_text,
            languages,
            format_text,
            save_file_as,
            draft_list,
            draft_save,
            draft_delete,
            filter_files,
            mtimes,
            record_open,
            forget_recent,
            create_group,
            rename_group,
            delete_group,
            add_to_group,
            remove_from_group,
            initial_files
        ])
        .run(tauri::generate_context!())
        .expect("failed to run npd-s");
}
