import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { EditorHost } from "./components/EditorHost";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import * as ipc from "./lib/ipc";
import type { AppData, Highlight, Tab } from "./types";

const SIDEBAR_KEY = "npds.sidebar.open";
const WIDTH_KEY = "npds.sidebar.width";
const POLL_MS = 4000;

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function highlightNote(highlight: Highlight): string | null {
  switch (highlight.skipped) {
    case "file_too_large":
      return "文件超过 256KB，已关闭语法高亮";
    case "too_many_spans":
      return "语法高亮结果过多，已截断";
    case "unsupported":
      return "该文件类型暂无语法高亮";
    default:
      return null;
  }
}

function readNumber(key: string, fallback: number): number {
  const raw = localStorage.getItem(key);
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default function App() {
  const [data, setData] = useState<AppData>({ recents: [], groups: [] });
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== "0");
  const [sidebarWidth, setSidebarWidth] = useState(() => readNumber(WIDTH_KEY, 248));
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [createRequest, setCreateRequest] = useState<{ token: number; path?: string }>({ token: 0 });
  const [osDrop, setOsDrop] = useState(false);

  const views = useRef(new Map<string, EditorView>());
  const opening = useRef(new Set<string>());
  const tabsRef = useRef<Tab[]>(tabs);
  const seqRef = useRef(new Map<string, number>());
  const settleTimers = useRef(new Map<string, number>());
  const pendingGroupPath = useRef<string | undefined>(undefined);

  tabsRef.current = tabs;

  const updateTab = useCallback((path: string, patch: Partial<Tab>) => {
    setTabs((prev) => prev.map((tab) => (tab.path === path ? { ...tab, ...patch } : tab)));
  }, []);

  const requestHighlight = useCallback(
    (path: string, text: string) => {
      const seq = (seqRef.current.get(path) ?? 0) + 1;
      seqRef.current.set(path, seq);
      ipc
        .highlightText(path, text)
        .then((highlight) => {
          if (seqRef.current.get(path) !== seq) return;
          updateTab(path, { highlight, highlightNote: highlightNote(highlight) });
        })
        .catch((error) => {
          if (seqRef.current.get(path) !== seq) return;
          updateTab(path, { highlightNote: `语法高亮失败：${String(error)}` });
        });
    },
    [updateTab],
  );

  const openPath = useCallback(
    async (path: string) => {
      setActiveId(path);
      // Guards against double invocation (StrictMode) and rapid repeat clicks,
      // both of which race ahead of the tabs state commit.
      if (tabsRef.current.some((tab) => tab.path === path) || opening.current.has(path)) return;
      opening.current.add(path);

      setTabs((prev) => [
        ...prev,
        {
          path,
          name: baseName(path),
          text: "",
          savedText: "",
          mtime_ms: 0,
          encoding: "utf-8",
          eol: "lf",
          dirty: false,
          highlight: null,
          highlightNote: null,
          status: "loading",
        },
      ]);

      try {
        const doc = await ipc.readFile(path);
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === path
              ? {
                  ...tab,
                  name: doc.name,
                  text: doc.text,
                  savedText: doc.text,
                  mtime_ms: doc.mtime_ms,
                  encoding: doc.encoding,
                  eol: doc.eol,
                  status: "ready",
                }
              : tab,
          ),
        );
        ipc.recordOpen(path).then(setData).catch(() => undefined);
        requestHighlight(path, doc.text);
      } catch (error) {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === path ? { ...tab, status: "error", error: String(error) } : tab,
          ),
        );
      } finally {
        opening.current.delete(path);
      }
    },
    [requestHighlight],
  );

  const pickAndOpen = useCallback(async () => {
    try {
      const path = await ipc.pickFile();
      if (path) await openPath(path);
    } catch (error) {
      setNotice(String(error));
    }
  }, [openPath]);

  const saveTab = useCallback(
    async (path: string, force = false) => {
      const tab = tabsRef.current.find((item) => item.path === path);
      if (!tab || tab.status !== "ready") return;
      const view = views.current.get(path);
      const text = view ? view.state.doc.toString() : tab.text;
      try {
        const result = await ipc.saveFile(path, text, tab.mtime_ms, tab.encoding, tab.eol, force);
        updateTab(path, {
          mtime_ms: result.mtime_ms,
          savedText: text,
          dirty: false,
          externalChange: false,
        });
        requestHighlight(path, text);
      } catch (error) {
        const message = String(error);
        if (message.includes("conflict")) {
          const overwrite = await ipc.confirmDialog(
            "文件在磁盘上已被其他程序修改。仍要用当前内容覆盖吗？",
            "保存冲突",
          );
          if (overwrite) await saveTab(path, true);
          return;
        }
        setNotice(message);
      }
    },
    [requestHighlight, updateTab],
  );

  const closeTab = useCallback(async (path: string) => {
    const tab = tabsRef.current.find((item) => item.path === path);
    if (!tab) return;
    if (tab.dirty) {
      const discard = await ipc.confirmDialog("有未保存的修改，确定关闭吗？", "关闭标签");
      if (!discard) return;
    }
    const index = tabsRef.current.findIndex((item) => item.path === path);
    const remaining = tabsRef.current.filter((item) => item.path !== path);
    setTabs(remaining);
    views.current.delete(path);
    seqRef.current.delete(path);
    window.clearTimeout(settleTimers.current.get(path));
    settleTimers.current.delete(path);
    setActiveId((current) => {
      if (current !== path) return current;
      const next = remaining[index] ?? remaining[index - 1];
      return next ? next.path : null;
    });
  }, []);

  const reloadTab = useCallback(
    async (path: string) => {
      try {
        const doc = await ipc.readFile(path);
        const view = views.current.get(path);
        if (view) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc.text } });
        }
        updateTab(path, {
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
        requestHighlight(path, doc.text);
      } catch (error) {
        setNotice(String(error));
      }
    },
    [requestHighlight, updateTab],
  );

  const applyData = useCallback((promise: Promise<AppData>) => {
    promise.then(setData).catch((error) => setNotice(String(error)));
  }, []);

  const onDirty = useCallback(
    (path: string) => {
      const tab = tabsRef.current.find((item) => item.path === path);
      if (tab && !tab.dirty) updateTab(path, { dirty: true });
    },
    [updateTab],
  );

  const onSettledText = useCallback(
    (path: string, text: string) => {
      window.clearTimeout(settleTimers.current.get(path));
      const timer = window.setTimeout(() => requestHighlight(path, text), 250);
      settleTimers.current.set(path, timer);
    },
    [requestHighlight],
  );

  const openMenu = useCallback((event: React.MouseEvent, items: MenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items });
  }, []);

  const activeTab = tabs.find((tab) => tab.path === activeId) ?? null;

  useEffect(() => {
    ipc.appState().then(setData).catch((error) => setNotice(String(error)));
    ipc
      .initialFiles()
      .then((paths) => {
        for (const path of paths) void openPath(path);
      })
      .catch(() => undefined);
  }, [openPath]);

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
    localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? "1" : "0");
  }, [sidebarOpen]);

  useEffect(() => {
    localStorage.setItem(WIDTH_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    document.title = activeTab ? `${activeTab.dirty ? "● " : ""}${activeTab.name} — npd-s` : "npd-s";
  }, [activeTab]);

  useEffect(() => {
    const timer = window.setInterval(async () => {
      const open = tabsRef.current.filter((tab) => tab.status === "ready").map((tab) => tab.path);
      if (open.length === 0) return;
      try {
        const current = await ipc.mtimes(open);
        setTabs((prev) =>
          prev.map((tab) => {
            const index = open.indexOf(tab.path);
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
      if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (activeId) void saveTab(activeId);
        return;
      }
      if (mod && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void pickAndOpen();
        return;
      }
      if (mod && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setSidebarOpen((open) => !open);
        return;
      }
      if (mod && event.key.toLowerCase() === "w") {
        event.preventDefault();
        if (activeId) void closeTab(activeId);
        return;
      }
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeId, closeTab, pickAndOpen, saveTab]);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const move = (moveEvent: MouseEvent) => {
      setSidebarWidth(Math.min(520, Math.max(180, startWidth + moveEvent.clientX - startX)));
    };
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  };

  return (
    <div className="app">
      <header className="toolbar">
        <button
          type="button"
          className="icon-button"
          title="显示/隐藏侧边栏 (Ctrl+B)"
          onClick={() => setSidebarOpen((open) => !open)}
        >
          ☰
        </button>
        <button type="button" className="ghost" onClick={() => void pickAndOpen()}>
          打开文件
        </button>
        <div className="toolbar-title">
          {activeTab ? activeTab.name : "npd-s"}
          {activeTab?.dirty && <span className="dirty-dot" />}
        </div>
        <button
          type="button"
          className="ghost"
          disabled={!activeTab?.dirty}
          title="保存 (Ctrl+S)"
          onClick={() => activeId && void saveTab(activeId)}
        >
          保存
        </button>
      </header>

      <div className="body">
        {sidebarOpen && (
          <>
            <aside className="sidebar-host" style={{ width: sidebarWidth }}>
              <Sidebar
                data={data}
                activePath={activeId}
                onOpen={(path) => void openPath(path)}
                onPickFile={() => void pickAndOpen()}
                onMenu={openMenu}
                createRequest={createRequest}
                onCreateGroup={(name, path) => applyData(ipc.createGroup(name, path))}
                onRenameGroup={(id, name) => applyData(ipc.renameGroup(id, name))}
                onDeleteGroup={(id) => applyData(ipc.deleteGroup(id))}
                onAddToGroup={(id, path) => applyData(ipc.addToGroup(id, path))}
                onRemoveFromGroup={(id, path) => applyData(ipc.removeFromGroup(id, path))}
                onForgetRecent={(path) => applyData(ipc.forgetRecent(path))}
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
          <TabBar
            tabs={tabs}
            activeId={activeId}
            onActivate={setActiveId}
            onClose={(path) => void closeTab(path)}
          />

          <div className="editor-area">
            {tabs.length === 0 && (
              <div className="welcome">
                <h1>npd-s</h1>
                <p>打开任意文件即可查看与编辑，无需选择项目目录。</p>
                <button type="button" className="primary" onClick={() => void pickAndOpen()}>
                  打开文件
                </button>
                <ul className="shortcuts">
                  <li><kbd>Ctrl</kbd> + <kbd>O</kbd> 打开文件</li>
                  <li><kbd>Ctrl</kbd> + <kbd>S</kbd> 保存</li>
                  <li><kbd>Ctrl</kbd> + <kbd>B</kbd> 隐藏/显示侧边栏</li>
                  <li><kbd>Ctrl</kbd> + <kbd>W</kbd> 关闭标签</li>
                </ul>
              </div>
            )}

            {tabs.map((tab) => {
              if (tab.status === "error") {
                return (
                  <div key={tab.path} className="tab-panel" hidden={tab.path !== activeId}>
                    <div className="error-panel">
                      <h2>无法打开 {tab.name}</h2>
                      <p>{tab.error}</p>
                      <button type="button" className="ghost" onClick={() => void closeTab(tab.path)}>
                        关闭标签
                      </button>
                    </div>
                  </div>
                );
              }
              if (tab.status === "loading") {
                return (
                  <div key={tab.path} className="tab-panel" hidden={tab.path !== activeId}>
                    <div className="loading">正在读取…</div>
                  </div>
                );
              }
              return (
                <div key={tab.path} className="tab-panel" hidden={tab.path !== activeId}>
                  <EditorHost
                    tab={tab}
                    active={tab.path === activeId}
                    highlight={tab.highlight}
                    onMount={(path, view) => views.current.set(path, view)}
                    onDirty={onDirty}
                    onSettledText={onSettledText}
                  />
                </div>
              );
            })}

            {activeTab?.externalChange && (
              <div className="banner">
                磁盘上的文件已被修改。
                <button type="button" className="link" onClick={() => void reloadTab(activeTab.path)}>
                  重新加载
                </button>
                <button
                  type="button"
                  className="link"
                  onClick={() => updateTab(activeTab.path, { externalChange: false })}
                >
                  忽略
                </button>
              </div>
            )}
          </div>

          <footer className="statusbar">
            <span className="status-path" title={activeTab?.path ?? ""}>
              {activeTab?.path ?? ""}
            </span>
            <span>{activeTab?.highlight?.language ?? ""}</span>
            <span>{activeTab ? `${activeTab.encoding} · ${activeTab.eol}` : ""}</span>
            <span className="status-note">{activeTab?.highlightNote ?? ""}</span>
          </footer>
        </main>
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}

      {osDrop && (
        <div className="drop-overlay">
          <div className="drop-overlay-inner">松开以打开文件</div>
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
