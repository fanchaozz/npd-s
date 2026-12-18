export interface FileDoc {
  path: string;
  name: string;
  text: string;
  mtime_ms: number;
  size: number;
  encoding: string;
  eol: string;
}

export interface SaveResult {
  mtime_ms: number;
  size: number;
}

export interface Highlight {
  /** Flat triples: start, end, capture id. */
  spans: number[];
  captures: string[];
  language: string;
  skipped: string | null;
}

export interface RecentEntry {
  path: string;
  name: string;
  opened_at: number;
  pinned: boolean;
}

export interface Group {
  id: string;
  name: string;
  items: string[];
}

export interface AppData {
  recents: RecentEntry[];
  groups: Group[];
}

export interface Tab {
  /** Stable across renames and save-as so editor instances are never remounted. */
  id: string;
  kind: "file" | "untitled";
  /** Text editor, Excalidraw canvas or draw.io editor; follows the file extension. */
  docType: "text" | "board" | "drawio";
  /** Markdown 专用：源码 / 阅读视图，缺省为源码。 */
  view?: "source" | "preview";
  path: string | null;
  name: string;
  text: string;
  savedText: string;
  mtime_ms: number;
  encoding: string;
  eol: string;
  dirty: boolean;
  /** Manual language selection; null means "detect from the path". */
  language: string | null;
  highlight: Highlight | null;
  highlightNote: string | null;
  status: "loading" | "ready" | "error";
  error?: string;
  externalChange?: boolean;
}

export interface Draft {
  id: string;
  name: string;
  language: string | null;
  doc_type: string | null;
  updated_at: number;
  text: string;
}

export interface LanguageInfo {
  id: string;
  name: string;
  extensions: string[];
}

export interface SessionTab {
  path: string | null;
  name: string;
  kind: "file" | "untitled";
  doc_type?: "text" | "board" | "drawio" | null;
  line?: number;
  col?: number;
  /** 手动选定的高亮语言；缺省表示按扩展名自动识别。 */
  language?: string | null;
}

export interface SessionData {
  tabs: SessionTab[];
  active_index?: number;
}

export interface SearchHit {
  /** 1-based line number. */
  line: number;
  /** 1-based column, counted in UTF-16 units like the editor. */
  column: number;
  preview: string;
  /** Match offsets inside `preview`, in UTF-16 units (JS `String.slice` semantics). */
  start: number;
  len: number;
}

export interface SearchFileHits {
  path: string;
  name: string;
  hits: SearchHit[];
}

export interface SearchOutcome {
  files: SearchFileHits[];
  scanned: number;
  truncated: boolean;
  /** Scope actually searched; set by the caller for display. */
  root?: string;
}

/** 一个待打开的文件：普通文件路径，或 `npds://file/<path>:<line>` 深链。 */
export interface OpenTarget {
  path: string;
  line?: number;
  col?: number;
}
