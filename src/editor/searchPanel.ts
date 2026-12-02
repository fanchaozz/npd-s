import { EditorView, type Panel, type ViewUpdate } from "@codemirror/view";
import { CharCategory } from "@codemirror/state";
import {
  SearchQuery,
  SearchCursor,
  RegExpCursor,
  setSearchQuery,
  getSearchQuery,
  replaceNext,
  replaceAll,
  closeSearchPanel,
  openSearchPanel,
} from "@codemirror/search";

interface Match {
  from: number;
  to: number;
}

/** 面板实例登记表，供 Ctrl+F 用当前选区回填关键字。 */
const panels = new WeakMap<EditorView, VsCodeSearchPanel>();

function isWholeWord(view: EditorView, from: number, to: number): boolean {
  const state = view.state;
  const categorize = state.charCategorizer(from);
  const before = from > 0 ? state.sliceDoc(from - 1, from) : "";
  const after = to < state.doc.length ? state.sliceDoc(to, to + 1) : "";
  return (
    (before === "" || categorize(before) !== CharCategory.Word) &&
    (after === "" || categorize(after) !== CharCategory.Word)
  );
}

/** Every match of `query` inside [from, to) — used for scoped search and counting. */
function collectMatches(view: EditorView, query: SearchQuery, from: number, to: number): Match[] {
  const state = view.state;
  const matches: Match[] = [];
  const limit = 5000;

  if (query.regexp) {
    let cursor: RegExpCursor;
    try {
      cursor = new RegExpCursor(state.doc, query.search, { ignoreCase: !query.caseSensitive }, from, to);
    } catch {
      return matches;
    }
    while (!cursor.next().done) {
      const { from: start, to: end } = cursor.value;
      if (!query.wholeWord || isWholeWord(view, start, end)) matches.push({ from: start, to: end });
      if (matches.length >= limit) break;
    }
    return matches;
  }

  const normalize = query.caseSensitive ? undefined : (value: string) => value.toLowerCase();
  const cursor = new SearchCursor(state.doc, query.search, from, to, normalize);
  while (!cursor.next().done) {
    const { from: start, to: end } = cursor.value;
    if (!query.wholeWord || isWholeWord(view, start, end)) matches.push({ from: start, to: end });
    if (matches.length >= limit) break;
  }
  return matches;
}

export class VsCodeSearchPanel implements Panel {
  readonly dom: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly replaceRow: HTMLElement;
  private readonly caseBtn: HTMLButtonElement;
  private readonly wordBtn: HTMLButtonElement;
  private readonly regexBtn: HTMLButtonElement;
  private readonly scopeBtn: HTMLButtonElement;
  private readonly countLabel: HTMLElement;

  private isReplaceOpen = false;
  /** Range captured by "在选区内查找"; null means search the whole document. */
  private scope: Match | null = null;
  private query: SearchQuery;
  private countTimer: number | undefined;

