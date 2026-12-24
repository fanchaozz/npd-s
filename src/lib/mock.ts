/**
 * Browser-only stand-in for the Rust backend, used by `pnpm dev` without Tauri.
 * It is a thin fixture: the real file IO and tree-sitter highlighting live in Rust.
 */
import type { AppData, Draft, FileDoc, Highlight, LanguageInfo, SaveResult } from "../types";

const STORAGE_KEY = "npds.mock.state";

interface MockFile {
  text: string;
  mtime: number;
  encoding: string;
  eol: string;
}

const SAMPLES: Record<string, MockFile> = {
  "C:/samples/order.jsp": {
    mtime: 1,
    encoding: "utf-8",
    eol: "lf",
    text: `<%@ page language="java" contentType="text/html; charset=UTF-8"%>
<%
  String user = (String) request.getAttribute("user");
  boolean admin = user != null && user.equals("root");
%>
<!DOCTYPE html>
<html>
<head><title>订单列表</title></head>
<body>
  <h2>欢迎，\${user.name}</h2>
  <% if (admin) { %>
    <div class="row">全部订单</div>
  <% } else { %>
    <span>只读视图</span>
  <% } %>
</body>
</html>
`,
  },
  "C:/samples/OrderService.java": {
    mtime: 2,
    encoding: "utf-8",
    eol: "lf",
    text: `package com.example.order;

import java.util.List;

/** 订单服务 */
public class OrderService {
    private static final int PAGE_SIZE = 20;

    public List<Order> query(String userId, int page) {
        if (userId == null) {
            throw new IllegalArgumentException("userId");
        }
        return repository.find(userId, page * PAGE_SIZE);
    }
}
`,
  },
  "C:/samples/app.properties": {
    mtime: 3,
    encoding: "gb18030",
    eol: "crlf",
    text: "app.name=npd-s\napp.version=0.1.0\n# 中文注释\nserver.port=8080\n",
  },
  "C:/samples/config.json": {
    mtime: 4,
    encoding: "utf-8",
    eol: "lf",
    text: `{
  "name": "npd-s",
  "features": ["recents", "groups", "tabs"],
  "highlight": { "engine": "tree-sitter", "maxBytes": 262144 }
}
`,
  },
  "C:/samples/README.md": {
    mtime: 5,
    encoding: "utf-8",
    eol: "lf",
    text: `# npd-s

零配置文档工作台：**打开即看**，支持分组与近期文件。

- 标签页工作区
- 侧边栏可隐藏
- 本地 JSON 持久化

\`\`\`bash
pnpm dev
\`\`\`
`,
  },
};

const files: Map<string, MockFile> = new Map(Object.entries(SAMPLES));

function nowMs(): number {
  return Date.now();
}

function loadState(): AppData {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as AppData;
    } catch {
      /* fall through to defaults */
    }
  }
  const initial: AppData = {
    recents: [
      { path: "C:/samples/order.jsp", name: "order.jsp", opened_at: nowMs() - 1000, pinned: false },
      { path: "C:/samples/OrderService.java", name: "OrderService.java", opened_at: nowMs() - 2000, pinned: false },
    ],
    groups: [{ id: "g1", name: "订单模块", items: ["C:/samples/order.jsp"] }],
  };
  saveState(initial);
  return initial;
}

function saveState(data: AppData): AppData {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  return data;
}

export async function mockState(): Promise<AppData> {
  return loadState();
}

export async function mockRead(path: string): Promise<FileDoc> {
  const file = files.get(path);
  if (!file) {
    throw new Error("文件不存在");
  }
  return {
    path,
    name: path.split("/").pop() ?? path,
    text: file.text,
    mtime_ms: file.mtime,
    size: file.text.length,
    encoding: file.encoding,
    eol: file.eol,
  };
}

export async function mockSave(path: string, text: string, mtime: number, force: boolean): Promise<SaveResult> {
  const existing = files.get(path);
  if (!existing) {
    // Save-as to a new path.
    const created = { text, mtime: 1, encoding: "utf-8", eol: "lf" };
    files.set(path, created);
    return { mtime_ms: created.mtime, size: text.length };
  }
  if (!force && mtime !== existing.mtime) {
    throw new Error("conflict");
  }
  existing.text = text;
  existing.mtime += 1;
  return { mtime_ms: existing.mtime, size: text.length };
}

export async function mockMtimes(paths: string[]): Promise<(number | null)[]> {
  return paths.map((p) => files.get(p)?.mtime ?? null);
}

