import { useEffect, useRef, useState } from "react";
import { FileIcon, IconClose, IconPlus } from "./Icons";
import type { Tab } from "../types";

interface TabBarProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew?: (event: React.MouseEvent<HTMLElement>) => void;
  onContextMenu?: (event: React.MouseEvent, tab: Tab) => void;
  onReorder?: (ids: string[]) => void;
}

export function TabBar({
  tabs,
  activeId,
  onActivate,
  onClose,
  onNew,
  onContextMenu,
  onReorder,
}: TabBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const dragRef = useRef<{ id: string; x: number; y: number; active: boolean; order: string[] } | null>(null);
  const dragClick = useRef(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  // 活动标签始终留在可视区域里（标签整体超出宽度时自动横向滚动）
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || !activeId) return;
    const element = bar.querySelector<HTMLElement>(`[data-tab-id="${activeId}"]`);
    if (!element) return;
    const margin = 6;
    const barRect = bar.getBoundingClientRect();
    const tabRect = element.getBoundingClientRect();
    if (tabRect.left < barRect.left + margin) {
      bar.scrollLeft -= barRect.left + margin - tabRect.left;
    } else if (tabRect.right > barRect.right - margin) {
      bar.scrollLeft += tabRect.right - (barRect.right - margin);
    }
  }, [activeId, tabs.length]);

  // 鼠标滚轮直接横滚标签栏（隐藏滚动条时也能翻到后面的标签）
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || bar.scrollWidth <= bar.clientWidth) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      event.preventDefault();
      bar.scrollLeft += delta;
    };
    bar.addEventListener("wheel", onWheel, { passive: false });
    return () => bar.removeEventListener("wheel", onWheel);
  }, []);

  // 标签拖动排序：指针事件而非 HTML5 DnD，WebView2 里后者起不了拖
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      if (event.buttons === 0) {
        up();
        return;
      }
      if (!state.active) {
        if (Math.abs(event.clientX - state.x) < 4 && Math.abs(event.clientY - state.y) < 4) return;
        state.active = true;
        setDraggingId(state.id);
        document.body.classList.add("dragging-tab");
      }
      event.preventDefault();
      if (!onReorderRef.current) return;
      const element = document.elementFromPoint(event.clientX, event.clientY);
      const overId = element?.closest("[data-tab-id]")?.getAttribute("data-tab-id") ?? null;
      if (!overId || overId === state.id) return;
      const from = state.order.indexOf(state.id);
      const to = state.order.indexOf(overId);
      if (from < 0 || to < 0) return;
      state.order.splice(to, 0, state.order.splice(from, 1)[0]);
      onReorderRef.current([...state.order]);
    };

    const up = () => {
      const state = dragRef.current;
      dragRef.current = null;
      setDraggingId(null);
      document.body.classList.remove("dragging-tab");
      if (!state?.active) return;
      dragClick.current = true;
      // 拖拽结束后浏览器可能补发一次 click，吞掉它；之后恢复普通点击
      window.setTimeout(() => {
        dragClick.current = false;
      }, 0);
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

  return (
    <div className="tab-bar-container">
      <div className="tab-bar" role="tablist" ref={barRef}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            role="tab"
            data-tab-id={tab.id}
            aria-selected={tab.id === activeId}
            className={`tab${tab.id === activeId ? " active" : ""}${tab.dirty ? " dirty" : ""}${
              tab.id === draggingId ? " dragging" : ""
            }`}
            title={tab.path ?? tab.name}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              if ((event.target as HTMLElement).closest(".tab-close")) return;
              dragClick.current = false;
              dragRef.current = {
                id: tab.id,
                x: event.clientX,
                y: event.clientY,
                active: false,
                order: tabsRef.current.map((item) => item.id),
              };
            }}
            onClick={() => {
              if (dragClick.current) {
                dragClick.current = false;
                return;
              }
              onActivate(tab.id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              onContextMenu?.(event, tab);
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                onClose(tab.id);
              }
            }}
          >
            <span className="tab-icon">
              <FileIcon path={tab.path ?? tab.name} size={14} />
            </span>
            <span className="tab-name">{tab.name}</span>
            {tab.dirty ? (
              <span className="dirty-dot" aria-label="未保存" title="未保存" />
            ) : (
              <button
                type="button"
                className="tab-close"
                aria-label="关闭"
                title="关闭 (Ctrl+W)"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <IconClose size={12} />
              </button>
            )}
            {tab.dirty && (
              <button
                type="button"
                className="tab-close tab-close-dirty"
                aria-label="关闭"
                title="关闭 (Ctrl+W)"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <IconClose size={12} />
              </button>
            )}
          </div>
        ))}
      </div>
      {onNew && (
        <button
          type="button"
          className="tab-new-btn"
          title="新建 (Ctrl+N / Ctrl+Shift+N)"
          aria-label="新建"
          onClick={onNew}
        >
          <IconPlus size={14} />
        </button>
      )}
    </div>
  );
}
