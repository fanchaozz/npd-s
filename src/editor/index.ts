import { history, defaultKeymap, historyKeymap, indentWithTab } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  drawSelection,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { bracketMatching, foldGutter, foldKeymap, foldService, indentOnInput } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { VsCodeSearchPanel, openSearchInView } from "./searchPanel";
import { gotoLine, openGotoLine } from "./gotoLine";
import type { Highlight } from "../types";

import { markdownDecorations } from "./markdownDecorations";

export { openSearchInView, openGotoLine, gotoLine };

/** 删除光标所在的整行（多行选区则删除覆盖到的所有行）。 */
export function deleteCurrentLines(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const start = state.doc.line(first).from;
  const endLine = state.doc.line(last);
  const end = endLine.to < state.doc.length ? endLine.to + 1 : endLine.to;
  view.dispatch({
    changes: { from: start, to: end },
    selection: { anchor: Math.min(start, state.doc.length) },
  });
  return true;
}

export interface CursorInfo {
  line: number;
  col: number;
  selectedChars: number;
}

const setHighlightEffect = StateEffect.define<DecorationSet>();

const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setHighlightEffect)) return effect.value;
    }
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** `string.special.key` becomes `ts-string ts-string-special ts-string-special-key`. */
function captureClasses(capture: string): string {
  const parts = capture.split(".");
  const classes: string[] = [];
  for (let i = 1; i <= parts.length; i += 1) {
    classes.push(`ts-${parts.slice(0, i).join("-").replace(/[^a-zA-Z0-9-]/g, "-")}`);
  }
  return classes.join(" ");
}

function buildDecorations(highlight: Highlight, docLength: number): DecorationSet {
  const { spans, captures } = highlight;
  if (spans.length === 0) return Decoration.none;
  const marks = captures.map((name) => (name ? Decoration.mark({ class: captureClasses(name) }) : null));
  const ranges = [];
  for (let i = 0; i + 2 < spans.length; i += 3) {
    const from = Math.min(spans[i], docLength);
    const to = Math.min(spans[i + 1], docLength);
    if (from >= to) continue;
    const mark = marks[spans[i + 2]];
    if (!mark) continue;
    ranges.push(mark.range(from, to));
  }
  return Decoration.set(ranges, true);
}

export function applyHighlight(view: EditorView, highlight: Highlight | null): void {
  const decorations = highlight ? buildDecorations(highlight, view.state.doc.length) : Decoration.none;
  view.dispatch({ effects: setHighlightEffect.of(decorations) });
}

const baseTheme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "var(--font-editor-size, 15px)",
    backgroundColor: "var(--editor-bg)",
    color: "var(--text)",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-editor-family, var(--mono))",
    lineHeight: "1.65",
  },
  ".cm-content": { padding: "12px 0 40vh" },
  ".cm-gutters": {
    backgroundColor: "var(--editor-bg)",
    color: "var(--text-faint)",
    border: "none",
  },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 3px", cursor: "pointer" },
  // 折叠箭头平时隐藏（与 VS Code 一致），鼠标移到行号区或已折叠时才显形。
  ".cm-fold-marker": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "12px",
    height: "12px",
    fontSize: "9px",
    lineHeight: "1",
    borderRadius: "3px",
    color: "var(--text-faint)",
    opacity: "0",
    transition: "opacity 0.12s ease, color 0.12s ease, background-color 0.12s ease",
  },
  ".cm-gutters:hover .cm-fold-marker": { opacity: "0.8" },
  ".cm-fold-marker:not(.open)": { opacity: "0.9" },
  ".cm-fold-marker:hover": {
    opacity: "1",
    color: "var(--accent)",
    backgroundColor: "var(--bg-hover)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--bg-hover)",
    border: "1px solid var(--border)",
    color: "var(--text-dim)",
    borderRadius: "4px",
    padding: "0 6px",
    margin: "0 2px",
    fontSize: "0.85em",
    lineHeight: "1.5",
    cursor: "pointer",
  },
  ".cm-activeLine": { backgroundColor: "var(--line-active)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--line-active)", color: "var(--text-dim)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection) !important",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  ".cm-panels": { backgroundColor: "var(--bg-elev)", color: "var(--text)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-searchMatch": { backgroundColor: "var(--match)", outline: "1px solid var(--match-border)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--match-active)" },
});

