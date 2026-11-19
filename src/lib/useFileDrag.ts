import { useCallback, useEffect, useRef, useState } from "react";

interface DragState {
  path: string;
  x: number;
  y: number;
  targetGroupId: string | null;
}

const THRESHOLD = 5;

/**
 * Pointer-driven dragging for sidebar rows.
 *
 * HTML5 drag-and-drop is unusable once the OS drop target is enabled on Windows,
 * so rows are moved with plain pointer events instead.
 */
export function useFileDrag(onDrop: (path: string, groupId: string) => void) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const origin = useRef<{ path: string; x: number; y: number } | null>(null);
  const target = useRef<string | null>(null);
  const moved = useRef(false);
  const suppressClick = useRef(false);

  const reset = useCallback(() => {
    origin.current = null;
    target.current = null;
    setDrag(null);
  }, []);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const start = origin.current;
      if (!start) return;
      if (!moved.current && Math.hypot(event.clientX - start.x, event.clientY - start.y) < THRESHOLD) {
        return;
      }
      moved.current = true;

      const element = document.elementFromPoint(event.clientX, event.clientY);
      const group = element?.closest<HTMLElement>("[data-group-id]") ?? null;
      target.current = group?.dataset.groupId ?? null;
      setDrag({
        path: start.path,
        x: event.clientX,
        y: event.clientY,
        targetGroupId: target.current,
      });
      event.preventDefault();
    };

    const onUp = () => {
      const start = origin.current;
      const groupId = target.current;
      const dragged = moved.current;
      suppressClick.current = dragged;
      moved.current = false;
      reset();
      if (dragged && start && groupId) onDrop(start.path, groupId);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", reset);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", reset);
    };
  }, [onDrop, reset]);

  const startDrag = useCallback((event: React.PointerEvent, path: string) => {
    if (event.button !== 0) return;
    origin.current = { path, x: event.clientX, y: event.clientY };
    target.current = null;
    moved.current = false;
    suppressClick.current = false;
  }, []);

  /** True once for the click that follows a drag, so the row is not opened. */
  const consumedClick = useCallback(() => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  }, []);

  return { drag, startDrag, consumedClick };
}
