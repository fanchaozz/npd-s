import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isDesktop, openExternalUrl } from "../lib/ipc";
import { renderMarkdown } from "../lib/markdown";

interface MarkdownPreviewProps {
  text: string;
  /** 当前文件所在目录，用于解析相对路径的图片与链接。 */
  fileDir: string | null;
  /** 目录点击请求滚动；token 变化才触发一次，避免回滚。 */
  scrollRequest?: { id: string; token: number } | null;
  /** 滚动时把视口顶部所在的标题回传给目录高亮。 */
  onActiveHeading?: (id: string) => void;
  /** 递增即打开阅读视图内的查找栏（Ctrl+F）。 */
  findToken?: number;
  /** 跟随「自动换行」设置：代码块里的长行是否软换行。 */
  lineWrapping?: boolean;
  onOpenFile?: (path: string) => void;
}

const FIND_HIGHLIGHT = "md-find";
const FIND_CURRENT = "md-find-current";
const MAX_FIND_RANGES = 3000;

function joinPath(dir: string | null, relative: string): string | null {
  if (!dir) return null;
  if (/^[a-zA-Z]:[\\/]/.test(relative) || relative.startsWith("\\\\")) return relative;
  const parts = dir.replace(/[\\/]+$/, "").split(/[\\/]/);
  for (const segment of relative.split(/[\\/]/)) {
    if (segment === "..") parts.pop();
    else if (segment !== "." && segment !== "") parts.push(segment);
  }
  return parts.join("\\");
}

/** 用 CSS Custom Highlight API 着色，避免往渲染好的 DOM 里插节点。 */
function supportsHighlights(): boolean {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof window.Highlight === "function";
}

function collectRanges(root: HTMLElement, query: string): Range[] {
  const ranges: Range[] = [];
  const needle = query.toLowerCase().trim();
  if (!needle) return ranges;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent || parent.closest("script, style")) return NodeFilter.FILTER_REJECT;
      return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  let node = walker.nextNode();
  while (node) {
    const value = (node.nodeValue ?? "").toLowerCase();
    let from = 0;
    while (from <= value.length) {
      const at = value.indexOf(needle, from);
      if (at < 0) break;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
      if (ranges.length >= MAX_FIND_RANGES) return ranges;
      from = at + needle.length;
    }
    node = walker.nextNode();
  }
  return ranges;
}