/** 行首缩进宽度（Tab 计作 4）。 */
function leadingIndent(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 4;
    else break;
  }
  return width;
}

/**
 * 按缩进折叠。编辑器没有 lezer 语法树（高亮由 tree-sitter 完成），
 * 所以不能用默认的语法折叠，改用“后绕连续更深的行”作为折叠区间。
 */
const indentFold = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  if (!line.text.trim()) return null;
  const indent = leadingIndent(line.text);
  let last = -1;
  for (let n = line.number + 1; n <= state.doc.lines; n += 1) {
    const next = state.doc.line(n);
    if (!next.text.trim()) continue;
    if (leadingIndent(next.text) <= indent) break;
    last = n;
  }
  if (last < 0) return null;
  return { from: line.to, to: state.doc.line(last).to };
});

interface EditorHooks {
  onChange: () => void;
  onSettledText: (text: string) => void;
  onCursorChange?: (cursor: CursorInfo) => void;
}

interface EditorOptions {
  /** 是否开启自动换行；缺省开启。 */
  lineWrapping?: boolean;
  /** 制表符宽度，同时作用于 Tab 缩进与行内 Tab 显示宽度。 */
  tabSize?: number;
  /** Markdown 文档额外显示标题/引用/列表的结构提示。 */
  markdown?: boolean;
}

/** 自动换行与缩进宽度都要能随设置即时生效，因此单独放进可重配的 Compartment。 */
const layoutCompartment = new Compartment();

function layoutExtension(options: EditorOptions) {
  const wrap = options.lineWrapping !== false;
  return [
    wrap ? EditorView.lineWrapping : [],
    EditorState.tabSize.of(options.tabSize ?? 2),
    options.markdown ? markdownDecorations : [],
  ];
}

export function reconfigureEditor(view: EditorView, options: EditorOptions): void {
  view.dispatch({ effects: layoutCompartment.reconfigure(layoutExtension(options)) });
}

export function createEditor(
  parent: HTMLElement,
  doc: string,
  hooks: EditorHooks,
  options: EditorOptions = {},
): EditorView {
  let timer: number | undefined;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        bracketMatching(),
        closeBrackets(),
        indentOnInput(),
        indentFold,
        foldGutter({
          markerDOM: (open) => {
            const span = document.createElement("span");
            span.className = `cm-fold-marker${open ? " open" : ""}`;
            span.textContent = open ? "▾" : "▸";
            return span;
          },
        }),
        search({
          top: true,
          createPanel: (v) => new VsCodeSearchPanel(v),
        }),
        gotoLine,
        layoutCompartment.of(layoutExtension(options)),
        EditorView.contentAttributes.of({ spellcheck: "false" }),
        keymap.of([
          {
            key: "Mod-f",
            run: (v) => {
              // Always reports handled: otherwise the WebView2 native find bar opens
              // when the panel is already visible.
              openSearchInView(v);
              return true;
            },
            scope: "editor",
          },
          {
            key: "Mod-r",
            run: (v) => {
              openSearchInView(v, true);
              return true;
            },
            scope: "editor",
          },
          {
            // Ctrl+/ 用于切换源码/阅读视图，这里吞掉默认的“切换注释”
            key: "Mod-/",
            run: () => true,
            scope: "editor",
          },
          {
            key: "Mod-Shift-k",
            run: (v) => deleteCurrentLines(v),
            scope: "editor",
          },
          {
            key: "Mod-g",
            run: (v) => {
              openGotoLine(v);
              return true;
            },
            scope: "editor",
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
          ...closeBracketsKeymap,
          indentWithTab,
        ]),
        highlightField,
        baseTheme,
        EditorView.updateListener.of((update) => {
          if (update.selectionSet || update.docChanged) {
            const main = update.state.selection.main;
            const line = update.state.doc.lineAt(main.head);
            const col = main.head - line.from + 1;
            const selectedChars = Math.abs(main.to - main.from);
            hooks.onCursorChange?.({ line: line.number, col, selectedChars });
          }
          if (!update.docChanged) return;
          hooks.onChange();
          window.clearTimeout(timer);
          timer = window.setTimeout(() => hooks.onSettledText(update.state.doc.toString()), 300);
        }),
      ],
    }),
  });
  hooks.onCursorChange?.({ line: 1, col: 1, selectedChars: 0 });
  return view;
}
