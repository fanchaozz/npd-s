import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { EditorView } from "@codemirror/view";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { BoardHost } from "./components/BoardHost";
import { DrawioHost } from "./components/DrawioHost";
import { EditorHost } from "./components/EditorHost";
import { FileIcon, IconOutline, IconSave, IconSettings, IconSidebar } from "./components/Icons";
import { SettingsModal } from "./components/SettingsModal";
import { QuickOpenModal } from "./components/QuickOpenModal";
import { FolderSearch, type SearchTarget } from "./components/FolderSearch";
import { MarkdownPreview } from "./components/MarkdownPreview";
import { OutlinePane } from "./components/OutlinePane";
import { parseOutline, type OutlineEntry } from "./lib/markdown";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { deleteCurrentLines, openGotoLine, openSearchInView, type CursorInfo } from "./editor";
import { CursorStore } from "./lib/cursorStore";
import { copyText } from "./lib/clipboard";
import { BLANK_DRAWIO_XML } from "./lib/drawio";
import * as ipc from "./lib/ipc";
import { applySettings, loadSettings, saveSettings, type UserSettings } from "./lib/settings";
import type { AppData, Highlight, LanguageInfo, OpenTarget, SessionData, Tab } from "./types";

const SIDEBAR_KEY = "npds.sidebar.open";
const WIDTH_KEY = "npds.sidebar.width";
const POLL_MS = 4000;
const OUTLINE_KEY = "npd.markdown.outline";
const OUTLINE_WIDTH_KEY = "npd.markdown.outlineWidth";

let idSeed = 0;

