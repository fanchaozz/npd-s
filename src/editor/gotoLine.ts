import { StateEffect, StateField } from "@codemirror/state";
import { EditorView, showPanel, type Panel } from "@codemirror/view";

const setGotoLine = StateEffect.define<boolean>();

/** 面板实例，用于重复按 Ctrl+G 时回收焦点而不是重建面板。 */
const instances = new WeakMap<EditorView, GotoLinePanel>();

const gotoLineField = StateField.define<boolean>({
  create: () => false,
  update(open, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setGotoLine)) return effect.value;
    }
    return open;
  },
  provide: (field) =>
    showPanel.from(field, (open) => (open ? (view) => new GotoLinePanel(view) : null)),
});

/** 支持 `12` 与 `12:5`(行:列) 两种写法。 */
const INPUT_PATTERN = /^(\d+)(?:\s*[:：,]\s*(\d+))?$/;

class GotoLinePanel implements Panel {
  readonly dom: HTMLElement;
  /** 与查找面板一致，固定在编辑器顶部。 */
  readonly top = true;
  private readonly input: HTMLInputElement;
  private readonly hint: HTMLElement;

  constructor(private readonly view: EditorView) {
    instances.set(view, this);

    this.dom = document.createElement("div");
    this.dom.className = "vscode-search-panel goto-panel";
    this.dom.setAttribute("role", "dialog");
    this.dom.setAttribute("aria-label", "转到行");

    const row = document.createElement("div");
    row.className = "goto-row";

    const label = document.createElement("span");
    label.className = "vs-goto-label";
    label.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h16"/><path d="M4 15h16"/><path d="m10 3-2 18"/><path d="m16 3-2 18"/></svg><span>转到行</span>`;

    this.input = document.createElement("input");
    this.input.type = "text";
    this.input.className = "vs-input vs-goto-input";
    this.input.placeholder = "行号";
    this.input.setAttribute("aria-label", "行号");
    this.input.onkeydown = (event) => this.onKeyDown(event);
    this.input.oninput = () => this.dom.classList.remove("invalid");

    const wrap = document.createElement("div");
    wrap.className = "vs-input-wrap vs-goto-wrap";
    wrap.append(this.input);

    this.hint = document.createElement("span");
    this.hint.className = "vs-count-label vs-goto-hint";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "vs-icon-btn";
    closeBtn.title = "关闭 (Esc)";
    closeBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;
    closeBtn.onclick = () => closeGotoLine(this.view);

    const actions = document.createElement("div");
    actions.className = "vs-actions-group goto-actions";
    actions.append(closeBtn);

    row.append(label, wrap, this.hint, actions);
    this.dom.append(row);
    this.refreshHint();
  }

  mount(): void {
    this.input.focus();
    this.input.select();
  }

  update(): void {
    this.refreshHint();
  }

  destroy(): void {
    if (instances.get(this.view) === this) instances.delete(this.view);
    // 面板消失时焦点会掉到 body，键盘操作随即失效，交还给编辑器。
    if (this.dom.contains(document.activeElement)) this.view.focus();
  }

  focus(): void {
    this.input.focus();
    this.input.select();
  }

  private onKeyDown(event: KeyboardEvent): void {
    // 面板内的按键不要冒泡到全局捕获阶段的快捷键处理
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      this.jump();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeGotoLine(this.view);
    }
  }

  private jump(): void {
    const match = INPUT_PATTERN.exec(this.input.value.trim());
    if (!match) {
      this.dom.classList.add("invalid");
      this.input.select();
      return;
    }

    const doc = this.view.state.doc;
    const lineNo = Math.min(Math.max(1, Number(match[1])), doc.lines);
    const line = doc.line(lineNo);
    const column = match[2] ? Number(match[2]) : 1;
    const pos = Math.min(line.to, line.from + Math.max(0, column - 1));

    this.view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    closeGotoLine(this.view);
    this.view.focus();
  }

  private refreshHint(): void {
    this.hint.textContent = `共 ${this.view.state.doc.lines} 行`;
  }
}

export function openGotoLine(view: EditorView): void {
  if (view.state.field(gotoLineField, false)) {
    instances.get(view)?.focus();
    return;
  }
  view.dispatch({ effects: setGotoLine.of(true) });
}

export function closeGotoLine(view: EditorView): void {
  if (!view.state.field(gotoLineField, false)) return;
  view.dispatch({ effects: setGotoLine.of(false) });
}

export const gotoLine = [gotoLineField];