export async function mockInitialFiles(): Promise<import("../types").OpenTarget[]> {
  return [];
}

export async function mockPickFile(): Promise<string | null> {
  const paths = [...files.keys()];
  const unopened = paths.filter((p) => !loadState().recents.some((r) => r.path === p));
  return (unopened[0] ?? paths[0]) ?? null;
}

export async function mockRecordOpen(path: string): Promise<AppData> {
  const data = loadState();
  const name = path.split("/").pop() ?? path;
  data.recents = [
    { path, name, opened_at: nowMs(), pinned: false },
    ...data.recents.filter((r) => r.path !== path),
  ].slice(0, 60);
  return saveState(data);
}

export async function mockClearRecents(): Promise<AppData> {
  const data = loadState();
  data.recents = [];
  return saveState(data);
}

export async function mockForgetRecent(path: string): Promise<AppData> {
  const data = loadState();
  data.recents = data.recents.filter((r) => r.path !== path);
  return saveState(data);
}

export async function mockSetPinned(path: string, pinned: boolean): Promise<AppData> {
  const data = loadState();
  for (const recent of data.recents) {
    if (recent.path === path) recent.pinned = pinned;
  }
  data.recents.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.opened_at - a.opened_at);
  return saveState(data);
}

export async function mockCreateGroup(name: string, path?: string): Promise<AppData> {
  const data = loadState();
  data.groups.push({ id: `g${nowMs()}`, name, items: path ? [path] : [] });
  return saveState(data);
}

export async function mockRenameGroup(id: string, name: string): Promise<AppData> {
  const data = loadState();
  data.groups = data.groups.map((g) => (g.id === id ? { ...g, name } : g));
  return saveState(data);
}

export async function mockReorderGroups(ids: string[]): Promise<AppData> {
  const data = loadState();
  const remaining = [...data.groups];
  const ordered: typeof data.groups = [];
  for (const id of ids) {
    const index = remaining.findIndex((g) => g.id === id);
    if (index >= 0) ordered.push(remaining.splice(index, 1)[0]);
  }
  data.groups = [...ordered, ...remaining];
  return saveState(data);
}

export async function mockDeleteGroup(id: string): Promise<AppData> {
  const data = loadState();
  data.groups = data.groups.filter((g) => g.id !== id);
  return saveState(data);
}

export async function mockAddToGroup(id: string, path: string): Promise<AppData> {
  const data = loadState();
  data.groups = data.groups.map((g) =>
    g.id === id && !g.items.includes(path) ? { ...g, items: [...g.items, path] } : g,
  );
  return saveState(data);
}

export async function mockReorderGroupItems(id: string, items: string[]): Promise<AppData> {
  const data = loadState();
  data.groups = data.groups.map((group) => {
    if (group.id !== id) return group;
    const remaining = [...group.items];
    const ordered: string[] = [];
    for (const item of items) {
      const lower = item.toLowerCase();
      const index = remaining.findIndex((candidate) => candidate.toLowerCase() === lower);
      if (index >= 0) ordered.push(remaining.splice(index, 1)[0]);
    }
    ordered.push(...remaining);
    return { ...group, items: ordered };
  });
  return saveState(data);
}

export async function mockRemoveFromGroup(id: string, path: string): Promise<AppData> {
  const data = loadState();
  data.groups = data.groups.map((g) => (g.id === id ? { ...g, items: g.items.filter((p) => p !== path) } : g));
  return saveState(data);
}

export async function mockLanguages(): Promise<LanguageInfo[]> {
  return [
    { id: "plaintext", name: "纯文本", extensions: [] },
    { id: "jsp", name: "JSP", extensions: ["jsp"] },
    { id: "markdown", name: "Markdown", extensions: ["md"] },
    { id: "json", name: "JSON", extensions: ["json"] },
    { id: "html", name: "HTML", extensions: ["html"] },
    { id: "java", name: "Java", extensions: ["java"] },
    { id: "xml", name: "XML", extensions: ["xml"] },
    { id: "properties", name: "Properties", extensions: ["properties", "conf"] },
    { id: "python", name: "Python", extensions: ["py"] },
    { id: "yaml", name: "YAML", extensions: ["yaml"] },
  ];
}

export async function mockFormatText(
  path: string,
  text: string,
  language: string | null,
): Promise<string> {
  const kind = language ?? path.split(".").pop() ?? "";
  if (kind === "json" || path.endsWith(".json")) {
    return `${JSON.stringify(JSON.parse(text), null, 2)}
`;
  }
  throw new Error("该文件类型暂不支持格式化（浏览器调试模式仅支持 JSON）");
}

