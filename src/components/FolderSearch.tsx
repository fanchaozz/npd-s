import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconClose, IconSearch } from "./Icons";
import type { SearchOutcome } from "../types";

export interface SearchTarget {
  path: string;
  line: number;
  column: number;
  length: number;
}

interface FolderSearchProps {
  open: boolean;
  /** 默认搜索范围：当前文件所在目录。 */
  root: string | null;
  onClose: () => void;
  onPickFolder: () => Promise<string | null>;
  onSearch: (root: string, query: string, caseSensitive: boolean) => Promise<SearchOutcome>;
  onOpenHit: (target: SearchTarget) => void;
}

interface Row {
  index: number;
  path: string;
  name: string;
  line: number;
  column: number;
  preview: string;
  start: number;
  len: number;
}

function dirName(path: string): string {
  const parts = path.split(/[\\/]/);
  parts.pop();
  return parts.join("\\");
}

/// 只保留末尾两段，路径过长时不至于撑爆范围栏。
function shortPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return parts.join("\\");
  return `…\\${parts.slice(-2).join("\\")}`;
}

function compactDir(path: string, root: string | null): string {
  if (!root) return path;
  const relative = path.startsWith(root) ? path.slice(root.length) : path;
  return relative.replace(/^[\\/]+/, "").replace(/[\\/]/g, " › ") || ".";
}

export function FolderSearch({
  open,
  root,
  onClose,
  onPickFolder,
  onSearch,
  onOpenHit,
}: FolderSearchProps) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [scope, setScope] = useState<string | null>(root);
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setScope(root);
    setQuery("");
    setOutcome(null);
    setError(null);
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open, root]);

  // 结果拍平成一行一条，便于上下键连续遍历
  const groups = useMemo(() => {
    const rows: Row[] = [];
    const list = (outcome?.files ?? []).map((file) => {
      const hits = file.hits.map((hit) => {
        const index = rows.length;
        rows.push({ index, path: file.path, name: file.name, ...hit });
        return { hit, index };
      });
      return { file, hits };
    });
    return { list, rows };
  }, [outcome]);

  const rows = groups.rows;

  const run = useCallback(
    async (target: string, text: string, exact: boolean) => {
      const needle = text.trim();
      if (!needle) {
        setOutcome(null);
        setError(null);
        return;
      }
      const current = ++seq.current;
      setBusy(true);
      setError(null);
      try {
        const result = await onSearch(target, needle, exact);
        if (seq.current !== current) return;
        setOutcome(result);
        setActive(0);
      } catch (caught) {
        if (seq.current !== current) return;
        setOutcome(null);
        setError(String(caught));
      } finally {
        if (seq.current === current) setBusy(false);
      }
    },
    [onSearch],
  );

  // 输入停顿后再搜，避免每个按键都扫盘
  useEffect(() => {
    if (!open || !scope) return;
    if (!query.trim()) {
      setOutcome(null);
      setError(null);
      setBusy(false);
      return;
    }
    const timer = window.setTimeout(() => void run(scope, query, caseSensitive), 260);
    return () => window.clearTimeout(timer);
  }, [open, scope, query, caseSensitive, run]);

  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (!open) return null;

  const total = rows.length;
  const openHit = (index: number) => {
    const row = rows[index];
    if (!row) return;
    onOpenHit({ path: row.path, line: row.line, column: row.column, length: row.len });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((prev) => (total === 0 ? 0 : (prev + 1) % total));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((prev) => (total === 0 ? 0 : (prev - 1 + total) % total));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      openHit(active);
    }
  };

  return (
    <div className="folder-search-overlay" onMouseDown={onClose}>
      <div className="folder-search" onMouseDown={(event) => event.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="folder-search-head">
          <IconSearch size={15} />
          <input
            ref={inputRef}
            className="folder-search-input"
            placeholder="在文件夹中查找"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className={`folder-search-toggle${caseSensitive ? " active" : ""}`}
            title="区分大小写"
            onClick={() => setCaseSensitive((prev) => !prev)}
          >
            Aa
          </button>
          <button type="button" className="folder-search-close" title="关闭" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        <div className="folder-search-scope">
          <span className="folder-search-scope-path" title={scope ?? ""}>
            {scope ? shortPath(scope) : "尚未确定搜索范围"}
          </span>
          <button
            type="button"
            className="link-button"
            onClick={async () => {
              const picked = await onPickFolder();
              if (!picked) return;
              setScope(picked);
              void run(picked, query, caseSensitive);
            }}
          >
            选择文件夹
          </button>
        </div>

        <div className="folder-search-body" ref={listRef}>
          {error && <div className="folder-search-empty">{error}</div>}
          {!error && busy && total === 0 && <div className="folder-search-empty">正在搜索…</div>}
          {!error && !busy && query.trim() && total === 0 && (
            <div className="folder-search-empty">没有匹配结果</div>
          )}
          {!query.trim() && (
            <div className="folder-search-empty">输入关键字开始搜索，回车跳转到第一条结果</div>
          )}
          {groups.list.map(({ file, hits }) => (
            <div className="folder-search-group" key={file.path}>
              <div className="folder-search-file" title={file.path}>
                <span className="folder-search-name">{file.name}</span>
                <span className="folder-search-dir">
                  {scope ? compactDir(dirName(file.path), scope) : dirName(file.path)}
                </span>
                <span className="folder-search-count">{file.hits.length}</span>
              </div>
              {hits.map(({ hit, index }) => (
                <button
                  type="button"
                  key={`${file.path}:${hit.line}:${hit.column}`}
                  data-index={index}
                  className={`folder-search-hit${index === active ? " active" : ""}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => openHit(index)}
                >
                  <span className="folder-search-line">{hit.line}</span>
                  <span className="folder-search-preview">
                    {hit.preview.slice(0, hit.start)}
                    <mark>{hit.preview.slice(hit.start, hit.start + hit.len)}</mark>
                    {hit.preview.slice(hit.start + hit.len)}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="folder-search-foot">
          <span>
            {total > 0
              ? `${groups.list.length} 个文件 · ${total} 处匹配`
              : outcome
                ? `扫描 ${outcome.scanned} 个文件`
                : ""}
            {outcome?.truncated ? " · 结果已截断" : ""}
          </span>
          <span className="folder-search-hint">↑↓ 选择 · Enter 打开 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