  constructor(readonly view: EditorView) {
    this.query = getSearchQuery(view.state);
    panels.set(view, this);

    this.dom = document.createElement("div");
    this.dom.className = "vscode-search-panel";
    this.dom.setAttribute("role", "search");
    this.dom.onkeydown = (e) => this.onKeyDown(e);

    // 折叠/展开箭头
    this.toggleBtn = document.createElement("button");
    this.toggleBtn.type = "button";
    this.toggleBtn.className = "vs-icon-btn vs-toggle-btn";
    this.toggleBtn.title = "切换替换栏 (Ctrl+R)";
    this.toggleBtn.innerHTML = this.chevronIcon(false);
    this.toggleBtn.onclick = () => this.setReplaceOpen(!this.isReplaceOpen);

    const mainCol = document.createElement("div");
    mainCol.className = "vs-search-main";

    // ---------- 查找行 ----------
    const findRow = document.createElement("div");
    findRow.className = "vs-search-row";

    const searchWrap = document.createElement("div");
    searchWrap.className = "vs-input-wrap vs-search-wrap";

    this.searchInput = document.createElement("input");
    this.searchInput.type = "text";
    this.searchInput.className = "vs-input vs-search-input";
    this.searchInput.placeholder = "查找";
    this.searchInput.value = this.query.search;
    this.searchInput.oninput = () => this.commit();
    this.searchInput.onchange = () => this.commit();

    const searchModifiers = document.createElement("div");
    searchModifiers.className = "vs-input-modifiers";

    this.caseBtn = this.createModifierBtn("Aa", "区分大小写 (Alt+C)", this.query.caseSensitive, () => {
      this.caseBtn.classList.toggle("active");
      this.commit();
    });
    this.wordBtn = this.createModifierBtn("ab", "全字匹配 (Alt+W)", this.query.wholeWord, () => {
      this.wordBtn.classList.toggle("active");
      this.commit();
    });
    this.regexBtn = this.createModifierBtn(".*", "使用正则表达式 (Alt+R)", this.query.regexp, () => {
      this.regexBtn.classList.toggle("active");
      this.commit();
    });

    searchModifiers.append(this.caseBtn, this.wordBtn, this.regexBtn);
    searchWrap.append(this.searchInput, searchModifiers);

    this.countLabel = document.createElement("span");
    this.countLabel.className = "vs-count-label";
    this.countLabel.textContent = "";

    const findActions = document.createElement("div");
    findActions.className = "vs-actions-group";

    const prevBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>`,
      "上一个匹配 (Shift+Enter)",
      () => this.step(-1),
    );

    const nextBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
      "下一个匹配 (Enter)",
      () => this.step(1),
    );

    // 与 VS Code 一致的「在选区内查找」
    this.scopeBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 9h8M8 13h5"/></svg>`,
      "在选区内查找",
      () => this.toggleScope(),
    );
    this.scopeBtn.classList.add("vs-scope-btn");

