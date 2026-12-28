import type { AppData, Draft, FileDoc, Highlight, LanguageInfo, OpenTarget, SaveResult } from "../types";

const internals = "__TAURI_INTERNALS__" in window;

export const isDesktop = internals;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

async function mock(): Promise<typeof import("./mock")> {
  return import("./mock");
}

export async function appState(): Promise<AppData> {
  return internals ? call<AppData>("app_state") : (await mock()).mockState();
}

export async function readFile(path: string, encoding?: string): Promise<FileDoc> {
  return internals ? call<FileDoc>("read_file", { path, encoding }) : (await mock()).mockRead(path);
}

export async function saveFile(
  path: string,
  text: string,
  mtimeMs: number,
  encoding: string,
  eol: string,
  force = false,
): Promise<SaveResult> {
  return internals
    ? call<SaveResult>("save_file", { path, text, mtimeMs, encoding, eol, force })
    : (await mock()).mockSave(path, text, mtimeMs, force);
}

export async function highlightText(
  path: string,
  text: string,
  language: string | null,
): Promise<Highlight> {
  return internals
    ? call<Highlight>("highlight_text", { path, text, language })
    : (await mock()).mockHighlight(path, text, language);
}

export async function saveFileAs(
  path: string,
  text: string,
  encoding: string,
  eol: string,
): Promise<SaveResult> {
  return internals
    ? call<SaveResult>("save_file_as", { path, text, encoding, eol })
    : (await mock()).mockSave(path, text, 0, true);
}

export async function formatText(
  path: string,
  text: string,
  language: string | null,
): Promise<string> {
  return internals
    ? call<string>("format_text", { path, text, language })
    : (await mock()).mockFormatText(path, text, language);
}

export async function languages(): Promise<LanguageInfo[]> {
  return internals ? call<LanguageInfo[]>("languages") : (await mock()).mockLanguages();
}

export async function draftList(): Promise<Draft[]> {
  return internals ? call<Draft[]>("draft_list") : (await mock()).mockDraftList();
}

export async function draftSave(
  id: string,
  name: string,
  text: string,
  language: string | null,
  docType: string,
): Promise<void> {
  if (!internals) return (await mock()).mockDraftSave(id, name, text, language, docType);
  await call<void>("draft_save", { id, name, text, language, docType });
}

export async function draftDelete(id: string): Promise<void> {
  if (!internals) return (await mock()).mockDraftDelete(id);
  await call<void>("draft_delete", { id });
}

/** Resolves symlinks and relative segments so the result can be pasted into Explorer. */
export async function absPath(path: string): Promise<string> {
  return internals ? call<string>("abs_path", { path }) : path;
}

/** Drops directories and missing paths, so only openable files reach the tabs. */
export async function filterFiles(paths: string[]): Promise<string[]> {
  return internals ? call<string[]>("filter_files", { paths }) : paths;
}

export async function mtimes(paths: string[]): Promise<(number | null)[]> {
  return internals ? call<(number | null)[]>("mtimes", { paths }) : (await mock()).mockMtimes(paths);
}

export async function recordOpen(path: string): Promise<AppData> {
  return internals ? call<AppData>("record_open", { path }) : (await mock()).mockRecordOpen(path);
}

export async function clearRecents(): Promise<AppData> {
  return internals ? call<AppData>("clear_recents") : (await mock()).mockClearRecents();
}

export async function forgetRecent(path: string): Promise<AppData> {
  return internals ? call<AppData>("forget_recent", { path }) : (await mock()).mockForgetRecent(path);
}

export async function setPinned(path: string, pinned: boolean): Promise<AppData> {
  if (!internals) return (await mock()).mockSetPinned(path, pinned);
  return call<AppData>("set_pinned", { path, pinned });
}

export async function createGroup(name: string, path?: string): Promise<AppData> {
  return internals
    ? call<AppData>("create_group", { name, path: path ?? null })
    : (await mock()).mockCreateGroup(name, path);
}

export async function renameGroup(id: string, name: string): Promise<AppData> {
  return internals ? call<AppData>("rename_group", { id, name }) : (await mock()).mockRenameGroup(id, name);
}

export async function reorderGroups(ids: string[]): Promise<AppData> {
  return internals ? call<AppData>("reorder_groups", { ids }) : (await mock()).mockReorderGroups(ids);
}

export async function reorderGroupItems(id: string, items: string[]): Promise<AppData> {
  return internals
    ? call<AppData>("reorder_group_items", { id, items })
    : (await mock()).mockReorderGroupItems(id, items);
}

export async function deleteGroup(id: string): Promise<AppData> {
  return internals ? call<AppData>("delete_group", { id }) : (await mock()).mockDeleteGroup(id);
}

export async function addToGroup(id: string, path: string): Promise<AppData> {
  return internals ? call<AppData>("add_to_group", { id, path }) : (await mock()).mockAddToGroup(id, path);
}

export async function removeFromGroup(id: string, path: string): Promise<AppData> {
  return internals
    ? call<AppData>("remove_from_group", { id, path })
    : (await mock()).mockRemoveFromGroup(id, path);
}

export async function initialFiles(): Promise<OpenTarget[]> {
  return internals ? call<OpenTarget[]>("initial_files") : (await mock()).mockInitialFiles();
}

export async function pickFile(): Promise<string | null> {
  if (!internals) {
    return (await mock()).mockPickFile();
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    multiple: false,
    directory: false,
    title: "打开文件",
  });
  return typeof picked === "string" ? picked : null;
}

export async function pickFolder(): Promise<string | null> {
  if (!internals) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ multiple: false, directory: true, title: "选择搜索范围" });
  return typeof picked === "string" ? picked : null;
}

export async function searchFiles(
  root: string,
  query: string,
  caseSensitive: boolean,
): Promise<import("../types").SearchOutcome> {
  if (!internals) return (await mock()).mockSearchFiles(root, query, caseSensitive);
  const outcome = await call<import("../types").SearchOutcome>("search_in_files", {
    root,
    query,
    caseSensitive,
  });
  return { ...outcome, root };
}

export async function pickSavePath(defaultName: string): Promise<string | null> {
  if (!internals) {
    return `C:/samples/${defaultName}`;
  }
  const { save } = await import("@tauri-apps/plugin-dialog");
  const picked = await save({ defaultPath: defaultName, title: "保存为" });
  return typeof picked === "string" ? picked : null;
}

export async function confirmDialog(message: string, title = "确认"): Promise<boolean> {
  if (!internals) {
    return window.confirm(`${title}\n\n${message}`);
  }
  const { ask } = await import("@tauri-apps/plugin-dialog");
  return ask(message, { title });
}

export async function showInFolder(path: string): Promise<void> {
  if (!internals) return;
  await call<void>("show_in_folder", { path });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!internals) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await call<void>("open_external_url", { url });
}

export async function saveSession(session: import("../types").SessionData): Promise<void> {
  if (!internals) {
    try {
      localStorage.setItem("npds.mock.session", JSON.stringify(session));
    } catch {
      /* ignore */
    }
    return;
  }
  await call<void>("save_session", { session });
}

export async function getSession(): Promise<import("../types").SessionData | null> {
  if (!internals) {
    try {
      const raw = localStorage.getItem("npds.mock.session");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  return call<import("../types").SessionData | null>("get_session");
}


