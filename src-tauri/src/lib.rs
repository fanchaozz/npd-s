use std::path::Path;
use std::sync::Mutex;

use npd_core::{drafts, files, format, highlight, search, Data, DraftStore, LanguageInfo, SessionData, Store};
use tauri::{Emitter, Manager, State};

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
fn read_file(path: String, encoding: Option<String>) -> Result<files::FileDoc, String> {
    files::read_with_encoding(Path::new(&path), encoding.as_deref())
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
fn abs_path(path: String) -> String {
    let candidate = Path::new(&path);
    let resolved = std::fs::canonicalize(candidate)
        .or_else(|_| std::env::current_dir().map(|cwd| cwd.join(candidate)))
        .unwrap_or_else(|_| candidate.to_path_buf());
    let text = resolved.to_string_lossy().to_string();
    // Explorer and shells do not accept the Windows verbatim `\\?\` prefix.
    text.strip_prefix("\\\\?\\").map(str::to_string).unwrap_or(text)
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
fn clear_recents(state: State<'_, AppState>) -> Result<Data, String> {
    result_of(&state.store, |s| s.clear_recents())
}

#[tauri::command]
fn forget_recent(state: State<'_, AppState>, path: String) -> Result<Data, String> {
    result_of(&state.store, |s| s.forget_recent(&path))
}

#[tauri::command]
fn set_pinned(state: State<'_, AppState>, path: String, pinned: bool) -> Result<Data, String> {
    result_of(&state.store, |s| s.set_pinned(&path, pinned))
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
fn reorder_groups(state: State<'_, AppState>, ids: Vec<String>) -> Result<Data, String> {
    result_of(&state.store, |s| s.reorder_groups(&ids))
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
fn save_session(state: State<'_, AppState>, session: SessionData) -> Result<(), String> {
    result_of(&state.store, |s| s.save_session(session)).map(|_| ())
}

#[tauri::command]
fn get_session(state: State<'_, AppState>) -> Result<Option<SessionData>, String> {
    let guard = state.store.lock().map_err(|_| "状态锁已损坏".to_string())?;
    Ok(guard.get_session())
}

#[tauri::command]
async fn search_in_files(
    root: String,
    query: String,
    case_sensitive: bool,
) -> Result<search::SearchOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search::search_files(&search::Query {
            root: &root,
            needle: &query,
            case_sensitive,
        })
    })
    .await
    .map_err(|e| format!("搜索失败：{e}"))?
}

#[tauri::command]
fn show_in_folder(path: String) -> Result<(), String> {
    let clean = path.strip_prefix(r"\\?\").unwrap_or(&path).replace('/', "\\");
    let p = Path::new(&clean);
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        if p.exists() {
            Command::new("explorer")
                .arg(format!("/select,{}", clean))
                .spawn()
                .map_err(|e| format!("无法定位文件：{e}"))?;
            Ok(())
        } else if let Some(parent) = p.parent().filter(|p| p.exists()) {
            Command::new("explorer")
                .arg(parent.to_string_lossy().to_string())
                .spawn()
                .map_err(|e| format!("无法打开目录：{e}"))?;
            Ok(())
        } else {
            Err("文件或所在目录不存在".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("不支持的系统".to_string())
    }
}

#[tauri::command]
fn initial_files(files: State<'_, OpenedFromCli>) -> Vec<String> {
    files.0.clone()
}

/// Relative CLI arguments would otherwise land in recents verbatim and split the
/// sidebar tree into a relative root next to the absolute one.
fn absolute(path: &str) -> String {
    let candidate = Path::new(path);
    if candidate.is_absolute() {
        return path.to_string();
    }
    std::env::current_dir()
        .map(|cwd| cwd.join(candidate).to_string_lossy().to_string())
        .unwrap_or_else(|_| path.to_string())
}

fn files_from_args<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .map(|a| a.as_ref().to_string())
        .filter(|a| !a.starts_with('-'))
        .filter(|a| Path::new(a).is_file())
        .map(|a| absolute(&a))
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must come first so a second launch hands its arguments to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            // argv[0] is the executable itself, which is not a file to open.
            let paths = files_from_args(argv.into_iter().skip(1));
            if !paths.is_empty() {
                let _ = app.emit("open_files", paths);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            app.manage(AppState {
                store: Mutex::new(Store::open(config_dir.join("state.json"))),
                drafts: DraftStore::new(drafts::default_dir(&config_dir)),
            });
            let args = files_from_args(std::env::args().skip(1));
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
            abs_path,
            filter_files,
            mtimes,
            record_open,
            forget_recent,
            clear_recents,
            set_pinned,
            create_group,
            rename_group,
            delete_group,
            reorder_groups,
            add_to_group,
            remove_from_group,
            save_session,
            get_session,
            show_in_folder,
            search_in_files,
            initial_files
        ])
        .run(tauri::generate_context!())
        .expect("failed to run npd-s");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_cli_paths_become_absolute() {
        let name = "npd_cli_probe.txt";
        std::fs::write(name, b"x").unwrap();
        let files = files_from_args(vec![name, "--ignored", "missing.txt"]);
        std::fs::remove_file(name).ok();

        assert_eq!(files.len(), 1, "{files:?}");
        assert!(Path::new(&files[0]).is_absolute(), "{}", files[0]);
        assert!(files[0].ends_with(name));
    }
}