    const closeBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
      "关闭 (Esc)",
      () => closeSearchPanel(this.view),
    );

    findActions.append(prevBtn, nextBtn, this.scopeBtn, closeBtn);
    findRow.append(searchWrap, this.countLabel, findActions);

    // ---------- 替换行 ----------
    this.replaceRow = document.createElement("div");
    this.replaceRow.className = "vs-search-row vs-replace-row";
    this.replaceRow.style.display = "none";

    const replaceWrap = document.createElement("div");
    replaceWrap.className = "vs-input-wrap vs-replace-wrap";

    this.replaceInput = document.createElement("input");
    this.replaceInput.type = "text";
    this.replaceInput.className = "vs-input vs-replace-input";
    this.replaceInput.placeholder = "替换";
    this.replaceInput.value = this.query.replace;
    this.replaceInput.oninput = () => this.commit();
    this.replaceInput.onchange = () => this.commit();
    replaceWrap.append(this.replaceInput);

    const replaceActions = document.createElement("div");
    replaceActions.className = "vs-actions-group vs-replace-actions";

    const replaceBtn = document.createElement("button");
    replaceBtn.type = "button";
    replaceBtn.className = "vs-text-btn";
    replaceBtn.title = "替换 (Enter)";
    replaceBtn.textContent = "替换";
    replaceBtn.onclick = () => replaceNext(this.view);

    const replaceAllBtn = document.createElement("button");
    replaceAllBtn.type = "button";
    replaceAllBtn.className = "vs-text-btn";
    replaceAllBtn.title = "全部替换 (Ctrl+Alt+Enter)";
    replaceAllBtn.textContent = "全部替换";
    replaceAllBtn.onclick = () => replaceAll(this.view);

    replaceActions.append(replaceBtn, replaceAllBtn);
    this.replaceRow.append(replaceWrap, replaceActions);

    mainCol.append(findRow, this.replaceRow);
    this.dom.append(this.toggleBtn, mainCol);

    this.syncScopeButton();
    this.updateCount();
  }

  private chevronIcon(expanded: boolean): string {
    return expanded
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;
  }

  private createModifierBtn(text: string, title: string, active: boolean, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `vs-modifier-btn${active ? " active" : ""}`;
    btn.title = title;
    btn.textContent = text;
    btn.onclick = onClick;
    return btn;
  }

  private createActionBtn(iconHtml: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vs-icon-btn";
    btn.title = title;
    btn.innerHTML = iconHtml;
    btn.onclick = onClick;
    return btn;
  }

  setReplaceOpen(open: boolean, focusReplace = false): void {
    this.isReplaceOpen = open;
    this.replaceRow.style.display = open ? "flex" : "none";
    this.toggleBtn.classList.toggle("expanded", open);
    this.toggleBtn.innerHTML = this.chevronIcon(open);

    if (open && focusReplace) {
      setTimeout(() => {
        this.replaceInput.focus();
        this.replaceInput.select();
      }, 50);
    }
  }

  private toggleScope(): void {
    if (this.scope) {
      this.scope = null;
    } else {
      const range = this.view.state.selection.main;
      if (range.empty) return;
      this.scope = { from: range.from, to: range.to };
    }
    this.syncScopeButton();
    this.updateCount();
    this.searchInput.focus();
  }

  private syncScopeButton(): void {
    const selected = !this.view.state.selection.main.empty;
    this.scopeBtn.classList.toggle("active", this.scope !== null);
    this.scopeBtn.classList.toggle("inactive", this.scope === null && !selected);
    this.scopeBtn.title = this.scope
      ? "在选区内查找（已启用，点击恢复全文档）"
      : "在选区内查找";
  }

  private commit(): void {
    const query = new SearchQuery({
      search: this.searchInput.value,
      caseSensitive: this.caseBtn.classList.contains("active"),
      regexp: this.regexBtn.classList.contains("active"),
      wholeWord: this.wordBtn.classList.contains("active"),
      replace: this.replaceInput.value,
    });
    if (!query.eq(this.query)) {
      this.query = query;
      this.view.dispatch({ effects: setSearchQuery.of(query) });
    }
    this.updateCount();
  }

  private currentMatches(): Match[] {
    const from = this.scope ? this.scope.from : 0;
    const to = this.scope ? this.scope.to : this.view.state.doc.length;
    return collectMatches(this.view, getSearchQuery(this.view.state), from, to);
  }

  /** Moves the editor selection to the next (1) or previous (-1) match. */
  private step(direction: 1 | -1): void {
    const matches = this.currentMatches();
    if (matches.length === 0) return;

    const selection = this.view.state.selection.main;
    const anchor = direction > 0 ? (selection.empty ? selection.from : selection.to) : selection.from;

    const target =
      direction > 0
        ? matches.find((match) => match.from >= anchor) ?? matches[0]
        : [...matches].reverse().find((match) => match.to <= anchor) ?? matches[matches.length - 1];

    this.view.dispatch({
      selection: { anchor: target.from, head: target.to },
      scrollIntoView: true,
      userEvent: "select.search",
    });
    this.searchInput.focus();
  }

  private updateCount(): void {
    const text = this.searchInput.value;
    if (!text) {
      this.countLabel.textContent = "";
      return;
    }

    const query = getSearchQuery(this.view.state);
    if (query.regexp) {
      try {
        new RegExp(text);
      } catch {
        this.countLabel.textContent = "正则有误";
        this.countLabel.style.color = "var(--danger)";
        return;
      }
    }

    const matches = this.currentMatches();
    const total = matches.length;
    if (total === 0) {
      this.countLabel.textContent = "无结果";
      this.countLabel.style.color = "var(--text-faint)";
      return;
    }

    // 光标正好落在某个命中上时显示「第几个 / 总数」，否则只报总数
    const selection = this.view.state.selection.main;
    const index = selection.empty
      ? -1
      : matches.findIndex((match) => match.from === selection.from && match.to === selection.to);
    const label = total >= 5000 ? "5000+" : String(total);
    this.countLabel.textContent = index >= 0 ? `${index + 1}/${label}` : `共 ${label} 处`;
    this.countLabel.style.color = index >= 0 ? "var(--text)" : "var(--text-dim)";
  }

  /** 选区变化（点选命中、上下条切换）后重新算序号，做一次节流。 */
  private scheduleCount(): void {
    if (this.countTimer !== undefined) return;
    this.countTimer = window.setTimeout(() => {
      this.countTimer = undefined;
      this.updateCount();
    }, 60);
  }

  /**
   * Ctrl+F 时若编辑器里选了文本，就用它重新搜；返回是否真的换了关键字。
   */
  applySelectedText(): boolean {
    const selection = this.view.state.selection.main;
    if (selection.empty) return false;
    const text = this.view.state.sliceDoc(selection.from, selection.to);
    if (!text.trim() || text.includes("\n") || text.includes("\r") || text.length > 200) return false;
    if (text === this.searchInput.value) return false;
    this.searchInput.value = text;
    this.commit();
    this.searchInput.focus();
    this.searchInput.select();
    return true;
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeSearchPanel(this.view);
      this.view.focus();
      return;
    }

    // Ctrl+R 展开/收起替换行
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      e.stopPropagation();
      this.setReplaceOpen(!this.isReplaceOpen, true);
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const key = e.key.toLowerCase();
      if (key === "c") {
        e.preventDefault();
        this.caseBtn.click();
        return;
      }
      if (key === "w") {
        e.preventDefault();
        this.wordBtn.click();
        return;
      }
      if (key === "r") {
        e.preventDefault();
        this.regexBtn.click();
        return;
      }
      if (key === "l") {
        e.preventDefault();
        this.toggleScope();
        return;
      }
    }

    if (e.key === "Enter") {
      if (e.target === this.searchInput) {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      } else if (e.target === this.replaceInput) {
        e.preventDefault();
        if ((e.ctrlKey || e.metaKey) && e.altKey) replaceAll(this.view);
        else replaceNext(this.view);
      }
    }
  }

  mount(): void {
    this.searchInput.focus();
    this.searchInput.select();
  }

  update(update: ViewUpdate): void {
    if (update.selectionSet || update.docChanged) this.scheduleCount();

    const current = getSearchQuery(this.view.state);
    if (!current.eq(this.query)) {
      this.query = current;
      this.searchInput.value = current.search;
      this.replaceInput.value = current.replace;
      this.caseBtn.classList.toggle("active", current.caseSensitive);
      this.wordBtn.classList.toggle("active", current.wholeWord);
      this.regexBtn.classList.toggle("active", current.regexp);
      this.updateCount();
    }
    this.syncScopeButton();
  }

  destroy(): void {
    if (this.countTimer !== undefined) window.clearTimeout(this.countTimer);
    panels.delete(this.view);
  }

  get pos(): number {
    return 80;
  }

  get top(): boolean {
    return true;
  }
}

/** 呼出查找面板；`withReplace` 为真时同时展开替换行并聚焦。 */
export function openSearchInView(view: EditorView, withReplace = false): void {
  openSearchPanel(view);
  const panel = view.dom.querySelector(".vscode-search-panel") as HTMLElement | null;
  if (!panel) return;

  // 有选区时以选区为关键字重搜，这是 Ctrl+F 最常见的操作路径
  panels.get(view)?.applySelectedText();

  if (withReplace) {
    const replaceRow = panel.querySelector(".vs-replace-row") as HTMLElement | null;
    const toggle = panel.querySelector(".vs-toggle-btn") as HTMLButtonElement | null;
    if (replaceRow && replaceRow.style.display === "none") toggle?.click();
    const replaceInput = panel.querySelector(".vs-replace-input") as HTMLInputElement | null;
    setTimeout(() => {
      replaceInput?.focus();
      replaceInput?.select();
    }, 50);
    return;
  }

  const searchInput = panel.querySelector(".vs-search-input") as HTMLInputElement | null;
  setTimeout(() => {
    searchInput?.focus();
    searchInput?.select();
  }, 20);
}
