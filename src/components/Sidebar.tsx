import { useEffect, useState } from "react";
import type { MenuItem } from "./ContextMenu";
import { useFileDrag } from "../lib/useFileDrag";
import type { AppData } from "../types";

interface SidebarProps {
  data: AppData;
  activePath: string | null;
  onOpen: (path: string) => void;
  onPickFile: () => void;
  onMenu: (event: React.MouseEvent, items: MenuItem[]) => void;
  onCreateGroup: (name: string, path?: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  onDeleteGroup: (id: string) => void;
  onAddToGroup: (id: string, path: string) => void;
  onRemoveFromGroup: (id: string, path: string) => void;
  onForgetRecent: (path: string) => void;
  onRequestCreateGroup: (path?: string) => void;
  onCopyPath: (path: string) => void;
  createRequest: { token: number; path?: string };
}

type ViewMode = "flat" | "tree";

const VIEW_KEY = "npd.sidebar.view";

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

/** Long absolute paths may wrap, but only at a separator (never inside a segment). */
function withBreaks(text: string): React.ReactNode[] {
  const parts = text.split(/(?<=[\\/])/);
  return parts.flatMap((part, index) => {
    // A hyphen is a legal break opportunity, which would cut names like "npd-s".
    const held = part.replaceAll("-", "-\u2060");
    return index < parts.length - 1 ? [held, <wbr key={index} />] : [held];
  });
}

function countFiles(node: DirNode): number {
  return node.files.length + node.dirs.reduce((sum, child) => sum + countFiles(child), 0);
}

function TreeIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M3 2.5v8.5a1 1 0 0 0 1 1h2.5M3 6.5h3.5M9.5 4.5h3.5M9.5 12h3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="8.5" cy="4.5" r="1.2" fill="currentColor" />
      <circle cx="8.5" cy="12" r="1.2" fill="currentColor" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M6 4h7M6 8h7M6 12h7M3 4h.01M3 8h.01M3 12h.01"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Sidebar(props: SidebarProps) {
  const { data, activePath } = props;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem(VIEW_KEY) === "tree" ? "tree" : "flat"));
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [draftPath, setDraftPath] = useState<string | undefined>(undefined);
  const fileDrag = useFileDrag((path, groupId) => props.onAddToGroup(groupId, path));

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
      : [{ label: "从近期文件移除", onClick: () => props.onForgetRecent(path) }]),
  ];

  const fileRow = (path: string, groupId: string | undefined, depth: number) => (
    <li key={`${groupId ?? "recent"}-${path}`}>
      <button
        type="button"
        className={`file-row${activePath === path ? " active" : ""}${depth > 0 ? " nested" : ""}`}
        style={depth > 0 ? { paddingLeft: 8 + depth * 12 } : undefined}
        title={path}
        onPointerDown={(event) => fileDrag.startDrag(event, path)}
        onClick={() => {
          if (fileDrag.consumedClick()) return;
          props.onOpen(path);
        }}
        onContextMenu={(event) => props.onMenu(event, fileMenu(path, groupId))}
      >
        <span className="file-name">{baseName(path)}</span>
        <span className="file-dir">{dirName(path)}</span>
      </button>
    </li>
  );

  const dirRow = (
    node: DirNode,
    groupId: string | undefined,
    depth: number,
    label?: string,
  ): React.ReactNode => {
    const key = `${groupId ?? "recent"}::${node.path}`;
    const open = !(collapsedDirs[key] ?? false);
    return (
      <li key={`dir-${key}`}>
        <button
          type="button"
          className={`dir-row${label ? " root" : ""}${node.name.includes("/") ? " merged" : ""}`}
          style={{ paddingLeft: 8 + depth * 12 }}
          title={node.path}
          onClick={() => setCollapsedDirs((current) => ({ ...current, [key]: open }))}
        >
          <span className={`chevron${open ? "" : " collapsed"}`}>▾</span>
          <span className="dir-name">{withBreaks(label ?? node.name)}</span>
          <span className="count">{countFiles(node)}</span>
        </button>
        {open && (
          <ul className="file-list">
            {node.dirs.map((child) => dirRow(child, groupId, depth + 1))}
            {node.files.map((path) => fileRow(path, groupId, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  const fileList = (paths: string[], groupId?: string) => {
    if (mode === "flat") {
      return <ul className="file-list">{paths.map((path) => fileRow(path, groupId, 0))}</ul>;
    }
    const tree = compress(buildTree(paths));
    if (!tree.path) {
      return (
        <ul className="file-list tree">
          {tree.dirs.map((node) => dirRow(node, groupId, 0))}
          {tree.files.map((path) => fileRow(path, groupId, 0))}
        </ul>
      );
    }
    return (
      <ul className="file-list tree">
        {dirRow(tree, groupId, 0, tree.path)}
      </ul>
    );
  };

  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <button type="button" className="primary" onClick={props.onPickFile}>
          打开文件
        </button>
        <button
          type="button"
          className="icon-button view-switch"
          title={mode === "flat" ? "切换为树级视图" : "切换为平铺视图"}
          aria-label={mode === "flat" ? "切换为树级视图" : "切换为平铺视图"}
          onClick={() => setMode(mode === "flat" ? "tree" : "flat")}
        >
          {mode === "flat" ? <TreeIcon /> : <ListIcon />}
        </button>
      </div>

      <div className="sidebar-scroll">
        <section className="sidebar-section">
          <header className="section-title">
            近期文件
            <span className="count">{data.recents.length}</span>
          </header>
          {data.recents.length === 0 ? (
            <p className="empty-hint">打开过的文件会出现在这里</p>
          ) : (
            fileList(data.recents.map((entry) => entry.path))
          )}
        </section>

        <section className="sidebar-section">
          <header className="section-title">
            分组
            <button type="button" className="icon-button" title="新建分组" onClick={() => setCreating(true)}>
              +
            </button>
          </header>

          {data.groups.map((group) => {
            const isCollapsed = collapsed[group.id] ?? false;
            return (
              <div
                key={group.id}
                data-group-id={group.id}
                className={`group${fileDrag.drag?.targetGroupId === group.id ? " drop-target" : ""}`}
              >
                <header
                  className="group-head"
                  onClick={() => setCollapsed((c) => ({ ...c, [group.id]: !isCollapsed }))}
                  onContextMenu={(event) => props.onMenu(event, groupMenu(group.id))}
                >
                  <span className={`chevron${isCollapsed ? " collapsed" : ""}`}>▾</span>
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
                  <span className="count">{group.items.length}</span>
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
