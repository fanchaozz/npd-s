import { RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

/**
 * 源码视图里的 Markdown 结构提示：标题按层级放大、引用与列表加引导色、
 * 围栏代码块整段淡底。只加行装饰，不改文档内容。
 */
const decorations = {
  h1: Decoration.line({ class: "cm-md-line cm-md-h1" }),
  h2: Decoration.line({ class: "cm-md-line cm-md-h2" }),
  h3: Decoration.line({ class: "cm-md-line cm-md-h3" }),
  h4: Decoration.line({ class: "cm-md-line cm-md-h4" }),
  h5: Decoration.line({ class: "cm-md-line cm-md-h5" }),
  h6: Decoration.line({ class: "cm-md-line cm-md-h6" }),
  quote: Decoration.line({ class: "cm-md-line cm-md-quote" }),
  list: Decoration.line({ class: "cm-md-line cm-md-list" }),
  fence: Decoration.line({ class: "cm-md-line cm-md-fence" }),
  hr: Decoration.line({ class: "cm-md-line cm-md-hr" }),
  frontMatter: Decoration.line({ class: "cm-md-line cm-md-frontmatter" }),
};

const HEADING = /^(#{1,6})(\s|$)/;
const LIST = /^\s*(?:[-*+]|\d+[.)])\s/;
const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

function build(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  let fence: string | null = null;
  // 文档开头的 YAML front matter（`---` 包裹）整段淡化，和正文分隔开
  let frontMatterEnd = 0;
  if (doc.lines >= 3 && doc.line(1).text.trim() === "---") {
    for (let number = 2; number <= doc.lines; number += 1) {
      const value = doc.line(number).text.trim();
      if (value === "---" || value === "...") {
        frontMatterEnd = number;
        break;
      }
    }
  }

  for (let number = 1; number <= doc.lines; number += 1) {
    const line = doc.line(number);
    const text = line.text;
    const trimmed = text.trimStart();

    if (number <= frontMatterEnd) {
      builder.add(line.from, line.from, decorations.frontMatter);
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      builder.add(line.from, line.from, decorations.fence);
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      builder.add(line.from, line.from, decorations.fence);
      continue;
    }

    const heading = HEADING.exec(text);
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      builder.add(line.from, line.from, decorations[`h${level}`]);
      continue;
    }
    if (HR.test(text)) {
      builder.add(line.from, line.from, decorations.hr);
      continue;
    }
    if (trimmed.startsWith(">")) {
      builder.add(line.from, line.from, decorations.quote);
      continue;
    }
    if (LIST.test(text)) {
      builder.add(line.from, line.from, decorations.list);
    }
  }
  return builder.finish();
}

export const markdownDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = build(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = build(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
