import { useEffect, useRef, useState } from "react";
import type { MenuItem } from "./ContextMenu";
import {
  FileIcon,
  IconChevron,
  IconFolder,
  IconFolderOpen,
  IconFolderOpenAction,
  IconList,
  IconPin,
  IconPlus,
  IconTrash,
  IconTree,
} from "./Icons";
import { useFileDrag } from "../lib/useFileDrag";
import type { AppData } from "../types";

interface SidebarProps {
  data: AppData;
  activePath: string | null;
  onOpen: (path: string) => void;
  onPickFile: () => void;
  onNewFile?: (event: React.MouseEvent<HTMLElement>) => void;
  onMenu: (event: React.MouseEvent, items: MenuItem[]) => void;
  onCreateGroup: (name: string, path?: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  onDeleteGroup: (id: string) => void;
  onAddToGroup: (id: string, path: string) => void;
  onReorderGroupItems: (id: string, items: string[]) => void;
  onRemoveFromGroup: (id: string, path: string) => void;
  onForgetRecent: (path: string) => void;
  onClearRecents?: () => void;
  onReorderGroups?: (ids: string[]) => void;
  /** 磁盘上已不存在的近期文件，用淡显 + 提示标注。 */
  missingPaths?: Set<string>;
  onTogglePin: (path: string, pinned: boolean) => void;
  onRequestCreateGroup: (path?: string) => void;
  onCopyPath: (path: string) => void;
  onRevealInExplorer?: (path: string) => void;
  createRequest: { token: number; path?: string };
}

type ViewMode = "flat" | "tree";

const VIEW_KEY = "npd.sidebar.view";
const SECTIONS_KEY = "npd.sidebar.sections";

interface DirNode {
  name: string;
  path: string;
  dirs: DirNode[];
  files: string[];
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function dirName(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "";
}

function commonDir(paths: string[]): string {
  const dirs = paths.map(dirName).filter(Boolean);
  if (dirs.length === 0) return "";
  const first = dirs[0];
  if (dirs.every((dir) => dir.toLowerCase() === first.toLowerCase())) {
    return first;
  }
  let prefix = dirs[0];
  for (const dir of dirs.slice(1)) {
    let index = 0;
    while (index < prefix.length && index < dir.length && prefix[index].toLowerCase() === dir[index].toLowerCase()) {
      index += 1;
    }
    prefix = prefix.slice(0, index);
  }
  const cut = Math.max(prefix.lastIndexOf("\\"), prefix.lastIndexOf("/"));
  return cut > 0 ? prefix.slice(0, cut) : "";
}

/** Merges each folder that holds a single subfolder and no files into one row. */
function compress(node: DirNode): DirNode {
  let current = node;
  current.dirs = current.dirs.map(compress);
  while (current.dirs.length === 1 && current.files.length === 0) {
    const only = current.dirs[0];
    current = {
      name: `${current.name}/${only.name}`,
      path: only.path,
      dirs: only.dirs,
      files: only.files,
    };
  }
  return current;
}

/** Folds paths into a tree rooted at their deepest shared folder. */
function buildTree(paths: string[]): DirNode {
  const rootDir = commonDir(paths);
  const root: DirNode = { name: rootDir, path: rootDir, dirs: [], files: [] };
  const offset = rootDir ? rootDir.length + 1 : 0;

  for (const path of paths) {
    const dir = dirName(path);
    let node = root;
    if (dir.length > offset) {
      for (const match of dir.slice(offset).matchAll(/[^\\/]+/g)) {
        const full = dir.slice(0, offset + match.index + match[0].length);
        let child = node.dirs.find((entry) => entry.path.toLowerCase() === full.toLowerCase());
        if (!child) {
          child = { name: match[0], path: full, dirs: [], files: [] };
          node.dirs.push(child);
        }
        node = child;
      }
    }
    node.files.push(path);
  }

  root.dirs = root.dirs.map(compress);
  return root;
}

/** 智能精炼深层长路径展示，避免生硬折行，保留末端 2 级 */
function compactPath(path: string): string {
  const isWindows = path.includes("\\");
  const sep = isWindows ? "\\" : "/";
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return path;
  return `…${sep}${parts.slice(-2).join(sep)}`;
}

function countFiles(node: DirNode): number {
  return node.files.length + node.dirs.reduce((sum, child) => sum + countFiles(child), 0);
}

export function Sidebar(props: SidebarProps) {
  const { data, activePath } = props;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [sections, setSections] = useState<{ recents: boolean; groups: boolean }>(() => {
    try {
      const raw = localStorage.getItem(SECTIONS_KEY);
      if (raw) return { recents: false, groups: false, ...JSON.parse(raw) };
    } catch {
      /* ignore */
    }
    return { recents: false, groups: false };
  });
  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [dropGroupId, setDropGroupId] = useState<string | null>(null);
  const groupDrag = useRef<{ id: string; x: number; y: number; active: boolean } | null>(null);
  const dragClick = useRef(false);
  const dragState = useRef<{ groups: AppData["groups"]; drop: string | null; onReorder?: (ids: string[]) => void }>({
    groups: [],
    drop: null,
  });
  dragState.current.groups = data.groups;
  dragState.current.drop = dropGroupId;
  dragState.current.onReorder = props.onReorderGroups;
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem(VIEW_KEY) === "tree" ? "tree" : "flat"));
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [draftPath, setDraftPath] = useState<string | undefined>(undefined);
  const fileDrag = useFileDrag({
    onDrop: (path, groupId) => props.onAddToGroup(groupId, path),
    onReorder: (groupId, path, targetPath, after) => {
      const group = data.groups.find((item) => item.id === groupId);
      if (!group) return;
      const from = group.items.findIndex((item) => item.toLowerCase() === path.toLowerCase());
      if (from < 0) return;
      const ordered = group.items.filter((_, index) => index !== from);
      const target = ordered.findIndex((item) => item.toLowerCase() === targetPath.toLowerCase());
      if (target < 0) return;
      ordered.splice(after ? target + 1 : target, 0, group.items[from]);
      if (ordered.every((item, index) => item === group.items[index])) return;
      props.onReorderGroupItems(groupId, ordered);
    },
  });
  const pinnedPaths = new Set(
    data.recents.filter((entry) => entry.pinned).map((entry) => entry.path.toLowerCase()),
  );

