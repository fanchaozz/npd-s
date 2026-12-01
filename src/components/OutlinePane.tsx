import { useEffect, useRef, useState } from "react";
import type { OutlineEntry } from "../lib/markdown";

interface OutlinePaneProps {
  width?: number;
  entries: OutlineEntry[];
  /** 目录折叠按钮的开关状态。 */
  onClose: () => void;
  onSelect: (entry: OutlineEntry) => void;
  activeId?: string | null;
}

export function OutlinePane({ width = 240, entries, onClose, onSelect, activeId }: OutlinePaneProps) {
  const [filter, setFilter] = useState("");
  const [showFilter, setShowFilter] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (showFilter) inputRef.current?.focus();
  }, [showFilter]);

  useEffect(() => {
    if (!activeId) return;
    listRef.current?.querySelector<HTMLElement>(`[data-outline="${activeId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const needle = filter.trim().toLowerCase();
  const visible = needle ? entries.filter((entry) => entry.text.toLowerCase().includes(needle)) : entries;
  const minLevel = entries.reduce((min, entry) => Math.min(min, entry.level), 6);

  return (
    <aside className="outline-pane" style={{ width }}>
      <header className="outline-head">
        <span className="outline-title">大纲</span>
        <span className="badge count">{entries.length}</span>
        <div className="outline-actions">
          <button
            type="button"
            className={`icon-button${showFilter ? " active" : ""}`}
            title="筛选标题"
            aria-label="筛选标题"
            onClick={() => {
              setShowFilter((open) => !open);
              setFilter("");
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </button>
          <button type="button" className="icon-button" title="关闭大纲" aria-label="关闭大纲" onClick={onClose}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </header>

      {showFilter && (
        <input
          ref={inputRef}
          className="outline-filter"
          placeholder="筛选标题"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setShowFilter(false);
              setFilter("");
            }
          }}
        />
      )}

      <div className="outline-list" ref={listRef}>
        {visible.length === 0 && (
          <p className="empty-hint">{entries.length === 0 ? "文档里还没有标题" : "没有匹配的标题"}</p>
        )}
        {visible.map((entry) => (
          <button
            type="button"
            key={entry.id}
            data-outline={entry.id}
            className={`outline-item level-${entry.level}${entry.id === activeId ? " active" : ""}`}
            style={{ paddingLeft: 10 + (entry.level - minLevel) * 12 }}
            title={`第 ${entry.line} 行 · ${entry.text}`}
            onClick={() => onSelect(entry)}
          >
            <span className="outline-marker">H{entry.level}</span>
            <span className="outline-text">{entry.text}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