function newTabId(): string {
  idSeed += 1;
  return `t${Date.now().toString(36)}${idSeed}`;
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function docTypeOf(path: string | null): "text" | "board" | "drawio" {
  if (path && /\.excalidraw$/i.test(path)) return "board";
  if (path && /\.drawio$/i.test(path)) return "drawio";
  return "text";
}

function compactDir(path: string | null): string {
  if (!path) return "";
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (index <= 0) return "";
  const dir = path.slice(0, index);
  const isWindows = dir.includes("\\");
  const sep = isWindows ? "\\" : "/";
  const parts = dir.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return dir;
  return `…${sep}${parts.slice(-2).join(sep)}`;
}

function isMarkdownPath(path: string | null): boolean {
  return !!path && /\.(md|markdown)$/i.test(path);
}

function isMarkdownTab(tab: Tab): boolean {
  if (tab.docType !== "text") return false;
  if (tab.language === "markdown" || tab.highlight?.language === "markdown") return true;
  return isMarkdownPath(tab.path);
}

function dirOf(path: string | null): string | null {
  if (!path) return null;
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : null;
}

function getDisplayLanguage(tab: Tab, known: LanguageInfo[]): string {
  if (tab.docType === "board") return "画板";
  if (tab.docType === "drawio") return "draw.io";
  const id = tab.highlight?.language;
  if (!id || id === "-" || id === "plaintext") return "纯文本";
  return known.find((item) => item.id === id)?.name ?? id;
}

function suggestedName(tab: Tab): string {
  if (tab.path) return tab.path;
  if (tab.docType === "board") return `${tab.name}.excalidraw`;
  if (tab.docType === "drawio") return `${tab.name}.drawio`;
  return tab.name.includes(".") ? tab.name : `${tab.name}.txt`;
}

function highlightNote(highlight: Highlight): string | null {
  switch (highlight.skipped) {
    case "file_too_large":
      return "文件超过 256KB，已关闭语法高亮";
    case "too_many_spans":
      return "语法高亮结果过多，已截断";
    case "unsupported":
      return null;
    case "no_spans":
      return null;
    default:
      return null;
  }
}

const FORMATTABLE = new Set(["json", "xml", "html", "yaml", "properties", "sql"]);

function canFormat(tab: Tab): boolean {
  if (tab.docType !== "text") return false;
  return FORMATTABLE.has(tab.language ?? tab.highlight?.language ?? "");
}

function readNumber(key: string, fallback: number): number {
  const raw = localStorage.getItem(key);
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function collectSession(tabs: Tab[], activeId: string | null, cursorStore: CursorStore): SessionData {
  const candidates = tabs.filter(
    (tab) => tab.status === "ready" && (tab.kind === "file" || tab.kind === "untitled"),
  );
  const sessionTabs = candidates.map((tab) => {
    const cursor = cursorStore.get(tab.id);
    return {
      path: tab.path,
      name: tab.name,
      kind: tab.kind,
      doc_type: tab.docType,
      line: cursor?.line,
      col: cursor?.col,
      language: tab.language,
    };
  });
  const activeIndex = candidates.findIndex((tab) => tab.id === activeId);
  return {
    tabs: sessionTabs,
    active_index: activeIndex >= 0 ? activeIndex : undefined,
  };
}

function CursorStatus({
  store,
  activeId,
  onGoto,
}: {
  store: CursorStore;
  activeId: string | null;
  onGoto: (id: string) => void;
}) {
  const cursor = useSyncExternalStore(store.subscribe, () => store.get(activeId));
  return (
    <button
      type="button"
      className="status-badge status-cursor-btn"
      title="点击转到行 (Ctrl+G)"
      onClick={() => {
        if (activeId) onGoto(activeId);
      }}
    >
      <span>{`第 ${cursor?.line ?? 1} 行, 第 ${cursor?.col ?? 1} 列`}</span>
      {cursor && cursor.selectedChars > 0 && (
        <span className="status-selected">{` (已选 ${cursor.selectedChars} 字符)`}</span>
      )}
    </button>
  );
}

export default function App() {
  const [data, setData] = useState<AppData>({ recents: [], groups: [] });
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [languages, setLanguages] = useState<LanguageInfo[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== "0");
  const [sidebarWidth, setSidebarWidth] = useState(() => readNumber(WIDTH_KEY, 248));
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [createRequest, setCreateRequest] = useState<{ token: number; path?: string }>({ token: 0 });
  const [osDrop, setOsDrop] = useState(false);
  const [reloadTokens, setReloadTokens] = useState<Record<string, number>>({});
  const [settings, setSettings] = useState<UserSettings>(() => {
    const initial = loadSettings();
    applySettings(initial);
    return initial;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [folderSearch, setFolderSearch] = useState(false);
  const [cursorStore] = useState(() => new CursorStore());
  const [missingPaths, setMissingPaths] = useState<Set<string>>(new Set());
  const [outlineForced, setOutlineForced] = useState<boolean>(() => localStorage.getItem(OUTLINE_KEY) !== "0");
  const [outlineScroll, setOutlineScroll] = useState<{ id: string; token: number } | null>(null);
  const [previewFindToken, setPreviewFindToken] = useState(0);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const [activeHeading, setActiveHeading] = useState<string | null>(null);
  const [outlineWidth, setOutlineWidth] = useState(() => {
    const stored = Number(localStorage.getItem(OUTLINE_WIDTH_KEY));
    return Number.isFinite(stored) && stored >= 160 ? stored : 240;
  });

  const views = useRef(new Map<string, EditorView>());
  const boardGetters = useRef(new Map<string, () => string>());
  const opening = useRef(new Set<string>());
  const tabsRef = useRef<Tab[]>(tabs);
  const seqRef = useRef(new Map<string, number>());
  const settleTimers = useRef(new Map<string, number>());
  const pendingGroupPath = useRef<string | undefined>(undefined);
  const saveSessionTimer = useRef<number | null>(null);
  const lastSessionRef = useRef("");
  const highlightMemo = useRef(new Map<string, { key: string; text: string; highlight: Highlight }>());
  const activeIdRef = useRef<string | null>(activeId);

  tabsRef.current = tabs;
  activeIdRef.current = activeId;

  const scheduleSessionSave = useCallback(() => {
    if (!settings.restoreSession) return;
    if (saveSessionTimer.current) window.clearTimeout(saveSessionTimer.current);
    saveSessionTimer.current = window.setTimeout(() => {
      const session = collectSession(tabsRef.current, activeIdRef.current, cursorStore);
      const key = JSON.stringify(session);
      if (key === lastSessionRef.current) return;
      lastSessionRef.current = key;
      void ipc.saveSession(session).catch(() => undefined);
    }, 400);
  }, [cursorStore, settings.restoreSession]);

  // 会话持久化：tabs / activeId 变化时防抖保存，光标变化由 onCursorChange 触发
  useEffect(() => {
    scheduleSessionSave();
    return () => {
      if (saveSessionTimer.current) window.clearTimeout(saveSessionTimer.current);
    };
  }, [tabs, activeId, scheduleSessionSave]);

  // 窗口关闭或刷新前同步保存会话
  useEffect(() => {
    if (!settings.restoreSession) return;
    const onBeforeUnload = () => {
      void ipc.saveSession(collectSession(tabsRef.current, activeIdRef.current, cursorStore));
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [cursorStore, settings.restoreSession]);

  const updateTab = useCallback((id: string, patch: Partial<Tab>) => {
    setTabs((prev) => prev.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)));
  }, []);

  const reorderTabs = useCallback((ids: string[]) => {
    setTabs((prev) => {
      const byId = new Map(prev.map((tab) => [tab.id, tab]));
      const ordered = ids.map((id) => byId.get(id)).filter((tab): tab is Tab => !!tab);
      if (ordered.length !== prev.length) {
        const seen = new Set(ids);
        for (const tab of prev) {
          if (!seen.has(tab.id)) ordered.push(tab);
        }
      }
      return ordered;
    });
  }, []);

  const handleSettingsChange = useCallback((next: UserSettings) => {
    setSettings(next);
    saveSettings(next);
    applySettings(next);
  }, []);

  const requestHighlight = useCallback(
    (id: string, text: string, path: string | null, language: string | null) => {
      const key = `${path ?? "untitled"}\u0000${language ?? "auto"}`;
      const cached = highlightMemo.current.get(id);
      if (cached && cached.key === key && cached.text === text) {
        const tab = tabsRef.current.find((item) => item.id === id);
        if (tab && tab.highlight !== cached.highlight) {
          updateTab(id, { highlight: cached.highlight, highlightNote: highlightNote(cached.highlight) });
        }
        return;
      }
      const seq = (seqRef.current.get(id) ?? 0) + 1;
      seqRef.current.set(id, seq);
      ipc
        .highlightText(path ?? "untitled", text, language)
        .then((highlight) => {
          if (seqRef.current.get(id) !== seq) return;
          highlightMemo.current.set(id, { key, text, highlight });
          updateTab(id, { highlight, highlightNote: highlightNote(highlight) });
        })
        .catch((error) => {
          if (seqRef.current.get(id) !== seq) return;
          updateTab(id, { highlightNote: `语法高亮失败：${String(error)}` });
        });
    },
    [updateTab],
  );

  const openPath = useCallback(
    async (path: string): Promise<string | null> => {
      const existing = tabsRef.current.find((tab) => tab.path === path);
      if (existing) {
        setActiveId(existing.id);
        return existing.id;
      }
      // Guards against double invocation (StrictMode) and rapid repeat clicks,
      // both of which race ahead of the tabs state commit.
      if (opening.current.has(path)) return null;
      opening.current.add(path);

      const id = newTabId();
      const docType = docTypeOf(path);
      setTabs((prev) => [
        ...prev,
        {
          id,
          kind: "file",
          docType,
          view: isMarkdownPath(path) ? "preview" : undefined,
          path,
          name: baseName(path),
          text: "",
          savedText: "",
          mtime_ms: 0,
          encoding: "utf-8",
          eol: "lf",
          dirty: false,
          language: null,
          highlight: null,
          highlightNote: null,
          status: "loading",
        },
      ]);
      setActiveId(id);

      try {
        const doc = await ipc.readFile(path);
        updateTab(id, {
          name: doc.name,
          text: doc.text,
          savedText: doc.text,
          mtime_ms: doc.mtime_ms,
          encoding: doc.encoding,
          eol: doc.eol,
          status: "ready",
        });
        ipc.recordOpen(path).then(setData).catch(() => undefined);
        if (docType !== "drawio") requestHighlight(id, doc.text, path, null);
      } catch (error) {
        updateTab(id, { status: "error", error: String(error) });
      } finally {
        opening.current.delete(path);
      }
      return id;
    },
    [requestHighlight, updateTab],
  );

  // 搜索命中跳转：等编辑器就绪后再定位，并选中命中的那段文本
  const jumpTo = useCallback((id: string, line: number, column: number, length: number) => {
    const apply = (attempt: number) => {
      const view = views.current.get(id);
      if (!view) {
        if (attempt < 40) window.setTimeout(() => apply(attempt + 1), 50);
        return;
      }
      const lineNo = Math.min(Math.max(1, line), view.state.doc.lines);
      const target = view.state.doc.line(lineNo);
      const from = Math.min(target.from + Math.max(0, column - 1), target.to);
      const to = length > 0 ? Math.min(from + length, target.to) : from;
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      view.focus();
    };
    apply(0);
  }, []);

  // 深链打开：先开文件，再定位到行（不选中文字）
  const openTarget = useCallback(
    async (target: OpenTarget) => {
      const id = await openPath(target.path);
      if (!id || !target.line) return;
      const tab = tabsRef.current.find((item) => item.id === id);
      // 阅读视图看不到源码行，带行号的深链统一回到源码视图
      if (tab && isMarkdownTab(tab) && tab.view === "preview") {
        updateTab(id, { view: "source" });
        requestAnimationFrame(() => views.current.get(id)?.requestMeasure());
      }
      jumpTo(id, target.line, target.col ?? 1, 0);
    },
    [jumpTo, openPath, updateTab],
  );

  const openSearchHit = useCallback(
    async (target: SearchTarget) => {
      setFolderSearch(false);
      const id = await openPath(target.path);
      if (!id) return;
      // 搜索结果要看源码行，Markdown 默认阅读视图时先切回源码
      const tab = tabsRef.current.find((item) => item.id === id);
      if (tab && isMarkdownTab(tab) && tab.view === "preview") {
        updateTab(id, { view: "source" });
        requestAnimationFrame(() => views.current.get(id)?.requestMeasure());
      }
      jumpTo(id, target.line, target.column, target.length);
    },
    [jumpTo, openPath, updateTab],
  );

  const searchRoot = useMemo(() => {
    const tab = tabs.find((item) => item.id === activeId);
    if (tab?.path) {
      const parts = tab.path.split(/[\\/]/);
      parts.pop();
      return parts.join("\\");
    }
    const recent = data.recents[0]?.path;
    if (recent) {
      const parts = recent.split(/[\\/]/);
      parts.pop();
      return parts.join("\\");
    }
    return null;
  }, [activeId, data.recents, tabs]);

  const newFile = useCallback(() => {
    const id = newTabId();
    const count = tabsRef.current.filter((tab) => tab.kind === "untitled").length + 1;
    const name = `未命名 ${count}`;
    setTabs((prev) => [
      ...prev,
      {
        id,
        kind: "untitled",
        docType: "text",
        path: null,
        name,
        text: "",
        savedText: "",
        mtime_ms: 0,
        encoding: "utf-8",
        eol: "lf",
        dirty: false,
        language: null,
        highlight: null,
        highlightNote: null,
        status: "ready",
      },
    ]);
    setActiveId(id);
    void ipc.draftSave(id, name, "", null, "text").catch(() => undefined);
  }, []);

  const newBoard = useCallback(() => {
    const id = newTabId();
    const count = tabsRef.current.filter((tab) => tab.docType === "board").length + 1;
    const name = `未命名画板 ${count}`;
    setTabs((prev) => [
      ...prev,
      {
        id,
        kind: "untitled",
        docType: "board",
        path: null,
        name,
        text: "",
        savedText: "",
        mtime_ms: 0,
        encoding: "utf-8",
        eol: "lf",
        dirty: false,
        language: null,
        highlight: null,
        highlightNote: null,
        status: "ready",
      },
    ]);
    setActiveId(id);
    void ipc.draftSave(id, name, "", null, "board").catch(() => undefined);
  }, []);

  const newDrawio = useCallback(() => {
    const id = newTabId();
    const count = tabsRef.current.filter((tab) => tab.docType === "drawio").length + 1;
    const name = `未命名图表 ${count}`;
    setTabs((prev) => [
      ...prev,
      {
        id,
        kind: "untitled",
        docType: "drawio",
        path: null,
        name,
        text: BLANK_DRAWIO_XML,
        savedText: BLANK_DRAWIO_XML,
        mtime_ms: 0,
        encoding: "utf-8",
        eol: "lf",
        dirty: false,
        language: null,
        highlight: null,
        highlightNote: null,
        status: "ready",
      },
    ]);
    setActiveId(id);
    void ipc.draftSave(id, name, BLANK_DRAWIO_XML, null, "drawio").catch(() => undefined);
  }, []);

  const pickAndOpen = useCallback(async () => {
    try {
      const path = await ipc.pickFile();
      if (path) await openPath(path);
    } catch (error) {
      setNotice(String(error));
    }
  }, [openPath]);

  const saveTab = useCallback(
    async (id: string, options: { force?: boolean; saveAs?: boolean } = {}) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab || tab.status !== "ready") return;
      const view = views.current.get(id);
      const live = boardGetters.current.get(id);
      const text = live ? live() : view ? view.state.doc.toString() : tab.text;

      if (tab.kind === "untitled" || options.saveAs) {
        let target: string | null = null;
        try {
          target = await ipc.pickSavePath(suggestedName(tab));
        } catch (error) {
          setNotice(String(error));
          return;
        }
        if (!target) return;
        try {
          const result = await ipc.saveFileAs(target, text, tab.encoding, tab.eol);
          updateTab(id, {
            kind: "file",
            docType: docTypeOf(target),
            path: target,
            name: baseName(target),
            mtime_ms: result.mtime_ms,
            savedText: text,
            dirty: false,
            externalChange: false,
          });
          await ipc.draftDelete(id).catch(() => undefined);
          ipc.recordOpen(target).then(setData).catch(() => undefined);
          requestHighlight(id, text, target, tab.language);
        } catch (error) {
          setNotice(String(error));
        }
        return;
      }

      try {
        const result = await ipc.saveFile(
          tab.path!,
          text,
          tab.mtime_ms,
          tab.encoding,
          tab.eol,
          options.force ?? false,
        );
        updateTab(id, {
          mtime_ms: result.mtime_ms,
          savedText: text,
          dirty: false,
          externalChange: false,
        });
        requestHighlight(id, text, tab.path, tab.language);
      } catch (error) {
        const message = String(error);
        if (message.includes("conflict")) {
          const overwrite = await ipc.confirmDialog(
            "文件在磁盘上已被其他程序修改。仍要用当前内容覆盖吗？",
            "保存冲突",
          );
          if (overwrite) await saveTab(id, { force: true });
          return;
        }
        setNotice(message);
      }
    },
    [requestHighlight, updateTab],
  );

  const closeTab = useCallback(async (id: string) => {
    const tab = tabsRef.current.find((item) => item.id === id);
    if (!tab) return;
    if (tab.dirty) {
      const discard = await ipc.confirmDialog("有未保存的修改，确定关闭吗？", "关闭标签");
      if (!discard) return;
    }
    if (tab.kind === "untitled") {
      await ipc.draftDelete(id).catch(() => undefined);
    }

    const index = tabsRef.current.findIndex((item) => item.id === id);
    const remaining = tabsRef.current.filter((item) => item.id !== id);
    setTabs(remaining);
    views.current.delete(id);
    boardGetters.current.delete(id);
    seqRef.current.delete(id);
    highlightMemo.current.delete(id);
    cursorStore.delete(id);
    window.clearTimeout(settleTimers.current.get(id));
    settleTimers.current.delete(id);
    setActiveId((current) => {
      if (current !== id) return current;
      const next = remaining[index] ?? remaining[index - 1];
      return next ? next.id : null;
    });
  }, [cursorStore]);

  const closeTabs = useCallback(async (idsToClose: string[]) => {
    for (const id of idsToClose) {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) continue;
      if (tab.dirty) {
        const discard = await ipc.confirmDialog(
          `“${tab.name}”有未保存的修改，确定关闭吗？`,
          "关闭标签",
        );
        if (!discard) continue;
      }
      if (tab.kind === "untitled") {
        await ipc.draftDelete(id).catch(() => undefined);
      }
      views.current.delete(id);
      boardGetters.current.delete(id);
      seqRef.current.delete(id);
      highlightMemo.current.delete(id);
      cursorStore.delete(id);
      window.clearTimeout(settleTimers.current.get(id));
      settleTimers.current.delete(id);
    }
    const set = new Set(idsToClose);
    const remaining = tabsRef.current.filter((item) => !set.has(item.id));
    setTabs(remaining);
    setActiveId((current) => {
      if (current && !set.has(current)) return current;
      return remaining.length > 0 ? remaining[0].id : null;
    });
  }, [cursorStore]);

  const closeOtherTabs = useCallback(
    (targetId: string) => {
      const others = tabsRef.current.filter((t) => t.id !== targetId).map((t) => t.id);
      void closeTabs(others);
    },
    [closeTabs],
  );

  const closeRightTabs = useCallback(
    (targetId: string) => {
      const idx = tabsRef.current.findIndex((t) => t.id === targetId);
      if (idx < 0) return;
      const rights = tabsRef.current.slice(idx + 1).map((t) => t.id);
      void closeTabs(rights);
    },
    [closeTabs],
  );

  const closeSavedTabs = useCallback(() => {
    const saved = tabsRef.current.filter((t) => !t.dirty).map((t) => t.id);
    void closeTabs(saved);
  }, [closeTabs]);

  const toggleEol = useCallback(
    (tabId: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      const nextEol = tab.eol === "crlf" ? "lf" : "crlf";
      updateTab(tabId, { eol: nextEol, dirty: true });
      setFlash(`换行符已切换为 ${nextEol.toUpperCase()}`);
    },
    [updateTab],
  );

  const reopenWithEncoding = useCallback(
    async (tabId: string, encoding: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab || !tab.path) return;
      if (tab.dirty) {
        const discard = await ipc.confirmDialog(
          `“${tab.name}”有未保存的修改，以 ${encoding} 重新读取将放弃修改，确定吗？`,
          "重新读取",
        );
        if (!discard) return;
      }
      try {
        const doc = await ipc.readFile(tab.path, encoding);
        const view = views.current.get(tabId);
        if (view) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc.text } });
        }
        updateTab(tabId, {
          text: doc.text,
          savedText: doc.text,
          encoding: doc.encoding,
          eol: doc.eol,
          mtime_ms: doc.mtime_ms,
          dirty: false,
          externalChange: false,
        });
        requestHighlight(tabId, doc.text, tab.path, tab.language);
        setFlash(`已以 ${doc.encoding} 重新读取`);
      } catch (error) {
        setNotice(`读取失败：${String(error)}`);
      }
    },
    [requestHighlight, updateTab],
  );

  const reloadTab = useCallback(
    async (id: string) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab?.path) return;
      try {
        const doc = await ipc.readFile(tab.path);
        const view = views.current.get(id);
        if (view) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc.text } });
        }
        updateTab(id, {
          text: doc.text,
          savedText: doc.text,
          mtime_ms: doc.mtime_ms,
          encoding: doc.encoding,
          eol: doc.eol,
          dirty: false,
          externalChange: false,
          status: "ready",
          error: undefined,
        });
        if (tab.docType === "board" || tab.docType === "drawio") {
          setReloadTokens((tokens) => ({ ...tokens, [id]: (tokens[id] ?? 0) + 1 }));
        } else {
          requestHighlight(id, doc.text, tab.path, tab.language);
        }
      } catch (error) {
        setNotice(String(error));
      }
    },
    [requestHighlight, updateTab],
  );

  const changeLanguage = useCallback(
    (id: string, language: string | null) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) return;
      updateTab(id, { language });
      const view = views.current.get(id);
      const text = view ? view.state.doc.toString() : tab.text;
      requestHighlight(id, text, tab.path, language);
      if (tab.kind === "untitled") {
        void ipc.draftSave(id, tab.name, text, language, tab.docType).catch(() => undefined);
      }
    },
    [requestHighlight, updateTab],
  );

  const formatDocument = useCallback(async (id: string) => {
    const tab = tabsRef.current.find((item) => item.id === id);
    const view = views.current.get(id);
    if (!tab || !view || tab.docType !== "text") return;

    const text = view.state.doc.toString();
    try {
      const formatted = await ipc.formatText(tab.path ?? "untitled", text, tab.language);
      if (formatted === text) {
        setNotice("内容已经是格式化状态");
        return;
      }
      const line = view.state.doc.lineAt(view.state.selection.main.head).number;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: formatted } });
      const target = Math.min(line, view.state.doc.lines);
      view.dispatch({
        selection: { anchor: view.state.doc.line(target).from },
        scrollIntoView: true,
      });
      setNotice("已格式化");
    } catch (error) {
      setNotice(String(error));
    }
  }, []);

  // Copies the resolved path so it can be pasted into Explorer or a shell.
  const copyPath = useCallback(async (path: string) => {
    try {
      const absolute = await ipc.absPath(path);
      setFlash((await copyText(absolute)) ? `已复制 ${absolute}` : "复制失败");
    } catch (error) {
      setFlash(`复制失败：${String(error)}`);
    }
  }, []);

  const revealInExplorer = useCallback((path: string) => {
    ipc.showInFolder(path).catch((error) => setNotice(String(error)));
  }, []);

  const deleteLine = useCallback((id: string) => {
    const view = views.current.get(id);
    if (!view) return;
    view.focus();
    deleteCurrentLines(view);
  }, []);

  // 多行选区按行处理；无选区时不做任何事，避免误改整篇
  const transformSelection = useCallback((id: string, mode: "upper" | "lower" | "sort") => {
    const view = views.current.get(id);
    if (!view) return;
    const range = view.state.selection.main;
    if (range.empty) {
      setNotice("请先选中文本");
      return;
    }
    const text = view.state.sliceDoc(range.from, range.to);
    const lines = text.split("\n");
    const converted =
      mode === "upper"
        ? text.toUpperCase()
        : mode === "lower"
          ? text.toLowerCase()
          : (() => {
              // 选区常带尾部换行，排序前摘掉，避免空行被排到最前
              const trailing = text.endsWith("\n");
              const body = trailing ? lines.slice(0, -1) : lines;
              const sorted = [...body].sort((a, b) => a.localeCompare(b, "zh-CN"));
              return sorted.join("\n") + (trailing ? "\n" : "");
            })();
    view.dispatch({ changes: { from: range.from, to: range.to, insert: converted } });
    view.focus();
  }, []);

  const editorMenu = useCallback(
    (tab: Tab): MenuItem[] => {
      const view = () => views.current.get(tab.id);
      const paste = async () => {
        const current = view();
        if (!current) return;
        current.focus();
        try {
          const text = await navigator.clipboard.readText();
          if (text) current.dispatch(current.state.replaceSelection(text));
        } catch {
          setNotice("剪贴板不可用，请用 Ctrl+V");
        }
      };

      return [
        {
          label: "格式化文档",
          shortcut: "Ctrl+Shift+F",
          disabled: !canFormat(tab),
          onClick: () => void formatDocument(tab.id),
        },
        { label: "", separator: true },
        {
          label: "查找…",
          shortcut: "Ctrl+F",
          onClick: () => {
            const v = view();
            if (v) openSearchInView(v);
          },
        },
        {
          label: "替换…",
          shortcut: "Ctrl+R",
          onClick: () => {
            const v = view();
            if (v) openSearchInView(v, true);
          },
        },
        {
          label: "转到行…",
          shortcut: "Ctrl+G",
          onClick: () => {
            const v = view();
            if (v) openGotoLine(v);
          },
        },
        { label: "", separator: true },
        {
          label: "复制",
          onClick: () => {
            view()?.focus();
            document.execCommand("copy");
          },
        },
        {
          label: "剪切",
          onClick: () => {
            view()?.focus();
            document.execCommand("cut");
          },
        },
        { label: "粘贴", onClick: () => void paste() },
        { label: "", separator: true },
        {
          label: "删除当前行",
          shortcut: "Ctrl+Shift+K",
          onClick: () => deleteLine(tab.id),
        },
        {
          label: "转为大写",
          onClick: () => transformSelection(tab.id, "upper"),
        },
        {
          label: "转为小写",
          onClick: () => transformSelection(tab.id, "lower"),
        },
        {
          label: "排序选中行",
          onClick: () => transformSelection(tab.id, "sort"),
        },
        {
          label: "全选",
          onClick: () => {
            const current = view();
            if (!current) return;
            current.focus();
            current.dispatch({ selection: { anchor: 0, head: current.state.doc.length } });
          },
        },
        { label: "", separator: true },
        ...(tab.path
          ? [
              {
                label: "复制完整路径",
                onClick: () => void copyPath(tab.path!),
              },
              {
                label: "在资源管理器中显示",
                onClick: () => void revealInExplorer(tab.path!),
              },
              { label: "", separator: true },
            ]
          : []),
        {
          label: tab.kind === "untitled" ? "保存到指定路径…" : "保存",
          shortcut: "Ctrl+S",
          onClick: () => void saveTab(tab.id),
        },
      ];
    },
    [copyPath, deleteLine, formatDocument, revealInExplorer, saveTab, transformSelection],
  );

  const applyData = useCallback((promise: Promise<AppData>) => {
    promise.then(setData).catch((error) => setNotice(String(error)));
  }, []);

  const clearRecents = useCallback(async () => {
    const ok = await ipc.confirmDialog("清空后近期文件列表将为空，分组里的条目不受影响。", "清空近期记录");
    if (!ok) return;
    applyData(ipc.clearRecents());
  }, [applyData]);

  const onDirty = useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (tab && !tab.dirty) updateTab(id, { dirty: true });
    },
    [updateTab],
  );

  const onCursorChange = useCallback(
    (id: string, cursor: CursorInfo) => {
      cursorStore.set(id, cursor);
      scheduleSessionSave();
    },
    [cursorStore, scheduleSessionSave],
  );

  const onSettledText = useCallback(
    (id: string, text: string) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) return;
      window.clearTimeout(settleTimers.current.get(id));
      const timer = window.setTimeout(() => {
        const fresh = tabsRef.current.find((item) => item.id === id);
        if (!fresh) return;
        updateTab(id, { text });
        if (fresh.docType !== "board" && fresh.docType !== "drawio") {
          requestHighlight(id, text, fresh.path, fresh.language);
        }
        // Undo back to the saved content must clear the unsaved marker, which is
        // otherwise only ever set by onDirty.
        const dirty = text !== fresh.savedText;
        if (dirty !== fresh.dirty) updateTab(id, { dirty });
        if (fresh.kind === "untitled") {
          void ipc.draftSave(id, fresh.name, text, fresh.language, fresh.docType).catch(() => undefined);
        }
      }, 250);
      settleTimers.current.set(id, timer);
    },
    [requestHighlight, updateTab],
  );

  const openMenu = useCallback((event: React.MouseEvent, items: MenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items });
  }, []);

  const openNewMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      setMenu({
        x: Math.round(rect.left),
        y: Math.round(rect.bottom + 4),
        items: [
          {
            label: "新建文本文件",
            shortcut: "Ctrl+N",
            icon: <FileIcon path="untitled.txt" size={14} />,
            onClick: newFile,
          },
          {
            label: "新建画板",
            shortcut: "Ctrl+Shift+N",
            icon: <FileIcon path="board.excalidraw" size={14} />,
            onClick: newBoard,
          },
          {
            label: "新建 draw.io 图表",
            icon: <FileIcon path="chart.drawio" size={14} />,
            onClick: newDrawio,
          },
        ],
      });
    },
    [newBoard, newDrawio, newFile],
  );

  const tabMenu = useCallback(
    (tab: Tab): MenuItem[] => {
      const idx = tabsRef.current.findIndex((t) => t.id === tab.id);
      const hasRight = idx >= 0 && idx < tabsRef.current.length - 1;
      const hasOthers = tabsRef.current.length > 1;
      const hasSaved = tabsRef.current.some((t) => !t.dirty);

      return [
        { label: "关闭标签", shortcut: "Ctrl+W", onClick: () => void closeTab(tab.id) },
        {
          label: "关闭其他标签",
          disabled: !hasOthers,
          onClick: () => closeOtherTabs(tab.id),
        },
        {
          label: "关闭右侧标签",
          disabled: !hasRight,
          onClick: () => closeRightTabs(tab.id),
        },
        {
          label: "关闭已保存标签",
          disabled: !hasSaved,
          onClick: () => closeSavedTabs(),
        },
        { label: "", separator: true },
        {
          label: "复制完整路径",
          disabled: !tab.path,
          onClick: () => tab.path && void copyPath(tab.path),
        },
        {
          label: "在资源管理器中显示",
          disabled: !tab.path,
          onClick: () => tab.path && void revealInExplorer(tab.path),
        },
      ];
    },
    [closeOtherTabs, closeRightTabs, closeSavedTabs, closeTab, copyPath, revealInExplorer],
  );

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 2000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  // 提示条自动消失，出错类信息多留一会儿；期间点击仍可立即关闭
  useEffect(() => {
    if (!notice) return;
    const isProblem = /失败|错误|无法|不可用|不存在/.test(notice);
    const timer = window.setTimeout(() => setNotice(null), isProblem ? 5000 : 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const toggleMarkdownView = useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab || !isMarkdownTab(tab)) return;
      const next = tab.view === "preview" ? "source" : "preview";
      const view = views.current.get(id);
      const patch: Partial<Tab> = { view: next };
      if (next === "preview" && view) {
        // 输入后的落盘/高亮有防抖，切阅读视图前先同步编辑器里的最新内容
        patch.text = view.state.doc.toString();
      }
      updateTab(id, patch);
      if (next === "source") {
        // 阅读视图期间编辑器被隐藏，切回来时重新测量一次
        requestAnimationFrame(() => views.current.get(id)?.requestMeasure());
      }
    },
    [updateTab],
  );

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const toggleOutline = useCallback(() => {
    setOutlineForced((current) => {
      localStorage.setItem(OUTLINE_KEY, current ? "0" : "1");
      return !current;
    });
  }, []);

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null;

  // 切换标签后清掉上一份文档的目录高亮，避免 id 撞车
  useEffect(() => {
    setActiveHeading(null);
    setOutlineScroll(null);
  }, [activeId]);

  const activeMarkdown = !!activeTab && isMarkdownTab(activeTab);
  const activeText = activeTab?.text;
  const activeReady = activeTab?.status === "ready";

  const outline = useMemo<OutlineEntry[]>(() => {
    if (!activeMarkdown || !activeReady || !activeText) return [];
    try {
      return parseOutline(activeText);
    } catch {
      return [];
    }
  }, [activeMarkdown, activeReady, activeText]);

  const activeDrawioTab = activeTab && activeTab.docType === "drawio" && activeTab.status === "ready" ? activeTab : null;
  const hasDrawioRecent = useMemo(() => {
    const paths = [...data.recents.map((entry) => entry.path), ...data.groups.flatMap((group) => group.items)];
    return paths.some((path) => /\.drawio$/i.test(path));
  }, [data]);

  useEffect(() => {
    ipc.appState().then(setData).catch((error) => setNotice(String(error)));
    ipc.languages().then(setLanguages).catch(() => undefined);
    ipc
      .initialFiles()
      .then(async (targets) => {
        if (targets && targets.length > 0) {
          for (const target of targets) void openTarget(target);
          return;
        }

        // 无命令行指定文件且开启会话恢复时，还原上一次会话现场
        if (!settings.restoreSession) return;
        try {
          const session = await ipc.getSession();
          if (!session || !session.tabs || session.tabs.length === 0) return;

          const restoredTabs: Tab[] = [];
          const restoredCursors: Record<string, CursorInfo> = {};
          let targetActiveId: string | null = null;

          for (let i = 0; i < session.tabs.length; i++) {
            const sTab = session.tabs[i];
            if (sTab.kind === "file" && sTab.path) {
              try {
                const doc = await ipc.readFile(sTab.path);
                const tabId = newTabId();
                restoredTabs.push({
                  id: tabId,
                  kind: "file",
                  docType: sTab.doc_type === "board" ? "board" : docTypeOf(sTab.path),
                  view: docTypeOf(sTab.path) === "text" && isMarkdownPath(sTab.path) ? "preview" : undefined,
                  path: sTab.path,
                  name: doc.name,
                  text: doc.text,
                  savedText: doc.text,
                  mtime_ms: doc.mtime_ms,
                  encoding: doc.encoding,
                  eol: doc.eol,
                  dirty: false,
                  language: sTab.language ?? null,
                  highlight: null,
                  highlightNote: null,
                  status: "ready",
                });
                if (sTab.line || sTab.col) {
                  restoredCursors[tabId] = {
                    line: sTab.line ?? 1,
                    col: sTab.col ?? 1,
                    selectedChars: 0,
                  };
                }
                if (session.active_index === i) {
                  targetActiveId = tabId;
                }
              } catch {
                // 文件若在外部被删除或无法读取则跳过
              }
            }
          }

          if (restoredTabs.length > 0) {
            cursorStore.setMany(restoredCursors);
            setTabs((prev) => {
              const existingPaths = new Set(prev.map((t) => t.path));
              const fresh = restoredTabs.filter((t) => !existingPaths.has(t.path));
              return [...prev, ...fresh];
            });
            if (targetActiveId) {
              setActiveId(targetActiveId);
            } else if (restoredTabs[0]) {
              setActiveId(restoredTabs[0].id);
            }
            for (const tab of restoredTabs) {
              if (tab.docType !== "board" && tab.docType !== "drawio") {
                requestHighlight(tab.id, tab.text, tab.path, tab.language);
              }
            }
          }
        } catch {
          // 容错不阻断启动
        }
      })
      .catch(() => undefined);
  }, [openTarget, requestHighlight, settings.restoreSession]);

  useEffect(() => {
    ipc
      .draftList()
      .then((drafts) => {
        if (drafts.length === 0) return;
        const restored: Tab[] = drafts.map((draft) => ({
          id: draft.id,
          kind: "untitled",
          docType: draft.doc_type === "board" ? "board" : draft.doc_type === "drawio" ? "drawio" : "text",
          path: null,
          name: draft.name,
          text: draft.text,
          savedText: draft.text,
          mtime_ms: 0,
          encoding: "utf-8",
          eol: "lf",
          dirty: true,
          language: draft.language,
          highlight: null,
          highlightNote: null,
          status: "ready",
        }));
        setTabs((prev) => [...prev, ...restored.filter((r) => !prev.some((p) => p.id === r.id))]);
        setActiveId((current) => current ?? restored[0].id);
        for (const tab of restored) {
          if (tab.docType !== "board" && tab.docType !== "drawio") {
            requestHighlight(tab.id, tab.text, null, tab.language);
          }
        }
      })
      .catch(() => undefined);
  }, [requestHighlight]);

  useEffect(() => {
    if (!ipc.isDesktop) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent(async (event) => {
          const payload = event.payload;
          if (payload.type === "drop") {
            setOsDrop(false);
            const files = await ipc.filterFiles(payload.paths).catch(() => payload.paths);
            for (const path of files) void openPath(path);
            return;
          }
          setOsDrop(payload.type !== "leave");
        }),
      )
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((error) => setNotice(`系统拖放不可用：${String(error)}`));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openPath]);

  useEffect(() => {
    if (!ipc.isDesktop) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<OpenTarget[]>("open_files", (event) => {
          for (const target of event.payload) void openTarget(target);
        }),
      )
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openTarget]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? "1" : "0");
  }, [sidebarOpen]);

  // 近期列表变化时核对磁盘，已删除的文件在侧栏淡显
  useEffect(() => {
    const paths = [...data.recents.map((entry) => entry.path), ...data.groups.flatMap((g) => g.items)];
    if (paths.length === 0) {
      setMissingPaths(new Set());
      return;
    }
    let cancelled = false;
    ipc
      .mtimes(paths)
      .then((mtimes) => {
        if (cancelled) return;
        const missing = new Set<string>();
        mtimes.forEach((mtime, index) => {
          if (mtime == null) missing.add(paths[index].toLowerCase());
        });
        setMissingPaths(missing);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [data.recents, data.groups]);

  useEffect(() => {
    localStorage.setItem(WIDTH_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    document.title = activeTab ? `${activeTab.dirty ? "● " : ""}${activeTab.name} — npd-s` : "npd-s";
  }, [activeTab]);

  useEffect(() => {
    const timer = window.setInterval(async () => {
      const tracked = tabsRef.current.filter((tab) => tab.kind === "file" && tab.path);
      if (tracked.length === 0) return;
      const paths = tracked.map((tab) => tab.path!) as string[];
      try {
        const current = await ipc.mtimes(paths);
        setTabs((prev) =>
          prev.map((tab) => {
            const index = paths.indexOf(tab.path ?? "");
            if (index < 0 || current[index] == null) return tab;
            if (current[index] !== tab.mtime_ms && !tab.externalChange) {
              return { ...tab, externalChange: true };
            }
            return tab;
          }),
        );
      } catch {
        /* transient IPC failure: retry on the next tick */
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) {
        if (event.key === "Escape") setMenu(null);
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "," || event.key === "，") {
        event.preventDefault();
        event.stopPropagation();
        setSettingsOpen((open) => !open);
        return;
      }
      if (key === "g" && activeId) {
        const view = views.current.get(activeId);
        if (view) {
          event.preventDefault();
          event.stopPropagation();
          openGotoLine(view);
          return;
        }
      }
      if ((key === "r" || (key === "f" && !event.shiftKey)) && activeId) {
        const current = tabsRef.current.find((item) => item.id === activeId);
        if (current && isMarkdownTab(current) && current.view === "preview") {
          event.preventDefault();
          event.stopPropagation();
          setPreviewFindToken((token) => token + 1);
          return;
        }
        const view = views.current.get(activeId);
        if (view) {
          // Claim the key even when the panel is already visible; otherwise
          // WebView2 falls back to its own native find bar.
          event.preventDefault();
          event.stopPropagation();
          openSearchInView(view, key === "r");
          return;
        }
      }
      if (key === "f") {
        if (!event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        if (activeId) void formatDocument(activeId);
        return;
      }
      if (key === "/" || key === "?") {
        const tab = tabsRef.current.find((item) => item.id === activeId);
        if (!tab || !isMarkdownTab(tab)) return;
        event.preventDefault();
        event.stopPropagation();
        toggleMarkdownView(tab.id);
        return;
      }
      if (key === "p") {
        event.preventDefault();
        event.stopPropagation();
        setQuickOpen((open) => !open);
        return;
      }
      if (key === "o") {
        if (!event.shiftKey) return;
        const tab = tabsRef.current.find((item) => item.id === activeId);
        if (!tab || !isMarkdownTab(tab)) return;
        event.preventDefault();
        event.stopPropagation();
        toggleOutline();
        return;
      }
      if (key === "h") {
        if (!event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        setFolderSearch((open) => !open);
        return;
      }
      if (!["s", "n", "o", "b", "w"].includes(key)) return;

      // Capture phase + stopPropagation: otherwise the board canvas swallows
      // Ctrl+S with its own "save to file" download, which this app cannot track.
      event.preventDefault();
      event.stopPropagation();
      if (key === "s") {
        if (activeId) void saveTab(activeId, { saveAs: event.shiftKey });
        return;
      }
      if (key === "n") {
        if (event.shiftKey) newBoard();
        else newFile();
        return;
      }
      if (key === "o") {
        void pickAndOpen();
        return;
      }
      if (key === "b") {
        setSidebarOpen((open) => !open);
        return;
      }
      if (key === "w" && activeId) void closeTab(activeId);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeId, closeTab, formatDocument, newBoard, newFile, pickAndOpen, saveTab]);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const move = (moveEvent: MouseEvent) => {
      // 在窗口外松开时收不到 mouseup，靠按键状态收尾，否则界面会一直跟着鼠标动
      if (moveEvent.buttons === 0) {
        stop();
        return;
      }
      setSidebarWidth(Math.min(520, Math.max(180, startWidth + moveEvent.clientX - startX)));
    };
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("blur", stop);
      document.body.classList.remove("resizing");
    };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
    window.addEventListener("blur", stop);
  };

  const startOutlineResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = outlineWidth;
    let width = outlineWidth;
    const move = (moveEvent: MouseEvent) => {
      if (moveEvent.buttons === 0) {
        stop();
        return;
      }
      width = Math.min(460, Math.max(160, startWidth - (moveEvent.clientX - startX)));
      setOutlineWidth(width);
    };
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("blur", stop);
      document.body.classList.remove("resizing");
      localStorage.setItem(OUTLINE_WIDTH_KEY, String(width));
    };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
    window.addEventListener("blur", stop);
  };

  return (
    <div className="app">
      {/* 一体化顶栏：侧栏开关、多标签页与快速操作（标识已在系统标题栏，不重复展示） */}
      <header className="header-bar">
        <div className="header-left">
          <button
            type="button"
            className={`icon-button nav-toggle${sidebarOpen ? " active" : ""}`}
            title="显示/隐藏侧边栏 (Ctrl+B)"
            aria-label="显示/隐藏侧边栏"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            <IconSidebar size={16} />
          </button>
        </div>

        <div className="header-tabs">
          <TabBar
            tabs={tabs}
            activeId={activeId}
            onActivate={setActiveId}
            onClose={(id) => void closeTab(id)}
            onNew={openNewMenu}
            onContextMenu={(event, tab) => openMenu(event, tabMenu(tab))}
            onReorder={reorderTabs}
          />
        </div>

        <div className="header-right">
          {activeTab && isMarkdownTab(activeTab) && activeTab.status === "ready" && (
            <button
              type="button"
              className={`icon-button nav-toggle${outlineForced ? " active" : ""}`}
              title="显示/隐藏大纲 (Ctrl+Shift+O)"
              aria-label="显示/隐藏大纲"
              onClick={toggleOutline}
            >
              <IconOutline size={15} />
            </button>
          )}
          {activeTab && isMarkdownTab(activeTab) && activeTab.status === "ready" && (
            <div className="view-switch" role="group" aria-label="Markdown 视图">
              <button
                type="button"
                className={`view-switch-btn${activeTab.view !== "preview" ? " active" : ""}`}
                title="源码视图"
                onClick={() => activeTab.view === "preview" && toggleMarkdownView(activeTab.id)}
              >
                源码
              </button>
              <button
                type="button"
                className={`view-switch-btn${activeTab.view === "preview" ? " active" : ""}`}
                title="阅读视图 (Ctrl+/)"
                onClick={() => activeTab.view !== "preview" && toggleMarkdownView(activeTab.id)}
              >
                阅读
              </button>
            </div>
          )}
          <button
            type="button"
            className={`action-btn save-btn${activeTab?.dirty ? " dirty" : ""}`}
            disabled={!activeTab || activeTab.status !== "ready"}
            title={activeTab?.kind === "untitled" ? "保存到指定路径 (Ctrl+S)" : "保存文件 (Ctrl+S)"}
            onClick={() => activeId && void saveTab(activeId)}
          >
            <IconSave size={14} />
            <span>{activeTab?.kind === "untitled" ? "另存为" : "保存"}</span>
          </button>
          <button
            type="button"
            className={`icon-button nav-toggle settings-btn${settingsOpen ? " active" : ""}`}
            title="偏好设置 (Ctrl+,)"
            aria-label="偏好设置"
            onClick={() => setSettingsOpen(true)}
          >
            <IconSettings size={15} />
          </button>
        </div>
      </header>

      <div className="body">
        {sidebarOpen && (
          <>
            <aside className="sidebar-host" style={{ width: sidebarWidth }}>
              <Sidebar
                data={data}
                activePath={activeTab?.path ?? null}
                onOpen={(path) => void openPath(path)}
                onPickFile={() => void pickAndOpen()}
                onNewFile={openNewMenu}
                onMenu={openMenu}
                createRequest={createRequest}
                onCreateGroup={(name, path) => applyData(ipc.createGroup(name, path))}
                onRenameGroup={(id, name) => applyData(ipc.renameGroup(id, name))}
                onDeleteGroup={(id) => applyData(ipc.deleteGroup(id))}
                onAddToGroup={(id, path) => applyData(ipc.addToGroup(id, path))}
                onReorderGroupItems={(id, items) => applyData(ipc.reorderGroupItems(id, items))}
                onRemoveFromGroup={(id, path) => applyData(ipc.removeFromGroup(id, path))}
                onForgetRecent={(path) => applyData(ipc.forgetRecent(path))}
                onClearRecents={() => void clearRecents()}
                onReorderGroups={(ids) => applyData(ipc.reorderGroups(ids))}
                missingPaths={missingPaths}
                onTogglePin={(path, pinned) => applyData(ipc.setPinned(path, pinned))}
                onCopyPath={(path) => void copyPath(path)}
                onRevealInExplorer={(path) => void revealInExplorer(path)}
                onRequestCreateGroup={(path) => {
                  pendingGroupPath.current = path;
                  setCreateRequest((request) => ({ token: request.token + 1, path }));
                }}
              />
            </aside>
            <div className="resizer" onMouseDown={startResize} />
          </>
        )}

        <main className="workspace">
          <div
            className="editor-area"
            onContextMenu={(event) => {
              if (!activeTab || activeTab.status !== "ready" || activeTab.docType !== "text") return;
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY, items: editorMenu(activeTab) });
            }}
          >
            {tabs.length === 0 && (
              <div className="welcome">
                <h1>npd-s</h1>
                <p>零配置文档工作台 · 打开任意位置文件即可编辑</p>
                <div className="welcome-actions">
                  <button type="button" className="primary" onClick={newFile}>
                    新建文本
                  </button>
                  <button type="button" className="ghost bordered" onClick={() => setQuickOpen(true)}>
                    快速打开 (Ctrl+P)
                  </button>
                  <button type="button" className="ghost bordered" onClick={() => void pickAndOpen()}>
                    打开文件
                  </button>
                  <button type="button" className="ghost bordered" onClick={newBoard}>
                    新建画板
                  </button>
                  <button type="button" className="ghost bordered" onClick={newDrawio}>
                    新建 draw.io 图表
                  </button>
                </div>
                <div className="shortcuts-container">
                  <div className="shortcuts-title">常用快捷键</div>
                  <ul className="shortcuts">
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>P</kbd></span>
                      <span className="key-desc">快速打开文件</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>F</kbd></span>
                      <span className="key-desc">查找内容</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>O</kbd></span>
                      <span className="key-desc">打开本地文件</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>R</kbd></span>
                      <span className="key-desc">替换文本</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>N</kbd></span>
                      <span className="key-desc">新建空白文本</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>G</kbd></span>
                      <span className="key-desc">转到指定行</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd></span>
                      <span className="key-desc">新建空白画板</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd></span>
                      <span className="key-desc">格式化文档</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd></span>
                      <span className="key-desc">在文件夹中查找</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>/</kbd></span>
                      <span className="key-desc">Markdown 源码/阅读</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>S</kbd></span>
                      <span className="key-desc">保存 / 另存为</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>B</kbd></span>
                      <span className="key-desc">切换侧边栏</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>W</kbd></span>
                      <span className="key-desc">关闭当前标签</span>
                    </li>
                    <li>
                      <span className="key-combo"><kbd>Ctrl</kbd> + <kbd>,</kbd></span>
                      <span className="key-desc">偏好设置</span>
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {tabs.map((tab) => {
              if (tab.status === "error") {
                return (
                  <div key={tab.id} className="tab-panel" hidden={tab.id !== activeId}>
                    <div className="error-panel">
                      <h2>无法打开 {tab.name}</h2>
                      <p>{tab.error}</p>
                      <button type="button" className="ghost" onClick={() => void closeTab(tab.id)}>
                        关闭标签
                      </button>
                    </div>
                  </div>
                );
              }
              if (tab.status === "loading") {
                return (
                  <div key={tab.id} className="tab-panel" hidden={tab.id !== activeId}>
                    <div className="loading">正在读取…</div>
                  </div>
                );
              }
              if (tab.docType === "board") {
                return (
                  <div key={tab.id} className="tab-panel" hidden={tab.id !== activeId}>
                    <BoardHost
                      tab={tab}
                      reloadToken={reloadTokens[tab.id] ?? 0}
                      onReady={(id, getText) => boardGetters.current.set(id, getText)}
                      onDirty={onDirty}
                      onSettledText={onSettledText}
                    />
                  </div>
                );
              }
              if (tab.docType === "drawio") {
                // 真正的 draw.io 编辑器是 workspace 里共享的那一个 iframe（见下方 DrawioHost）
                return <div key={tab.id} className="tab-panel" hidden={tab.id !== activeId} />;
              }
              const previewing = isMarkdownTab(tab) && tab.view === "preview";
              return (
                <div key={tab.id} className="tab-panel" hidden={tab.id !== activeId}>
                  {previewing && (
                    <MarkdownPreview
                      text={tab.text}
                      fileDir={dirOf(tab.path)}
                      lineWrapping={settings.lineWrapping}
                      findToken={tab.id === activeId ? previewFindToken : 0}
                      scrollRequest={tab.id === activeId ? outlineScroll : null}
                      onActiveHeading={setActiveHeading}
                      onOpenFile={(path) => void openPath(path)}
                    />
                  )}
                  <div className="editor-stack" hidden={previewing}>
                  <EditorHost
                    tab={tab}
                    active={tab.id === activeId}
                    highlight={tab.highlight}
                    initialCursor={cursorStore.get(tab.id)}
                    lineWrapping={settings.lineWrapping}
                    tabSize={settings.tabSize}
                    markdown={isMarkdownTab(tab)}
                    onMount={(id, view) => views.current.set(id, view)}
                    onDirty={onDirty}
                    onSettledText={onSettledText}
                    onCursorChange={onCursorChange}
                  />
                  </div>
                </div>
              );
            })}

            <DrawioHost
              tab={activeDrawioTab}
              reloadToken={activeDrawioTab ? (reloadTokens[activeDrawioTab.id] ?? 0) : 0}
              warm={hasDrawioRecent}
              dark={settings.theme === "dark" || (settings.theme === "auto" && systemDark)}
              onReady={(id, getText) => boardGetters.current.set(id, getText)}
              onDirty={onDirty}
              onSettledText={onSettledText}
              onRequestSave={(id) => void saveTab(id)}
            />

            {activeTab?.externalChange && (
              <div className="banner">
                磁盘上的文件已被修改。
                <button type="button" className="link" onClick={() => void reloadTab(activeTab.id)}>
                  重新加载
                </button>
                <button
                  type="button"
                  className="link"
                  onClick={() => updateTab(activeTab.id, { externalChange: false })}
                >
                  忽略
                </button>
              </div>
            )}
          </div>

          <footer className="statusbar">
            <div className="status-left">
              {activeTab?.path ? (
                <button
                  type="button"
                  className="status-badge status-path-btn"
                  title={`完整路径：${activeTab.path}\n（点击复制，右键查看更多）`}
                  onClick={() => void copyPath(activeTab.path!)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openMenu(event, [
                      { label: "复制完整路径", onClick: () => void copyPath(activeTab.path!) },
                      { label: "在资源管理器中显示", onClick: () => revealInExplorer(activeTab.path!) },
                    ]);
                  }}
                >
                  <span className="status-path-name">{activeTab.name}</span>
                  <span className="status-path-dir">{compactDir(activeTab.path)}</span>
                </button>
              ) : (
                <span className="status-badge status-path">
                  {activeTab ? "未保存的新文件" : "无打开文件"}
                </span>
              )}
            </div>
            <div className="status-right">
              {activeTab && activeTab.docType === "text" && (
                <CursorStatus
                  store={cursorStore}
                  activeId={activeId}
                  onGoto={(id) => {
                    const view = views.current.get(id);
                    if (view) openGotoLine(view);
                  }}
                />
              )}
              {activeTab && (
                <>
                  <span className="status-badge status-lang">
                    {getDisplayLanguage(activeTab, languages)}
                  </span>
                  <button
                    type="button"
                    className={`status-badge status-btn${settings.lineWrapping ? "" : " muted"}`}
                    title={settings.lineWrapping ? "自动换行：开（点击关闭）" : "自动换行：关（点击开启）"}
                    onClick={() => handleSettingsChange({ ...settings, lineWrapping: !settings.lineWrapping })}
                  >
                    自动换行
                  </button>
                  <button
                    type="button"
                    className="status-badge status-btn"
                    title="点击切换换行符 (CRLF / LF)"
                    onClick={() => toggleEol(activeTab.id)}
                  >
                    {activeTab.eol.toUpperCase()}
                  </button>
                  <button
                    type="button"
                    className="status-badge status-btn"
                    title="点击选择文件编码或以指定编码重新读取"
                    onClick={(event) => {
                      openMenu(event, [
                        {
                          label: "以 UTF-8 重新读取",
                          disabled: !activeTab.path,
                          onClick: () => void reopenWithEncoding(activeTab.id, "utf-8"),
                        },
                        {
                          label: "以 GB18030 (GBK) 重新读取",
                          disabled: !activeTab.path,
                          onClick: () => void reopenWithEncoding(activeTab.id, "gb18030"),
                        },
                        { label: "", separator: true },
                        {
                          label: "保存编码：UTF-8",
                          checked: activeTab.encoding === "utf-8",
                          onClick: () => {
                            updateTab(activeTab.id, { encoding: "utf-8", dirty: true });
                            setFlash("保存编码已设为 UTF-8");
                          },
                        },
                        {
                          label: "保存编码：UTF-8 with BOM",
                          checked: activeTab.encoding === "utf-8-bom",
                          onClick: () => {
                            updateTab(activeTab.id, { encoding: "utf-8-bom", dirty: true });
                            setFlash("保存编码已设为 UTF-8 with BOM");
                          },
                        },
                        {
                          label: "保存编码：GB18030 (GBK)",
                          checked: activeTab.encoding === "gb18030",
                          onClick: () => {
                            updateTab(activeTab.id, { encoding: "gb18030", dirty: true });
                            setFlash("保存编码已设为 GB18030");
                          },
                        },
                      ]);
                    }}
                  >
                    {activeTab.encoding}
                  </button>
                </>
              )}
              {activeTab?.highlightNote && (
                <span className="status-badge status-note">{activeTab.highlightNote}</span>
              )}
              {activeTab && activeTab.docType === "text" && (
                <label className="status-lang-picker">
                  <span>语法:</span>
                  <select
                    value={activeTab?.language ?? "auto"}
                    onChange={(event) =>
                      changeLanguage(activeTab.id, event.target.value === "auto" ? null : event.target.value)
                    }
                  >
                    <option value="auto">自动识别</option>
                    {languages.map((language) => (
                      <option key={language.id} value={language.id}>
                        {language.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </footer>
        </main>

        {activeTab && isMarkdownTab(activeTab) && outlineForced && activeTab.status === "ready" && (
          <>
            <div className="outline-resizer" onMouseDown={startOutlineResize} />
            <OutlinePane
              width={outlineWidth}
              entries={outline}
              activeId={activeHeading}
              onClose={toggleOutline}
              onSelect={(entry) => {
                setActiveHeading(entry.id);
                setOutlineScroll((current) => ({ id: entry.id, token: (current?.token ?? 0) + 1 }));
                const tab = activeTab;
                if (!tab || tab.view === "preview") return;
                try {
                  const view = views.current.get(tab.id);
                  if (!view) return;
                  const line = Math.min(Math.max(1, entry.line), view.state.doc.lines);
                  const target = view.state.doc.line(line);
                  view.dispatch({ selection: { anchor: target.from }, scrollIntoView: true });
                  view.focus();
                } catch (error) {
                  setNotice(`跳转失败：${String(error)}`);
                }
              }}
            />
          </>
        )}
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onChange={handleSettingsChange}
        onClose={() => setSettingsOpen(false)}
      />

      <FolderSearch
        open={folderSearch}
        root={searchRoot}
        onClose={() => setFolderSearch(false)}
        onPickFolder={ipc.pickFolder}
        onSearch={ipc.searchFiles}
        onOpenHit={(target) => void openSearchHit(target)}
      />

      <QuickOpenModal
        open={quickOpen}
        tabs={tabs}
        activeId={activeId}
        recents={data.recents}
        groups={data.groups}
        onClose={() => setQuickOpen(false)}
        onSelectTab={(tabId) => {
          setActiveId(tabId);
          views.current.get(tabId)?.focus();
        }}
        onOpenFile={(path) => void openPath(path)}
      />

      {osDrop && (
        <div className="drop-overlay">
          <div className="drop-overlay-inner">松开以打开文件</div>
        </div>
      )}

      {flash && (
        <div className="toast" onClick={() => setFlash(null)} role="status">
          {flash}
        </div>
      )}

      {notice && (
        <div className="toast" onClick={() => setNotice(null)} role="alert">
          {notice}
        </div>
      )}
    </div>
  );
}
