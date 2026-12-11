import MarkdownIt from "markdown-it";

type Token = ReturnType<InstanceType<typeof MarkdownIt>["parse"]>[number];

export interface OutlineEntry {
  id: string;
  level: number;
  text: string;
  /** 1-based 源码行号 */
  line: number;
}

const md = new MarkdownIt({
  // 本地 Markdown 里夹带的原始 HTML 不解析，避免阅读视图执行脚本
  html: false,
  linkify: true,
  breaks: false,
});

function headingId(index: number): string {
  return `md-h-${index}`;
}

/** 标题目录与渲染共用同一次解析，保证 id 与顺序严格对应。 */
function withHeadingIds(text: string): { tokens: Token[]; outline: OutlineEntry[] } {
  const tokens = md.parse(text, {});
  const outline: OutlineEntry[] = [];
  let index = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.type !== "heading_open") continue;
    const inline = tokens[i + 1];
    const id = headingId(index);
    token.attrSet("id", id);
    outline.push({
      id,
      level: Number(token.tag.slice(1)) || 1,
      text: (inline?.content ?? "").replace(/\s+/g, " ").trim(),
      line: (token.map?.[0] ?? 0) + 1,
    });
    index += 1;
  }
  return { tokens, outline };
}

export function parseOutline(text: string): OutlineEntry[] {
  const frontMatter = parseFrontMatter(text);
  return withHeadingIds(frontMatter ? maskFrontMatter(text, frontMatter) : text).outline;
}

export interface FrontMatterEntry {
  key: string;
  value: string;
}

export interface FrontMatter {
  entries: FrontMatterEntry[];
  /** 包括首尾 `---` 的总行数 */
  lines: number;
}

const FM_OPEN = /^---\s*$/;
const FM_CLOSE = /^(---|\.\.\.)\s*$/;
const FM_ENTRY = /^([A-Za-z0-9_.\-]+)\s*:\s*(.*)$/;

/**
 * 识别文档开头的 YAML front matter（`---` 包裹的 `key: value`）。
 * 只认纯 key: value 与嵌套缩进行，遇到别的内容就当作普通正文，避免把 `---` 分隔线误判。
 */
export function parseFrontMatter(text: string): FrontMatter | null {
  const lines = text.split(/\r?\n/);
  if (lines.length < 3 || !FM_OPEN.test(lines[0])) return null;

  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (FM_CLOSE.test(lines[i])) {
      close = i;
      break;
    }
  }
  if (close < 2) return null;

  const entries: FrontMatterEntry[] = [];
  for (const line of lines.slice(1, close)) {
    if (line.trim() === "") continue;
    const match = FM_ENTRY.exec(line);
    if (match) {
      entries.push({ key: match[1], value: match[2].trim() });
      continue;
    }
    // 缩进行当作上一个键的嵌套内容，其余形态说明这不是 front matter
    if (/^\s+/.test(line)) continue;
    return null;
  }
  if (entries.length === 0) return null;
  return { entries, lines: close + 1 };
}

/** 用等量空行遮住 front matter，保证后续标题的行号不变。 */
function maskFrontMatter(text: string, fm: FrontMatter): string {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < fm.lines && i < lines.length; i += 1) lines[i] = "";
  return lines.join("\n");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 属性卡：把 front matter 渲染成文档顶部的元信息块，而不是一堆乱码段落。 */
function renderFrontMatter(fm: FrontMatter): string {
  const rows = fm.entries
    .map(
      (entry) =>
        `<div class="md-fm-row"><span class="md-fm-key">${escapeHtml(entry.key)}</span>` +
        `<span class="md-fm-value">${escapeHtml(entry.value)}</span></div>`,
    )
    .join("");
  return `<div class="md-frontmatter"><div class="md-fm-title">属性</div>${rows}</div>`;
}

export interface RenderOptions {
  /** 把相对图片路径改写成可加载的 URL；返回 null 表示不处理。 */
  resolveImage?: (src: string) => string | null;
}

export function renderMarkdown(text: string, options: RenderOptions = {}): string {
  const frontMatter = parseFrontMatter(text);
  const { tokens } = withHeadingIds(frontMatter ? maskFrontMatter(text, frontMatter) : text);

  if (options.resolveImage) {
    const { resolveImage } = options;
    for (const token of tokens) {
      const children = token.children ?? [];
      for (const child of children) {
        if (child.type !== "image") continue;
        const src = String(child.attrGet("src") ?? "");
        if (!src || /^(https?:|data:|asset:)/i.test(src)) continue;
        const resolved = resolveImage(src);
        if (resolved) child.attrSet("src", resolved);
      }
    }
  }

  const body = md.renderer.render(tokens, md.options, {});
  return frontMatter ? renderFrontMatter(frontMatter) + body : body;
}
