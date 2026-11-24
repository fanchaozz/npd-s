import React, { useEffect, useMemo, useRef, useState } from "react";
import { FileIcon, IconClose, IconSearch } from "./Icons";
import type { Group, RecentEntry, Tab } from "../types";

export interface QuickOpenItem {
  key: string;
  type: "tab" | "recent" | "group";
  name: string;
  path: string;
  tabId?: string;
  groupName?: string;
  score?: number;
}

interface QuickOpenModalProps {
  open: boolean;
  tabs: Tab[];
  activeId: string | null;
  recents: RecentEntry[];
  groups: Group[];
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onOpenFile: (path: string) => void;
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function dirName(path: string): string {
  const clean = path.replace(/^[\\/]+|[\\/]+$/g, "");
  const parts = clean.split(/[\\/]/);
  if (parts.length <= 1) return "";
  return parts.slice(0, parts.length - 1).join("/");
}

export function QuickOpenModal({
  open,
  tabs,
  activeId,
  recents,
  groups,
  onClose,
  onSelectTab,
  onOpenFile,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 汇聚所有候选条目并去重
  const allCandidates = useMemo<QuickOpenItem[]>(() => {
    const map = new Map<string, QuickOpenItem>();

    // 1. 打开的标签页
    for (const tab of tabs) {
      if (tab.path) {
        const norm = tab.path.toLowerCase();
        map.set(norm, {
          key: `tab:${tab.id}`,
          type: "tab",
          name: tab.name,
          path: tab.path,
          tabId: tab.id,
        });
      } else if (tab.kind === "untitled") {
        map.set(`untitled:${tab.id}`, {
          key: `tab:${tab.id}`,
          type: "tab",
          name: tab.name,
          path: "新建草稿",
          tabId: tab.id,
        });
      }
    }

    // 2. 分组中的文件
    for (const g of groups) {
      for (const itemPath of g.items) {
        const norm = itemPath.toLowerCase();
        const existing = map.get(norm);
        if (existing) {
          existing.groupName = existing.groupName ? `${existing.groupName}, ${g.name}` : g.name;
        } else {
          map.set(norm, {
            key: `group:${g.id}:${itemPath}`,
            type: "group",
            name: baseName(itemPath),
            path: itemPath,
            groupName: g.name,
          });
        }
      }
    }

    // 3. 近期历史文件
    for (const r of recents) {
      const norm = r.path.toLowerCase();
      if (!map.has(norm)) {
        map.set(norm, {
          key: `recent:${r.path}`,
          type: "recent",
          name: r.name || baseName(r.path),
          path: r.path,
        });
      }
    }

    return Array.from(map.values());
  }, [tabs, groups, recents]);

  // 根据 query 过滤与排序
  const filteredItems = useMemo<QuickOpenItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // 默认排序：已打开标签在先，其次是其它近期/分组文件
      return allCandidates.slice(0, 30);
    }

    const scored: (QuickOpenItem & { score: number })[] = [];

    for (const item of allCandidates) {
      const nameLower = item.name.toLowerCase();
      const pathLower = item.path.toLowerCase();

      let score = -1;

      if (nameLower === q) {
        score = 200;
      } else if (nameLower.startsWith(q)) {
        score = 150;
      } else if (nameLower.includes(q)) {
        score = 100 - nameLower.indexOf(q);
      } else if (pathLower.includes(q)) {
        score = 50 - Math.min(pathLower.indexOf(q), 40);
      }

      if (score > 0) {
        // 打开中的标签增加微小权重
        if (item.type === "tab") score += 10;
        scored.push({ ...item, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 30);
  }, [allCandidates, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // 确保选中项在可视区域内
  useEffect(() => {
    if (!listRef.current) return;
    const activeEl = listRef.current.querySelector(".quick-open-item.active") as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  const handleSelect = (item: QuickOpenItem) => {
    onClose();
    if (item.tabId) {
      onSelectTab(item.tabId);
    } else if (item.path && item.path !== "新建草稿") {
      onOpenFile(item.path);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (filteredItems.length === 0 ? 0 : (prev + 1) % filteredItems.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filteredItems.length === 0 ? 0 : (prev - 1 + filteredItems.length) % filteredItems.length,
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredItems[selectedIndex]) {
        handleSelect(filteredItems[selectedIndex]);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  if (!open) return null;

  return (
    <div className="quick-open-overlay" onClick={onClose}>
      <div className="quick-open-modal" onClick={(e) => e.stopPropagation()}>
        <div className="quick-open-search-bar">
          <IconSearch size={16} className="quick-open-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="quick-open-input"
            placeholder="搜索已打开的标签、最近文件或分组文件... (↑↓ 选择，Enter 打开)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {query ? (
            <button
              type="button"
              className="quick-open-clear-btn"
              title="清空"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <IconClose size={14} />
            </button>
          ) : (
            <span className="quick-open-esc-hint">Esc</span>
          )}
        </div>

        <div className="quick-open-list" ref={listRef}>
          {filteredItems.length === 0 ? (
            <div className="quick-open-empty">未找到匹配的文件</div>
          ) : (
            filteredItems.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isCurrentActive = item.tabId === activeId;
              const dir = dirName(item.path);

              return (
                <div
                  key={item.key}
                  className={`quick-open-item${isSelected ? " active" : ""}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => handleSelect(item)}
                >
                  <FileIcon path={item.path || item.name} size={16} className="quick-open-item-icon" />
                  <div className="quick-open-item-main">
                    <span className="quick-open-item-name">{item.name}</span>
                    {dir && <span className="quick-open-item-dir" title={item.path}>{dir}</span>}
                  </div>

                  <div className="quick-open-item-badges">
                    {item.type === "tab" && (
                      <span className={`quick-open-badge badge-tab${isCurrentActive ? " current" : ""}`}>
                        {isCurrentActive ? "当前标签" : "已打开"}
                      </span>
                    )}
                    {item.groupName && (
                      <span className="quick-open-badge badge-group" title={`分组: ${item.groupName}`}>
                        {item.groupName}
                      </span>
                    )}
                    {item.type === "recent" && (
                      <span className="quick-open-badge badge-recent">最近</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="quick-open-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> 切换选项
          </span>
          <span>
            <kbd>Enter</kbd> 确认打开
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </div>
      </div>
    </div>
  );
}
