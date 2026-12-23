import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileIcon, IconChevron, IconChevronLeft, IconChevronRight, IconClose, IconPlus } from "./Icons";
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

const DRAG_HYSTERESIS = 6;
const FALLBACK_GAP = 2;

interface DragState {
  id: string;
  startX: number;
  startY: number;
  lastClientX: number;
  barLeft: number;
  barRight: number;
  scrollAtStart: number;
  order: string[];
  fromIndex: number;
  dropIndex: number;
  active: boolean;
  dx: number;
  lefts: Record<string, number>;
  widths: Record<string, number>;
  centers: Record<string, number>;
  gap: number;
  contentStartLeft: number;
}

interface DragVisual {
  id: string;
  dx: number;
  /** 其他标签相对原位置的位移（已换算成最终顺序下的真实位置） */
  shifts: Record<string, number>;
}

interface SettleVisual {
  id: string;
  dx: number;
}

/** 按最终顺序累计宽度，算出每个标签在重排后的自然位置。 */
function computeGeometry(state: DragState, dropIndex: number) {
  const remaining = state.order.filter((id) => id !== state.id);
  const finalOrder = [...remaining];
  finalOrder.splice(dropIndex, 0, state.id);
  let x = state.contentStartLeft;
  const targetLeft: Record<string, number> = {};
  for (const id of finalOrder) {
    targetLeft[id] = x;
    x += state.widths[id] + state.gap;
  }
  const shifts: Record<string, number> = {};
  for (const id of remaining) {
    shifts[id] = targetLeft[id] - state.lefts[id];
  }
  return { shifts, targetLeft: targetLeft[state.id] };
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
  const dragRef = useRef<DragState | null>(null);
  const dragClick = useRef(false);
  const [visual, setVisual] = useState<DragVisual | null>(null);
  const [settle, setSettle] = useState<SettleVisual | null>(null);
  const [overflow, setOverflow] = useState(false);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ left: 0, top: 0 });

  const updateScrollState = useCallback(() => {
    const bar = barRef.current;
    if (!bar) return;
    setOverflow(bar.scrollWidth > bar.clientWidth + 1);
    setCanLeft(bar.scrollLeft > 1);
    setCanRight(bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1);
  }, []);

  const ensureVisible = useCallback((id: string) => {
    const bar = barRef.current;
    if (!bar) return;
    const element = bar.querySelector<HTMLElement>(`[data-tab-id="${id}"]`);
    if (!element) return;
    const margin = 6;
    const barRect = bar.getBoundingClientRect();
    const tabRect = element.getBoundingClientRect();
    if (tabRect.left < barRect.left + margin) {
      bar.scrollLeft -= barRect.left + margin - tabRect.left;
    } else if (tabRect.right > barRect.right - margin) {
      bar.scrollLeft += tabRect.right - (barRect.right - margin);
    }
  }, []);

  // 活动标签始终留在可视区域里（标签整体超出宽度时自动横向滚动）；
  // 只在切换/增减标签时定位，拖动排序不抢滚动位置
  useLayoutEffect(() => {
    if (!activeId) return;
    ensureVisible(activeId);
    updateScrollState();
  }, [activeId, tabs.length, ensureVisible, updateScrollState]);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const onScroll = () => updateScrollState();
    updateScrollState();
    bar.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(() => updateScrollState());
    observer.observe(bar);
    return () => {
      bar.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [updateScrollState]);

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

  // 落位补间：先保持松手瞬间的位置，再过渡到重排后的自然位置
  useEffect(() => {
    if (!settle) return;
    if (settle.dx !== 0) {
      const raf = requestAnimationFrame(() => {
        setSettle((current) => (current && current.id === settle.id ? { ...current, dx: 0 } : current));
      });
      return () => cancelAnimationFrame(raf);
    }
    const timer = window.setTimeout(() => {
      setSettle((current) => (current && current.id === settle.id ? null : current));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [settle]);

  // 全部标签下拉菜单：点外部或 Esc 关闭
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".tab-list-menu") || target?.closest(".tab-more-btn")) return;
      setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen]);

  // 标签拖动排序：指针事件而非 HTML5 DnD，WebView2 里后者起不了拖。
  // 拖动期间不改真实顺序，只按「落点索引」平移其他标签，松手才提交新顺序。
  useEffect(() => {
    let rafId = 0;

    const applyDrag = () => {
      const state = dragRef.current;
      const bar = barRef.current;
      if (!state || !state.active || !bar) return;
      state.dx = state.lastClientX - state.startX + (bar.scrollLeft - state.scrollAtStart);
      const pointerX = state.lastClientX - state.barLeft + bar.scrollLeft;
      const others = state.order.filter((id) => id !== state.id).map((id) => state.centers[id]);
      let candidate = 0;
      for (const center of others) {
        if (pointerX > center) candidate += 1;
      }
      const previous = state.dropIndex;
      // 滞回带：越过边界要超过半个阈值才换位，避免停在正中间来回闪
      if (candidate > previous && pointerX <= others[previous] + DRAG_HYSTERESIS) candidate = previous;
      else if (candidate < previous && pointerX >= others[previous - 1] - DRAG_HYSTERESIS) candidate = previous;
      state.dropIndex = candidate;
      const geometry = computeGeometry(state, candidate);
      setVisual({ id: state.id, dx: state.dx, shifts: geometry.shifts });
      updateScrollState();
    };

    const startAutoScroll = () => {
      if (rafId) return;
      const loop = () => {
        const state = dragRef.current;
        const bar = barRef.current;
        if (!state || !state.active || !bar) {
          rafId = 0;
          return;
        }
        const edge = 32;
        let delta = 0;
        if (state.lastClientX < state.barLeft + edge) {
          delta = -Math.max(2, Math.ceil(14 * Math.min(1, (state.barLeft + edge - state.lastClientX) / edge)));
        } else if (state.lastClientX > state.barRight - edge) {
          delta = Math.max(2, Math.ceil(14 * Math.min(1, (state.lastClientX - (state.barRight - edge)) / edge)));
        }
        if (delta !== 0 && bar.scrollWidth > bar.clientWidth) {
          const before = bar.scrollLeft;
          bar.scrollLeft = Math.max(0, Math.min(bar.scrollWidth - bar.clientWidth, before + delta));
          if (bar.scrollLeft !== before) applyDrag();
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    };

    const finish = () => {
      const state = dragRef.current;
      dragRef.current = null;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      document.body.classList.remove("dragging-tab");
      if (!state) return;
      if (!state.active) {
        setVisual(null);
        return;
      }
      const ids = state.order.filter((id) => id !== state.id);
      ids.splice(state.dropIndex, 0, state.id);
      const geometry = computeGeometry(state, state.dropIndex);
      const settleDx = state.lefts[state.id] + state.dx - geometry.targetLeft;
      setVisual(null);
      if (state.dropIndex !== state.fromIndex) onReorderRef.current?.(ids);
      setSettle({ id: state.id, dx: settleDx });
      dragClick.current = true;
      // 拖拽结束后浏览器可能补发一次 click，吞掉它；之后恢复普通点击
      window.setTimeout(() => {
        dragClick.current = false;
      }, 0);
    };

    const move = (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      if (event.buttons === 0) {
        finish();
        return;
      }
      state.lastClientX = event.clientX;
      if (!state.active) {
        if (Math.abs(event.clientX - state.startX) < 4 && Math.abs(event.clientY - state.startY) < 4) return;
        state.active = true;
        state.dropIndex = state.fromIndex;
        setSettle(null);
        document.body.classList.add("dragging-tab");
        startAutoScroll();
      }
      event.preventDefault();
      applyDrag();
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [updateScrollState]);

  const scrollTabs = (direction: -1 | 1) => {
    const bar = barRef.current;
    if (!bar) return;
    const amount = Math.max(140, Math.round(bar.clientWidth * 0.6));
    bar.scrollBy({ left: direction * amount, behavior: "smooth" });
  };

  const toggleListMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 260;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    setMenuPos({ left, top: rect.bottom + 4 });
    setMenuOpen(true);
  };

  return (
    <div className="tab-bar-container">
      {overflow && (
        <button
          type="button"
          className="tab-scroll-btn"
          disabled={!canLeft}
          title="向左滚动标签"
          aria-label="向左滚动标签"
          onClick={() => scrollTabs(-1)}
        >
          <IconChevronLeft size={12} />
        </button>
      )}
      <div className="tab-bar" role="tablist" ref={barRef}>
        {tabs.map((tab) => {
          const dragging = visual?.id === tab.id;
          const settling = settle?.id === tab.id;
          const style: React.CSSProperties = {};
          if (visual) {
            if (dragging) {
              style.transform = `translateX(${visual.dx}px)`;
              style.transition = "none";
            } else {
              style.transform = `translateX(${visual.shifts[tab.id] ?? 0}px)`;
              style.transition = "transform 160ms cubic-bezier(0.2, 0, 0, 1)";
            }
          } else if (settling && settle) {
            style.transform = `translateX(${settle.dx}px)`;
            style.transition = "transform 180ms cubic-bezier(0.2, 0, 0, 1)";
          }
          return (
            <div
              key={tab.id}
              role="tab"
              data-tab-id={tab.id}
              aria-selected={tab.id === activeId}
              className={`tab${tab.id === activeId ? " active" : ""}${tab.dirty ? " dirty" : ""}${
                dragging ? " dragging" : ""
              }`}
              style={Object.keys(style).length > 0 ? style : undefined}
              title={tab.path ?? tab.name}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                if ((event.target as HTMLElement).closest(".tab-close")) return;
                const bar = barRef.current;
                if (!bar) return;
                const order = tabsRef.current.map((item) => item.id);
                const barRect = bar.getBoundingClientRect();
                const lefts: Record<string, number> = {};
                const widths: Record<string, number> = {};
                const centers: Record<string, number> = {};
                for (const element of bar.querySelectorAll<HTMLElement>("[data-tab-id]")) {
                  const id = element.getAttribute("data-tab-id");
                  if (!id) continue;
                  const rect = element.getBoundingClientRect();
                  const left = rect.left - barRect.left + bar.scrollLeft;
                  lefts[id] = left;
                  widths[id] = rect.width;
                  centers[id] = left + rect.width / 2;
                }
                if (!(tab.id in lefts)) return;
                const gap =
                  order.length > 1 && order[1] in lefts
                    ? Math.max(0, lefts[order[1]] - (lefts[order[0]] + widths[order[0]]))
                    : FALLBACK_GAP;
                dragClick.current = false;
                setSettle(null);
                setMenuOpen(false);
                dragRef.current = {
                  id: tab.id,
                  startX: event.clientX,
                  startY: event.clientY,
                  lastClientX: event.clientX,
                  barLeft: barRect.left,
                  barRight: barRect.right,
                  scrollAtStart: bar.scrollLeft,
                  order,
                  fromIndex: order.indexOf(tab.id),
                  dropIndex: order.indexOf(tab.id),
                  active: false,
                  dx: 0,
                  lefts,
                  widths,
                  centers,
                  gap,
                  contentStartLeft: lefts[order[0]] ?? 0,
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
          );
        })}
      </div>
      {overflow && (
        <button
          type="button"
          className="tab-scroll-btn"
          disabled={!canRight}
          title="向右滚动标签"
          aria-label="向右滚动标签"
          onClick={() => scrollTabs(1)}
        >
          <IconChevronRight size={12} />
        </button>
      )}
      {overflow && (
        <button
          type="button"
          className={`tab-scroll-btn tab-more-btn${menuOpen ? " active" : ""}`}
          title="所有打开的标签"
          aria-label="所有打开的标签"
          aria-expanded={menuOpen}
          onClick={toggleListMenu}
        >
          <IconChevron size={12} expanded />
        </button>
      )}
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
      {menuOpen &&
        overflow &&
        createPortal(
          <div className="tab-list-menu" role="menu" style={{ left: menuPos.left, top: menuPos.top }}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="menuitem"
                className={`tab-list-item${tab.id === activeId ? " active" : ""}`}
                title={tab.path ?? tab.name}
                onClick={() => {
                  onActivate(tab.id);
                  setMenuOpen(false);
                  ensureVisible(tab.id);
                  requestAnimationFrame(() => ensureVisible(tab.id));
                }}
              >
                <span className="tab-list-icon">
                  <FileIcon path={tab.path ?? tab.name} size={14} />
                </span>
                <span className="tab-list-name">{tab.name}</span>
                {tab.dirty && <span className="dirty-dot" />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
