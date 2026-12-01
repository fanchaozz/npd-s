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
  return withHeadingIds(text).outline;
}

export interface RenderOptions {
  /** 把相对图片路径改写成可加载的 URL；返回 null 表示不处理。 */
  resolveImage?: (src: string) => string | null;
}

export function renderMarkdown(text: string, options: RenderOptions = {}): string {
  const { tokens } = withHeadingIds(text);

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

  return md.renderer.render(tokens, md.options, {});
}
