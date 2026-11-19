import { useEffect, useState } from "react";
import type { MenuItem } from "./ContextMenu";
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
  createRequest: { token: number; path?: string };
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function dirName(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "";
}

export function Sidebar(props: SidebarProps) {
  const { data, activePath } = props;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [draftPath, setDraftPath] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (props.createRequest.token === 0) return;
    setDraftPath(props.createRequest.path);
    setCreating(true);
  }, [props.createRequest.token, props.createRequest.path]);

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

  const fileRow = (path: string, groupId?: string) => (
    <li key={`${groupId ?? "recent"}-${path}`}>
      <button
        type="button"
        draggable
        className={`file-row${activePath === path ? " active" : ""}`}
        title={path}
        onClick={() => props.onOpen(path)}
        onContextMenu={(event) => props.onMenu(event, fileMenu(path, groupId))}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", path);
          event.dataTransfer.effectAllowed = "copy";
        }}
      >
        <span className="file-name">{baseName(path)}</span>
        <span className="file-dir">{dirName(path)}</span>
      </button>
    </li>
  );

  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <button type="button" className="primary" onClick={props.onPickFile}>
          打开文件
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
            <ul className="file-list">{data.recents.map((entry) => fileRow(entry.path))}</ul>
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
                className={`group${dropTarget === group.id ? " drop-target" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  setDropTarget(group.id);
                }}
                onDragLeave={() => setDropTarget((current) => (current === group.id ? null : current))}
                onDrop={(event) => {
                  event.preventDefault();
                  const path = event.dataTransfer.getData("text/plain");
                  setDropTarget(null);
                  if (path) props.onAddToGroup(group.id, path);
                }}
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
                {!isCollapsed && (
                  <ul className="file-list">
                    {group.items.length === 0 ? (
                      <li className="empty-hint">把文件拖到这里</li>
                    ) : (
                      group.items.map((path) => fileRow(path, group.id))
                    )}
                  </ul>
                )}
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
    </div>
  );
}
