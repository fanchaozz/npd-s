import { useCallback, useEffect, useRef, useState } from "react";

export interface FileReorderTarget {
  groupId: string;
  path: string;
  after: boolean;
}

interface DragState {
  path: string;
  sourceGroupId: string | null;
  x: number;
  y: number;
  targetGroupId: string | null;
  reorder: FileReorderTarget | null;
}

interface FileDragHandlers {
  onDrop: (path: string, groupId: string) => void;
  onReorder: (groupId: string, path: string, targetPath: string, after: boolean) => void;
}

const THRESHOLD = 5;

/**
 * Pointer-driven dragging for sidebar rows.
 *
 * HTML5 drag-and-drop is unusable once the OS drop target is enabled on Windows,
 * so rows are moved with plain pointer events instead.
 */
export function useFileDrag(handlers: FileDragHandlers) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const origin = useRef<{ path: string; groupId: string | null; x: number; y: number } | null>(null);
  const target = useRef<{ groupId: string | null; reorder: FileReorderTarget | null }>({
    groupId: null,
    reorder: null,
  });
  const moved = useRef(false);
  const suppressClick = useRef(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const reset = useCallback(() => {
    origin.current = null;
    target.current = { groupId: null, reorder: null };
    moved.current = false;
    setDrag(null);
  }, []);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const start = origin.current;
      if (!start) return;
      if (event.buttons === 0) {
        onUp();
        return;
      }
      if (!moved.current && Math.hypot(event.clientX - start.x, event.clientY - start.y) < THRESHOLD) {
        return;
      }
      if (!moved.current) document.body.classList.add("dragging-file");
      moved.current = true;

      const element = document.elementFromPoint(event.clientX, event.clientY);
      const row = element?.closest<HTMLElement>("[data-file-path]") ?? null;
      const groupElement = element?.closest<HTMLElement>("[data-group-id]") ?? null;
      let targetGroupId = groupElement?.dataset.groupId ?? null;
      let reorder: FileReorderTarget | null = null;
      const rowPath = row?.dataset.filePath ?? null;
      const rowGroupId = row?.dataset.fileGroup || null;

      if (
        start.groupId &&
        rowPath &&
        rowGroupId === start.groupId &&
        rowPath.toLowerCase() !== start.path.toLowerCase()
      ) {
        const rect = row!.getBoundingClientRect();
        reorder = {
          groupId: start.groupId,
          path: rowPath,
          after: event.clientY >= rect.top + rect.height / 2,
        };
        targetGroupId = null;
      } else if (start.groupId && targetGroupId === start.groupId) {
        // Same-group drag over the group header or blank space is a no-op.
        targetGroupId = null;
      }

      target.current = { groupId: targetGroupId, reorder };
      setDrag({
        path: start.path,
        sourceGroupId: start.groupId,
        x: event.clientX,
        y: event.clientY,
        targetGroupId,
        reorder,
      });
      event.preventDefault();
    };

    const onUp = () => {
      const start = origin.current;
      const drop = target.current;
      const dragged = moved.current;
      suppressClick.current = dragged;
      reset();
      document.body.classList.remove("dragging-file");
      if (!dragged || !start) return;
      if (drop.reorder) {
        const { groupId, path, after } = drop.reorder;
        handlersRef.current.onReorder(groupId, start.path, path, after);
      } else if (drop.groupId) {
        handlersRef.current.onDrop(start.path, drop.groupId);
      }
    };

    const onCancel = () => {
      reset();
      document.body.classList.remove("dragging-file");
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.classList.remove("dragging-file");
    };
  }, [reset]);

  const startDrag = useCallback((event: React.PointerEvent, path: string, groupId?: string) => {
    if (event.button !== 0) return;
    origin.current = { path, groupId: groupId ?? null, x: event.clientX, y: event.clientY };
    target.current = { groupId: null, reorder: null };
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
