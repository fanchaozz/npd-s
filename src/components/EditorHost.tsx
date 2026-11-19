import { useEffect, useRef } from "react";
import { EditorView } from "@codemirror/view";
import { applyHighlight, createEditor } from "../editor";
import type { Highlight, Tab } from "../types";

interface EditorHostProps {
  tab: Tab;
  active: boolean;
  highlight: Highlight | null;
  onMount: (path: string, view: EditorView) => void;
  onDirty: (path: string) => void;
  onSettledText: (path: string, text: string) => void;
}

export function EditorHost({ tab, active, highlight, onMount, onDirty, onSettledText }: EditorHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialText = useRef(tab.text);
  const hooks = useRef({ onMount, onDirty, onSettledText, path: tab.path });
  hooks.current = { onMount, onDirty, onSettledText, path: tab.path };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = createEditor(host, initialText.current, {
      onChange: () => hooks.current.onDirty(hooks.current.path),
      onSettledText: (text) => hooks.current.onSettledText(hooks.current.path, text),
    });
    viewRef.current = view;
    hooks.current.onMount(hooks.current.path, view);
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
