use std::path::Path;
use std::sync::Mutex;

use npd_core::deeplink::{self, OpenTarget};
use npd_core::{drafts, files, format, highlight, search, Data, DraftStore, LanguageInfo, SessionData, Store};
use tauri::{Emitter, Manager, State};

struct AppState {
    store: Mutex<Store>,
    drafts: DraftStore,
}

struct OpenedFromCli(Vec<OpenTarget>);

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
async fn read_file(path: String, encoding: Option<String>) -> Result<files::FileDoc, String> {
    tauri::async_runtime::spawn_blocking(move || {
        files::read_with_encoding(Path::new(&path), encoding.as_deref())
    })
    .await
    .map_err(|e| format!("读取失败：{e}"))?
}

#[tauri::command]
async fn save_file(
    path: String,
    text: String,
    mtime_ms: u64,
    encoding: String,
    eol: String,
    force: bool,
) -> Result<files::SaveResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        files::save(Path::new(&path), &text, mtime_ms, &encoding, &eol, force)
    })
    .await
    .map_err(|e| format!("保存失败：{e}"))?
}

#[tauri::command]
async fn highlight_text(
    path: String,
    text: String,
    language: Option<String>,
) -> Result<highlight::Highlight, String> {
    tauri::async_runtime::spawn_blocking(move || {
        highlight::highlight(&path, &text, language.as_deref())
    })
    .await
    .map_err(|e| format!("语法高亮失败：{e}"))
}

#[tauri::command]
async fn format_text(
    path: String,
    text: String,
    language: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        format::format(&path, &text, language.as_deref())
    })
    .await
    .map_err(|e| format!("格式化失败：{e}"))?
}

#[tauri::command]
fn languages() -> Vec<LanguageInfo> {
    highlight::languages()
}

#[tauri::command]
async fn save_file_as(path: String, text: String, encoding: String, eol: String) -> Result<files::SaveResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        files::save(Path::new(&path), &text, 0, &encoding, &eol, true)
    })
    .await
    .map_err(|e| format!("保存失败：{e}"))?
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
fn reorder_group_items(state: State<'_, AppState>, id: String, items: Vec<String>) -> Result<Data, String> {
    result_of(&state.store, |s| s.reorder_group_items(&id, &items))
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
fn open_external_url(url: String) -> Result<(), String> {
    let url = url.trim();
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return Err("仅支持打开 http/https/mailto 链接".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("不支持的系统".to_string())
    }
}

#[tauri::command]
fn initial_files(files: State<'_, OpenedFromCli>) -> Vec<OpenTarget> {
    files.0.clone()
}

/// 把当前 exe 注册为 `npds://` 协议处理器（HKCU，免管理员）；存在即覆盖，
/// 这样便携版被挪到别的目录后下次启动会自动指向新位置。
#[cfg(windows)]
fn register_protocol() -> std::io::Result<()> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let exe = std::env::current_exe()?;
    let exe = exe.to_string_lossy();
    let exe = exe.strip_prefix(r"\\?\").unwrap_or(&exe);
    let base = format!(r"Software\Classes\{}", deeplink::SCHEME);

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu.create_subkey(&base)?;
    key.set_value("", &"URL:npd-s Protocol")?;
    key.set_value("URL Protocol", &"")?;
    let (icon, _) = key.create_subkey("DefaultIcon")?;
    icon.set_value("", &format!("{},0", exe))?;
    let (command, _) = key.create_subkey(r"shell\open\command")?;
    command.set_value("", &format!("\"{}\" \"%1\"", exe))?;
    Ok(())
}

#[cfg(not(windows))]
fn register_protocol() -> std::io::Result<()> {
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must come first so a second launch hands its arguments to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            // argv[0] is the executable itself, which is not a file to open.
            let targets = deeplink::targets_from_args(argv.into_iter().skip(1), Path::new(&cwd));
            if !targets.is_empty() {
                let _ = app.emit("open_files", targets);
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
            let _ = register_protocol();
            let cwd = std::env::current_dir().unwrap_or_default();
            let args = deeplink::targets_from_args(std::env::args().skip(1), &cwd);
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
            reorder_group_items,
            add_to_group,
            remove_from_group,
            save_session,
            get_session,
            show_in_folder,
            open_external_url,
            search_in_files,
            initial_files
        ])
        .run(tauri::generate_context!())
        .expect("failed to run npd-s");
}


