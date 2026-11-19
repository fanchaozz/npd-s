import { useEffect, useRef, useState } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawInitialDataState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { Tab } from "../types";

type BoardModule = typeof import("./board/excalidraw-module");

interface BoardHostProps {
  tab: Tab;
  /** Bumped when the file was reloaded from disk. */
  reloadToken: number;
  onReady: (id: string, getText: () => string) => void;
  onDirty: (id: string) => void;
  onSettledText: (id: string, text: string) => void;
}



const EMPTY_SCENE =
  '{"type":"excalidraw","version":2,"source":"npd-s","elements":[],"appState":{},"files":{}}';

function parseScene(text: string): ExcalidrawInitialDataState {
  const raw = text.trim() || EMPTY_SCENE;
  try {
    const parsed = JSON.parse(raw) as Partial<ExcalidrawInitialDataState>;
    return {
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      appState: parsed.appState ?? {},
      files: parsed.files ?? {},
    };
  } catch {
    return { elements: [], appState: {}, files: {} };
  }
}

export function BoardHost({ tab, reloadToken, onReady, onDirty, onSettledText }: BoardHostProps) {
  const [board, setBoard] = useState<BoardModule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const versionRef = useRef(-1);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const initial = useRef(parseScene(tab.text));
  const sceneRef = useRef<{
    elements: readonly ExcalidrawElement[];
    appState: AppState;
    files: BinaryFiles;
  }>({
    elements: initial.current.elements ?? [],
    appState: (initial.current.appState ?? {}) as AppState,
    files: (initial.current.files ?? {}) as BinaryFiles,
  });
  const hooks = useRef({ onDirty, onSettledText, onReady, id: tab.id });
  hooks.current = { onDirty, onSettledText, onReady, id: tab.id };

  useEffect(() => {
    (window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw/";
    import("./board/excalidraw-module")
      .then(setBoard)
      .catch((reason) => setError(String(reason)));
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setDark(event.matches);
    media.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
      window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!board) return;
    hooks.current.onReady(hooks.current.id, () =>
      board.serializeAsJSON(
        sceneRef.current.elements,
        sceneRef.current.appState,
        sceneRef.current.files,
        "local",
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board]);

  // Seed the version so the initial onChange (fired on mount) is not treated as
  // an edit; otherwise merely opening a board marks it dirty.
  useEffect(() => {
    if (!board) return;
    versionRef.current = board.getSceneVersion(
      (initial.current.elements ?? []) as Parameters<typeof board.getSceneVersion>[0],
    );
  }, [board]);

  useEffect(() => {
    if (reloadToken === 0 || !apiRef.current) return;
    const scene = parseScene(tab.text);
    versionRef.current = -1;
    apiRef.current.updateScene({
      elements: scene.elements,
      appState: (scene.appState ?? {}) as AppState,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadToken]);

  if (error) {
    return (
      <div className="error-panel">
        <h2>画板组件加载失败</h2>
        <p>{error}</p>
      </div>
    );
  }

  if (!board) {
    return <div className="loading">正在加载画板…</div>;
  }

  const { Excalidraw, getSceneVersion, serializeAsJSON } = board;

  return (
    <div className="board-host">
      <Excalidraw
        initialData={initial.current}
        UIOptions={{
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            toggleTheme: false,
            export: false,
          },
        }}
        excalidrawAPI={(api) => {
          apiRef.current = api;
        }}
        theme={dark ? "dark" : "light"}
        onChange={(elements, appState, files) => {
          sceneRef.current = { elements, appState, files };
          const version = getSceneVersion(elements);
          if (version === versionRef.current) return;
          versionRef.current = version;
          hooks.current.onDirty(hooks.current.id);
          window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => {
            hooks.current.onSettledText(
              hooks.current.id,
              serializeAsJSON(elements, appState, files, "local"),
            );
          }, 600);
        }}
      />
    </div>
  );
}