const DRAFTS_KEY = "npds.mock.drafts";

export async function mockDraftList(): Promise<Draft[]> {
  const raw = localStorage.getItem(DRAFTS_KEY);
  return raw ? (JSON.parse(raw) as Draft[]) : [];
}

export async function mockDraftSave(
  id: string,
  name: string,
  text: string,
  language: string | null,
  docType: string,
): Promise<void> {
  const drafts = await mockDraftList();
  const next = drafts.filter((d) => d.id !== id);
  next.push({ id, name, language, doc_type: docType, updated_at: Date.now(), text });
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(next));
}

export async function mockDraftDelete(id: string): Promise<void> {
  const drafts = await mockDraftList();
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts.filter((d) => d.id !== id)));
}

/** Rough approximation so the decoration pipeline can be exercised in a browser. */
export async function mockHighlight(
  path: string,
  text: string,
  language: string | null = null,
): Promise<Highlight> {
  if (language === "plaintext") {
    return { spans: [], captures: [], language: "plaintext", skipped: null };
  }
  const ext = language && language !== "auto" ? language : (path.split(".").pop() ?? "");
  const captures: string[] = [];
  const spans: number[] = [];

  const id = (name: string) => {
    const found = captures.indexOf(name);
    if (found >= 0) return found;
    captures.push(name);
    return captures.length - 1;
  };
  const push = (start: number, end: number, name: string) => {
    if (end > start) spans.push(start, end, id(name));
  };

  const rules: [RegExp, string][] =
    ext === "json"
      ? [
          [/"(?:[^"\\]|\\.)*"(?=\s*:)/g, "string.special.key"],
          [/"(?:[^"\\]|\\.)*"/g, "string"],
          [/-?\b\d+(?:\.\d+)?\b/g, "number"],
          [/\b(?:true|false|null)\b/g, "constant.builtin"],
        ]
      : ext === "properties"
        ? [
            [/^[#!].*$/gm, "comment"],
            [/^[\w.-]+(?==)/gm, "property"],
            [/=.*$/gm, "string"],
          ]
        : [
            [/\/\/.*$|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*[#!].*$/gm, "comment"],
            [/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "string"],
            [
              /\b(?:public|private|protected|class|interface|void|return|if|else|for|while|new|import|package|static|final|extends|implements|throw|try|catch)\b/g,
              "keyword",
            ],
            [/\b\d+\b/g, "number"],
            [/<\/?[\w:-]+/g, "tag"],
          ];

  for (const [re, name] of rules) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      if (name === "string") {
        const isKey = /\s*:/.test(text.slice(start + m[0].length, start + m[0].length + 4));
        if (isKey && ext === "json") continue;
      }
      push(start, start + m[0].length, name);
    }
  }

  const triples: number[] = [];
  const order = [...spans.keys()].filter((i) => i % 3 === 0);
  order.sort((a, b) => spans[a] - spans[b] || spans[a + 1] - spans[b + 1]);
  for (const i of order) triples.push(spans[i], spans[i + 1], spans[i + 2]);

  return { spans: triples, captures, language: ext, skipped: null };
}

export async function mockSearchFiles(
  root: string,
  query: string,
  caseSensitive: boolean,
): Promise<import("../types").SearchOutcome> {
  const needle = query.trim();
  if (!needle) return { files: [], scanned: 0, truncated: false, root };
  const hay = caseSensitive ? needle : needle.toLowerCase();
  const results: import("../types").SearchFileHits[] = [];

  for (const [path, entry] of files.entries()) {
    const hits: import("../types").SearchHit[] = [];
    entry.text.split("\n").forEach((line: string, index: number) => {
      const matched = caseSensitive ? line : line.toLowerCase();
      let from = 0;
      while (from <= matched.length) {
        const at = matched.indexOf(hay, from);
        if (at < 0) break;
        hits.push({
          line: index + 1,
          column: at + 1,
          preview: line.trim(),
          start: Math.max(0, at - (line.length - line.trimStart().length)),
          len: needle.length,
        });
        from = at + hay.length;
      }
    });
    if (hits.length > 0) {
      results.push({ path, name: path.split(/[\/]/).pop() ?? path, hits });
    }
  }
  return { files: results, scanned: results.length, truncated: false, root };
}