export function MarkdownPreview({
  text,
  fileDir,
  scrollRequest,
  onActiveHeading,
  findToken = 0,
  lineWrapping = true,
  onOpenFile,
}: MarkdownPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeCallback = useRef(onActiveHeading);
  activeCallback.current = onActiveHeading;
  // 目录点击触发的滚动期间不回写高亮，否则点文末标题会被上半屏的标题顶掉
  const suppressUntil = useRef(0);

  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(0);
  const rangesRef = useRef<Range[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRaf = useRef<number | null>(null);

  const html = useMemo(() => {
    try {
      return renderMarkdown(text, {
        resolveImage: (src) => {
          const absolute = joinPath(fileDir, src);
          if (!absolute) return null;
          try {
            return isDesktop ? convertFileSrc(absolute) : null;
          } catch {
            return null;
          }
        },
      });
    } catch (error) {
      return `<pre class="markdown-error">渲染失败：${String(error)}</pre>`;
    }
  }, [fileDir, text]);

  useEffect(() => {
    if (!scrollRequest) return;
    const scroller = scrollRef.current;
    const element = hostRef.current?.querySelector<HTMLElement>(`#${CSS.escape(scrollRequest.id)}`);
    if (!scroller || !element) return;
    suppressUntil.current = performance.now() + 800;
    // 只滚自己的容器，避免把整页/外层布局一起带走
    const offset =
      element.getBoundingClientRect().top - hostRef.current!.getBoundingClientRect().top;
    scroller.scrollTo({ top: Math.max(0, offset), behavior: "smooth" });
  }, [scrollRequest, html]);

  // Ctrl+F：打开查找栏，并把阅读视图里选中的文字直接带进搜索框
  useEffect(() => {
    if (findToken <= 0) return;
    setFindOpen(true);

    const selected = (window.getSelection()?.toString() ?? '').trim();
    const usable = selected !== '' && !selected.includes("\n") && !selected.includes("\r") && selected.length <= 200;
    if (usable) setQuery((prev) => (prev === selected ? prev : selected));

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [findToken]);

  const clearHighlights = useCallback(() => {
    if (!supportsHighlights()) return;
    const registry = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
    registry.delete(FIND_HIGHLIGHT);
    registry.delete(FIND_CURRENT);
  }, []);

  const scrollToRange = useCallback((range: Range) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const rect = range.getBoundingClientRect();
    const top = scroller.getBoundingClientRect().top;
    const offset = rect.top - top;
    if (offset < 40 || offset > scroller.clientHeight - 80) {
      suppressUntil.current = performance.now() + 300;
      scroller.scrollBy({ top: offset - 80, behavior: "smooth" });
    }
  }, []);

  // 关键字 / 渲染结果变化时重新收集命中，并回到第一个
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !findOpen) {
      rangesRef.current = [];
      setTotal(0);
      setCurrent(0);
      clearHighlights();
      return;
    }
    const ranges = collectRanges(host, query);
    rangesRef.current = ranges;
    setTotal(ranges.length);
    setCurrent(0);

    if (supportsHighlights()) {
      const registry = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
      const HighlightCtor = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
      registry.delete(FIND_HIGHLIGHT);
      registry.delete(FIND_CURRENT);
      if (ranges.length > 0) {
        registry.set(FIND_HIGHLIGHT, new HighlightCtor(...ranges));
      }
    }
    if (ranges.length > 0) scrollToRange(ranges[0]);
  }, [clearHighlights, findOpen, html, query, scrollToRange]);

  // 当前命中单独一层高亮 + 滚动进视野
  useEffect(() => {
    if (!findOpen || !supportsHighlights()) return;
    const registry = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
    const range = rangesRef.current[current];
    if (!range) {
      registry.delete(FIND_CURRENT);
      return;
    }
    const HighlightCtor = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
    registry.set(FIND_CURRENT, new HighlightCtor(range));
    scrollToRange(range);
  }, [current, findOpen, scrollToRange, total]);

  useEffect(() => () => clearHighlights(), [clearHighlights]);

  useEffect(
    () => () => {
      if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    },
    [],
  );

  // 滚动时把最靠上、且已越过顶部的标题记为当前标题；每帧最多算一次
  const onScroll = () => {
    if (performance.now() < suppressUntil.current) return;
    if (scrollRaf.current !== null) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null;
      const host = hostRef.current;
      const scroller = scrollRef.current;
      if (!host || !scroller) return;
      const headings = host.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]");
      // 用视口坐标比较，避免依赖 offsetParent 是哪一层定位元素
      const limit = scroller.getBoundingClientRect().top + 48;
      let heading = "";
      for (const node of Array.from(headings)) {
        if (node.getBoundingClientRect().top <= limit) heading = node.id;
        else break;
      }
      if (heading) activeCallback.current?.(heading);
    });
  };

  const step = (direction: 1 | -1) => {
    if (total === 0) return;
    setCurrent((prev) => (prev + direction + total) % total);
  };

  const closeFind = () => {
    setFindOpen(false);
    setQuery("");
    clearHighlights();
    scrollRef.current?.focus();
  };

  return (
    <>
      {findOpen && (
        <div className="md-find-bar">
          <input
            ref={inputRef}
            className="md-find-input"
            placeholder="在阅读视图里查找"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeFind();
              }
            }}
          />
          <span className="md-find-count">
            {query.trim() ? (total === 0 ? "无结果" : `${current + 1}/${total}`) : ""}
          </span>
          <button type="button" className="md-find-btn" title="上一个 (Shift+Enter)" onClick={() => step(-1)}>
            ↑
          </button>
          <button type="button" className="md-find-btn" title="下一个 (Enter)" onClick={() => step(1)}>
            ↓
          </button>
          <button type="button" className="md-find-btn" title="关闭 (Esc)" onClick={closeFind}>
            ✕
          </button>
        </div>
      )}
      <div
        className={`markdown-scroll${lineWrapping ? "" : " no-wrap"}`}
        ref={scrollRef}
        tabIndex={-1}
        onScroll={onScroll}
        onClick={(event) => {
          const anchor = (event.target as HTMLElement).closest("a");
          if (!anchor) return;
          const href = anchor.getAttribute("href") ?? "";
          if (!href) return;
          if (href.startsWith("#")) {
            event.preventDefault();
            hostRef.current?.querySelector<HTMLElement>(`#${CSS.escape(href.slice(1))}`)?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
            return;
          }
          event.preventDefault();
          if (/^(https?:|mailto:)/i.test(href)) {
            void openExternalUrl(href).catch(() => {});
            return;
          }
          if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href)) return;
          const absolute = joinPath(fileDir, href);
          if (absolute && onOpenFile) onOpenFile(absolute);
        }}
      >
        <div className="markdown-body" ref={hostRef} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </>
  );
}
