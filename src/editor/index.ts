import { history, defaultKeymap, historyKeymap, indentWithTab } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  drawSelection,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { VsCodeSearchPanel, openSearchInView } from "./searchPanel";
import { gotoLine, openGotoLine } from "./gotoLine";
import type { Highlight } from "../types";

export { openSearchInView, openGotoLine, gotoLine };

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
  const ranges = [];
  for (let i = 0; i + 2 < spans.length; i += 3) {
    const from = Math.min(spans[i], docLength);
    const to = Math.min(spans[i + 1], docLength);
    if (from >= to) continue;
    const name = captures[spans[i + 2]];
    if (!name) continue;
    ranges.push(Decoration.mark({ class: captureClasses(name) }).range(from, to));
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

interface EditorHooks {
  onChange: () => void;
  onSettledText: (text: string) => void;
  onCursorChange?: (cursor: CursorInfo) => void;
}

export function createEditor(parent: HTMLElement, doc: string, hooks: EditorHooks): EditorView {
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
        search({
          top: true,
          createPanel: (v) => new VsCodeSearchPanel(v),
        }),
        gotoLine,
        EditorView.lineWrapping,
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
