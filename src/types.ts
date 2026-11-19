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
  path: string;
  name: string;
  text: string;
  savedText: string;
  mtime_ms: number;
  encoding: string;
  eol: string;
  dirty: boolean;
  highlight: Highlight | null;
  highlightNote: string | null;
  status: "loading" | "ready" | "error";
  error?: string;
  externalChange?: boolean;
}
