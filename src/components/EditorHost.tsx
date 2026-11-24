import { useEffect, useRef } from "react";
import { EditorView } from "@codemirror/view";
import { applyHighlight, createEditor, type CursorInfo } from "../editor";
import type { Highlight, Tab } from "../types";

interface EditorHostProps {
  tab: Tab;
  active: boolean;
  highlight: Highlight | null;
  onMount: (id: string, view: EditorView) => void;
  onDirty: (id: string) => void;
  onSettledText: (id: string, text: string) => void;
  onCursorChange?: (id: string, cursor: CursorInfo) => void;
}

export function EditorHost({
  tab,
  active,
  highlight,
  onMount,
  onDirty,
  onSettledText,
  onCursorChange,
}: EditorHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialText = useRef(tab.text);
  const hooks = useRef({ onMount, onDirty, onSettledText, onCursorChange, id: tab.id });
  hooks.current = { onMount, onDirty, onSettledText, onCursorChange, id: tab.id };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = createEditor(host, initialText.current, {
      onChange: () => hooks.current.onDirty(hooks.current.id),
      onSettledText: (text) => hooks.current.onSettledText(hooks.current.id, text),
      onCursorChange: (cursor) => hooks.current.onCursorChange?.(hooks.current.id, cursor),
    });
    viewRef.current = view;
    hooks.current.onMount(hooks.current.id, view);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (viewRef.current) applyHighlight(viewRef.current, highlight);
  }, [highlight]);

  return <div className="editor-host" ref={hostRef} hidden={!active} />;
}