  useEffect(() => {
    if (props.createRequest.token === 0) return;
    setDraftPath(props.createRequest.path);
    setCreating(true);
  }, [props.createRequest.token, props.createRequest.path]);

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, mode);
  }, [mode]);

  const groupMenu = (groupId: string): MenuItem[] => [
    {
      label: "重命名分组",
      onClick: () => {
        const group = data.groups.find((g) => g.id === groupId);
        setRenaming(groupId);
        setRenameDraft(group?.name ?? "");
      },
    },
    { label: "删除分组", danger: true, onClick: () => props.onDeleteGroup(groupId) },
  ];

  const fileMenu = (path: string, groupId?: string): MenuItem[] => [
    { label: "打开", onClick: () => props.onOpen(path) },
    { label: "复制完整路径", onClick: () => props.onCopyPath(path) },
    ...(props.onRevealInExplorer
      ? [{ label: "在资源管理器中显示", onClick: () => props.onRevealInExplorer?.(path) }]
      : []),
    {
      label: "添加到分组",
      children: [
        ...data.groups.map((group) => ({
          label: group.name,
          onClick: () => props.onAddToGroup(group.id, path),
        })),
        ...(data.groups.length > 0 ? [{ label: "", separator: true }] : []),
        { label: "新建分组…", onClick: () => props.onRequestCreateGroup(path) },
      ],
    },
    { label: "", separator: true },
    ...(groupId
      ? [{ label: "从分组移除", onClick: () => props.onRemoveFromGroup(groupId, path) }]
      : [
          {
            label: pinnedPaths.has(path.toLowerCase()) ? "取消置顶" : "在近期文件中置顶",
            onClick: () => props.onTogglePin(path, !pinnedPaths.has(path.toLowerCase())),
          },
          { label: "从近期文件移除", onClick: () => props.onForgetRecent(path) },
        ]),
  ];

  // 分组拖动排序：用指针事件而非 HTML5 DnD，WebView2 里后者起不了拖
  const startGroupDrag = (event: React.PointerEvent, id: string) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("input")) return;
    groupDrag.current = { id, x: event.clientX, y: event.clientY, active: false };
  };

  const toggleSection = (key: "recents" | "groups") => {
    setSections((current) => {
      const next = { ...current, [key]: !current[key] };
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
      return next;
    });
  };

  const consumeDragClick = () => {
    const dragged = dragClick.current;
    dragClick.current = false;
    return dragged;
  };

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const state = groupDrag.current;
      if (!state) return;
      // 在窗口外松开时收不到 pointerup，靠按键状态收尾
      if (event.buttons === 0) {
        up();
        return;
      }
      if (!state.active) {
        if (Math.abs(event.clientX - state.x) < 5 && Math.abs(event.clientY - state.y) < 5) return;
        state.active = true;
        setDragGroupId(state.id);
        // 拖动期间禁止选中文本，否则扫过文件列表会高亮一片
        document.body.classList.add("dragging-group");
      }
      event.preventDefault();
      const element = document.elementFromPoint(event.clientX, event.clientY);
      const target = element?.closest("[data-group-id]")?.getAttribute("data-group-id") ?? null;
      setDropGroupId(target && target !== state.id ? target : null);
    };

    const up = () => {
      const state = groupDrag.current;
      groupDrag.current = null;
      setDragGroupId(null);
      setDropGroupId(null);
      document.body.classList.remove("dragging-group");
      if (!state?.active) return;
      dragClick.current = true;

      const drop = dragState.current.drop;
      const order = dragState.current.groups.map((group) => group.id);
      const from = order.indexOf(state.id);
      const to = drop ? order.indexOf(drop) : -1;
      if (from < 0 || to < 0 || from === to) return;
      order.splice(to, 0, order.splice(from, 1)[0]);
      dragState.current.onReorder?.(order);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  // 缩进网格：每层 18px；行首 6px；目录 chevron 宽 14px + 间距 6px = 20px 占位。
  const INDENT = 18;
  const indentStyle = (depth: number, extra = 0): React.CSSProperties => ({
    paddingLeft: 6 + depth * INDENT + extra,
  });

  /** `nested` 表示「树级视图里的子项」，只有它才隐藏行尾路径。 */
  const fileRow = (path: string, groupId: string | undefined, depth: number, nested: boolean) => {
    const isActive = activePath === path;
    const drag = fileDrag.drag;
    const dragging = !!drag && drag.path === path && drag.sourceGroupId === (groupId ?? null);
    const reorder = drag?.reorder;
    const reorderClass =
      reorder && reorder.groupId === groupId && reorder.path === path
        ? reorder.after
          ? " reorder-after"
          : " reorder-before"
        : "";
    return (
      <li key={`${groupId ?? "recent"}-${path}`}>
        <button
          type="button"
          className={`file-row${isActive ? " active" : ""}${nested ? " nested" : ""}${
            props.missingPaths?.has(path.toLowerCase()) ? " missing" : ""
          }${dragging ? " dragging-file" : ""}${reorderClass}`}
          style={depth > 0 ? indentStyle(depth, 20) : undefined}
          title={props.missingPaths?.has(path.toLowerCase()) ? `${path}（文件已不存在）` : path}
          data-file-path={path}
          data-file-group={groupId ?? ""}
          onPointerDown={(event) => fileDrag.startDrag(event, path, groupId)}
          onClick={() => {
            if (fileDrag.consumedClick()) return;
            props.onOpen(path);
          }}
          onContextMenu={(event) => props.onMenu(event, fileMenu(path, groupId))}
        >
          <span className="file-icon-wrap">
            <FileIcon path={path} size={14} />
          </span>
          {!groupId && pinnedPaths.has(path.toLowerCase()) && (
            <span className="pin-badge" title="已置顶" aria-label="已置顶">
              <IconPin size={11} />
            </span>
          )}
          <span className="file-name" title={path}>
            {baseName(path)}
          </span>
          {!nested && (
            <span className="file-dir" title={path}>
              {compactPath(dirName(path))}
            </span>
          )}
        </button>
      </li>
    );
  };

  const dirRow = (
    node: DirNode,
    groupId: string | undefined,
    depth: number,
    label?: string,
  ): React.ReactNode => {
    const key = `${groupId ?? "recent"}::${node.path}`;
    const open = !(collapsedDirs[key] ?? false);
    const displayName = label ? compactPath(label) : (node.name.includes("/") ? compactPath(node.name) : node.name);

    return (
      <li key={`dir-${key}`}>
        <button
          type="button"
          className={`dir-row${label ? " root" : ""}${node.name.includes("/") ? " merged" : ""}`}
          style={indentStyle(depth)}
          title={node.path}
          onClick={() => setCollapsedDirs((current) => ({ ...current, [key]: open }))}
        >
          <span className="dir-chevron">
            <IconChevron expanded={open} size={11} />
          </span>
          <span className="dir-icon-wrap">
            {open ? <IconFolderOpen size={14} /> : <IconFolder size={14} />}
          </span>
          <span className="dir-name" title={node.path}>
            {displayName}
          </span>
          <span className="badge count">{countFiles(node)}</span>
        </button>
        {open && (
          <ul className="file-list">
            {node.dirs.map((child) => dirRow(child, groupId, depth + 1))}
            {node.files.map((path) => fileRow(path, groupId, depth + 1, true))}
          </ul>
        )}
      </li>
    );
  };

  const fileList = (paths: string[], groupId?: string) => {
    // 分组内容整体比分组名深一级，否则分组头与内部树根齐平、看不出从属关系。
    const base = groupId ? 1 : 0;

    if (mode === "flat") {
      return (
        <ul className="file-list">
          {paths.map((path) => fileRow(path, groupId, base, false))}
        </ul>
      );
    }

    const tree = compress(buildTree(paths));
    if (!tree.path) {
      return (
        <ul className="file-list tree">
          {tree.dirs.map((node) => dirRow(node, groupId, base))}
          {tree.files.map((path) => fileRow(path, groupId, base, true))}
        </ul>
      );
    }
    return (
      <ul className="file-list tree">
        {dirRow(tree, groupId, base, tree.path)}
      </ul>
    );
  };

  return (
    <div className="sidebar">
      {/* 现代极简侧栏导航头：近期文件 + 快捷动作图标 */}
      <div className="sidebar-scroll">
        <section className={`sidebar-section recents${sections.recents ? " collapsed" : ""}`}>
          <header className="section-title">
            <button
              type="button"
              className="section-toggle"
              title={sections.recents ? "展开近期文件" : "折叠近期文件"}
              onClick={() => toggleSection("recents")}
            >
              <IconChevron expanded={!sections.recents} size={10} />
              <span>近期文件</span>
              <span className="badge count">{data.recents.length}</span>
            </button>
            <div className="section-actions">
              {props.onClearRecents && data.recents.length > 0 && (
                <button
                  type="button"
                  className="icon-action"
                  title="清空近期记录"
                  aria-label="清空近期记录"
                  onClick={props.onClearRecents}
                >
                  <IconTrash size={13} />
                </button>
              )}
              {props.onNewFile && (
                <button
                  type="button"
                  className="icon-action"
                  title="新建 (Ctrl+N / Ctrl+Shift+N)"
                  aria-label="新建"
                  onClick={props.onNewFile}
                >
                  <IconPlus size={13} />
                </button>
              )}
              <button
                type="button"
                className="icon-action"
                title="打开本地文件 (Ctrl+O)"
                onClick={props.onPickFile}
              >
                <IconFolderOpenAction size={13} />
              </button>
              <button
                type="button"
                className="icon-action view-switch"
                title={mode === "flat" ? "切换为树级视图" : "切换为平铺视图"}
                aria-label={mode === "flat" ? "切换为树级视图" : "切换为平铺视图"}
                onClick={() => setMode(mode === "flat" ? "tree" : "flat")}
              >
                {mode === "flat" ? <IconTree size={13} /> : <IconList size={13} />}
              </button>
            </div>
          </header>

          <div className="section-body">
            {data.recents.length === 0 ? (
              <p className="empty-hint">打开过的文件会出现在这里</p>
            ) : (
              fileList(data.recents.map((entry) => entry.path))
            )}
          </div>
        </section>

        <section className={`sidebar-section groups${sections.groups ? " collapsed" : ""}`}>
          <header className="section-title">
            <button
              type="button"
              className="section-toggle"
              title={sections.groups ? "展开分组" : "折叠分组"}
              onClick={() => toggleSection("groups")}
            >
              <IconChevron expanded={!sections.groups} size={10} />
              <span>分组</span>
              <span className="badge count">{data.groups.length}</span>
            </button>
            <div className="section-actions">
              <button
                type="button"
                className="icon-action"
                title="新建分组"
                onClick={() => setCreating(true)}
              >
                <IconPlus size={13} />
              </button>
            </div>
          </header>

          <div className="section-body">
          {data.groups.map((group) => {
            const isCollapsed = collapsed[group.id] ?? false;
            return (
              <div
                key={group.id}
                data-group-id={group.id}
                className={`group${fileDrag.drag?.targetGroupId === group.id ? " drop-target" : ""}${
                  dragGroupId === group.id ? " dragging" : ""
                }${dropGroupId === group.id ? " drop-here" : ""}`}
              >
                <header
                  className="group-head"
                  onPointerDown={(event) => startGroupDrag(event, group.id)}
                  onClick={() => {
                    if (consumeDragClick()) return;
                    setCollapsed((c) => ({ ...c, [group.id]: !isCollapsed }));
                  }}
                  onContextMenu={(event) => props.onMenu(event, groupMenu(group.id))}
                >
                  <span className="group-chevron">
                    <IconChevron expanded={!isCollapsed} size={11} />
                  </span>
                  <span className="dir-icon-wrap">
                    {!isCollapsed ? <IconFolderOpen size={14} /> : <IconFolder size={14} />}
                  </span>
                  {renaming === group.id ? (
                    <input
                      autoFocus
                      className="inline-input"
                      value={renameDraft}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onBlur={() => {
                        props.onRenameGroup(group.id, renameDraft);
                        setRenaming(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          props.onRenameGroup(group.id, renameDraft);
                          setRenaming(null);
                        }
                        if (event.key === "Escape") setRenaming(null);
                      }}
                    />
                  ) : (
                    <span className="group-name">{group.name}</span>
                  )}
                  <span className="badge count">{group.items.length}</span>
                </header>
                {!isCollapsed &&
                  (group.items.length === 0 ? (
                    <ul className="file-list">
                      <li className="empty-hint">把文件拖到这里</li>
                    </ul>
                  ) : (
                    fileList(group.items, group.id)
                  ))}
              </div>
            );
          })}

          {creating && (
            <input
              autoFocus
              className="inline-input block"
              placeholder="分组名称"
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              onBlur={() => {
                if (draftName.trim()) props.onCreateGroup(draftName.trim(), draftPath);
                setDraftName("");
                setDraftPath(undefined);
                setCreating(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  if (draftName.trim()) props.onCreateGroup(draftName.trim(), draftPath);
                  setDraftName("");
                  setDraftPath(undefined);
                  setCreating(false);
                }
                if (event.key === "Escape") {
                  setDraftName("");
                  setDraftPath(undefined);
                  setCreating(false);
                }
              }}
            />
          )}
          </div>
        </section>
      </div>

      {fileDrag.drag && (
        <div
          className="drag-ghost"
          style={{ left: fileDrag.drag.x + 14, top: fileDrag.drag.y + 10 }}
        >
          {baseName(fileDrag.drag.path)}
        </div>
      )}
    </div>
  );
}
