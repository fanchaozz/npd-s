import { useEffect, useRef } from "react";
import { EditorView } from "@codemirror/view";
import { applyHighlight, createEditor, reconfigureEditor, type CursorInfo } from "../editor";
import type { Highlight, Tab } from "../types";

interface EditorHostProps {
  tab: Tab;
  active: boolean;
  highlight: Highlight | null;
  initialCursor?: { line: number; col: number };
  lineWrapping: boolean;
  tabSize: number;
  markdown?: boolean;
  onMount: (id: string, view: EditorView) => void;
  onDirty: (id: string) => void;
  onSettledText: (id: string, text: string) => void;
  onCursorChange?: (id: string, cursor: CursorInfo) => void;
}

export function EditorHost({
  tab,
  active,
  highlight,
  initialCursor,
  lineWrapping,
  tabSize,
  markdown = false,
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
    const view = createEditor(
      host,
      initialText.current,
      {
        onChange: () => hooks.current.onDirty(hooks.current.id),
        onSettledText: (text) => hooks.current.onSettledText(hooks.current.id, text),
        onCursorChange: (cursor) => hooks.current.onCursorChange?.(hooks.current.id, cursor),
      },
      { lineWrapping, tabSize, markdown },
    );
    viewRef.current = view;

    if (initialCursor && initialCursor.line > 1) {
      const lineNum = Math.min(initialCursor.line, view.state.doc.lines);
      const line = view.state.doc.line(lineNum);
      const pos = Math.min(line.from + Math.max(0, (initialCursor.col ?? 1) - 1), line.to);
      view.dispatch({
        selection: { anchor: pos },
        scrollIntoView: true,
      });
    }

    hooks.current.onMount(hooks.current.id, view);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (viewRef.current) applyHighlight(viewRef.current, highlight);
  }, [highlight]);

  useEffect(() => {
    if (viewRef.current) reconfigureEditor(viewRef.current, { lineWrapping, tabSize, markdown });
  }, [lineWrapping, tabSize, markdown]);

  return <div className="editor-host" ref={hostRef} hidden={!active} />;
}
