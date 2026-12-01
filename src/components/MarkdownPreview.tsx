import { useEffect, useMemo, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isDesktop } from "../lib/ipc";
import { renderMarkdown } from "../lib/markdown";

interface MarkdownPreviewProps {
  text: string;
  /** 当前文件所在目录，用于解析相对路径的图片与链接。 */
  fileDir: string | null;
  /** 目录点击请求滚动；token 变化才触发一次，避免回滚。 */
  scrollRequest?: { id: string; token: number } | null;
  /** 滚动时把视口顶部所在的标题回传给目录高亮。 */
  onActiveHeading?: (id: string) => void;
  onOpenFile?: (path: string) => void;
}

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

export function MarkdownPreview({
  text,
  fileDir,
  scrollRequest,
  onActiveHeading,
  onOpenFile,
}: MarkdownPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeCallback = useRef(onActiveHeading);
  activeCallback.current = onActiveHeading;
  // 目录点击触发的滚动期间不回写高亮，否则点文末标题会被上半屏的标题顶掉
  const suppressUntil = useRef(0);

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

  // 滚动时把最靠上、且已越过顶部的标题记为当前标题
  const onScroll = () => {
    if (performance.now() < suppressUntil.current) return;
    const host = hostRef.current;
    const scroller = scrollRef.current;
    if (!host || !scroller) return;
    const headings = host.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]");
    // 用视口坐标比较，避免依赖 offsetParent 是哪一层定位元素
    const limit = scroller.getBoundingClientRect().top + 48;
    let current = "";
    for (const heading of Array.from(headings)) {
      if (heading.getBoundingClientRect().top <= limit) current = heading.id;
      else break;
    }
    if (current) activeCallback.current?.(current);
  };

  return (
    <div
      className="markdown-scroll"
      ref={scrollRef}
      onScroll={onScroll}
      onClick={(event) => {
        const anchor = (event.target as HTMLElement).closest("a");
        if (!anchor) return;
        const href = anchor.getAttribute("href") ?? "";
        if (!href || href.startsWith("http") || href.startsWith("mailto:")) return;
        if (href.startsWith("#")) {
          event.preventDefault();
          hostRef.current?.querySelector<HTMLElement>(`#${CSS.escape(href.slice(1))}`)?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
          return;
        }
        const absolute = joinPath(fileDir, href);
        if (!absolute || !onOpenFile) return;
        event.preventDefault();
        onOpenFile(absolute);
      }}
    >
      <div className="markdown-body" ref={hostRef} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
