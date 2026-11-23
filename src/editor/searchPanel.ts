import { EditorView, type Panel } from "@codemirror/view";
import {
  SearchQuery,
  setSearchQuery,
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
  selectMatches,
  closeSearchPanel,
  openSearchPanel,
  getSearchQuery,
  SearchCursor,
  RegExpCursor,
} from "@codemirror/search";

export class VsCodeSearchPanel implements Panel {
  readonly dom: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly replaceRow: HTMLElement;
  private readonly caseBtn: HTMLButtonElement;
  private readonly wordBtn: HTMLButtonElement;
  private readonly regexBtn: HTMLButtonElement;
  private readonly countLabel: HTMLElement;

  private isReplaceOpen = false;
  private query: SearchQuery;

  constructor(readonly view: EditorView) {
    this.query = getSearchQuery(view.state);

    // 容器
    this.dom = document.createElement("div");
    this.dom.className = "vscode-search-panel";
    this.dom.setAttribute("role", "search");
    this.dom.onkeydown = (e) => this.onKeyDown(e);

    // 折叠/展开小箭头 (>)
    this.toggleBtn = document.createElement("button");
    this.toggleBtn.type = "button";
    this.toggleBtn.className = "vs-icon-btn vs-toggle-btn";
    this.toggleBtn.title = "切换替换 (Ctrl+R)";
    this.toggleBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;
    this.toggleBtn.onclick = () => this.setReplaceOpen(!this.isReplaceOpen);

    // 主体部分
    const mainCol = document.createElement("div");
    mainCol.className = "vs-search-main";

    // 查找行
    const findRow = document.createElement("div");
    findRow.className = "vs-search-row";

    // 查找输入框包裹器（内嵌 Aa, \b, .*）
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

    this.regexBtn = this.createModifierBtn(".*", "正则表达式 (Alt+R)", this.query.regexp, () => {
      this.regexBtn.classList.toggle("active");
      this.commit();
    });

    searchModifiers.append(this.caseBtn, this.wordBtn, this.regexBtn);
    searchWrap.append(this.searchInput, searchModifiers);

    // 匹配计数
    this.countLabel = document.createElement("span");
    this.countLabel.className = "vs-count-label";
    this.countLabel.textContent = "";

    // 查找操作按钮组：上一个、下一个、选择全部、关闭
    const findActions = document.createElement("div");
    findActions.className = "vs-actions-group";

    const prevBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>`,
      "上一个匹配 (Shift+Enter)",
      () => findPrevious(this.view)
    );

    const nextBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
      "下一个匹配 (Enter)",
      () => findNext(this.view)
    );

    const selectBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="21" x2="3" y1="6" y2="6"/><line x1="21" x2="3" y1="12" y2="12"/><line x1="21" x2="3" y1="18" y2="18"/></svg>`,
      "选择全部匹配",
      () => selectMatches(this.view)
    );

    const closeBtn = this.createActionBtn(
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
      "关闭 (Esc)",
      () => closeSearchPanel(this.view)
    );

    findActions.append(prevBtn, nextBtn, selectBtn, closeBtn);
    findRow.append(searchWrap, this.countLabel, findActions);

    // 替换行（默认折叠）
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
    replaceBtn.title = "替换下一个 (Enter)";
    replaceBtn.textContent = "替换";
    replaceBtn.onclick = () => replaceNext(this.view);

    const replaceAllBtn = document.createElement("button");
    replaceAllBtn.type = "button";
    replaceAllBtn.className = "vs-text-btn";
    replaceAllBtn.title = "替换所有匹配 (Ctrl+Alt+Enter)";
    replaceAllBtn.textContent = "全部替换";
    replaceAllBtn.onclick = () => replaceAll(this.view);

    replaceActions.append(replaceBtn, replaceAllBtn);
    this.replaceRow.append(replaceWrap, replaceActions);

    mainCol.append(findRow, this.replaceRow);
    this.dom.append(this.toggleBtn, mainCol);

    this.updateCount();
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
    this.toggleBtn.innerHTML = open
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;

    if (open && focusReplace) {
      setTimeout(() => {
        this.replaceInput.focus();
        this.replaceInput.select();
      }, 50);
    }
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

  private updateCount(): void {
    const text = this.searchInput.value;
    if (!text) {
      this.countLabel.textContent = "";
      return;
    }

    try {
      let count = 0;
      const doc = this.view.state.doc;
      if (this.query.regexp) {
        try {
          new RegExp(text, this.query.caseSensitive ? "g" : "gi");
          const cursor = new RegExpCursor(doc, text, { ignoreCase: !this.query.caseSensitive });
          while (!cursor.next().done) {
            count += 1;
            if (count > 999) break;
          }
        } catch {
          this.countLabel.textContent = "正则错误";
          return;
        }
      } else {
        const cursor = new SearchCursor(doc, text, 0, doc.length, (str) =>
          this.query.caseSensitive ? str : str.toLowerCase()
        );
        while (!cursor.next().done) {
          count += 1;
          if (count > 999) break;
        }
      }

      if (count === 0) {
        this.countLabel.textContent = "无结果";
        this.countLabel.style.color = "var(--text-faint)";
      } else {
        this.countLabel.textContent = count > 999 ? "999+ 处" : `共 ${count} 处`;
        this.countLabel.style.color = "var(--text-dim)";
      }
    } catch {
      this.countLabel.textContent = "";
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(this.view);
      this.view.focus();
      return;
    }

    // Ctrl+R 切换替换行
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
      e.preventDefault();
      e.stopPropagation();
      this.setReplaceOpen(!this.isReplaceOpen, true);
      return;
    }

    // 快捷键 Alt+C, Alt+W, Alt+R
    if (e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "c") {
        e.preventDefault();
        this.caseBtn.click();
        return;
      }
      if (k === "w") {
        e.preventDefault();
        this.wordBtn.click();
        return;
      }
      if (k === "r") {
        e.preventDefault();
        this.regexBtn.click();
        return;
      }
    }

    // 回车逻辑
    if (e.key === "Enter") {
      if (e.target === this.searchInput) {
        e.preventDefault();
        (e.shiftKey ? findPrevious : findNext)(this.view);
      } else if (e.target === this.replaceInput) {
        e.preventDefault();
        if ((e.ctrlKey || e.metaKey) && e.altKey) {
          replaceAll(this.view);
        } else {
          replaceNext(this.view);
        }
      }
    }
  }

  mount(): void {
    this.searchInput.focus();
    this.searchInput.select();
  }

  update(): void {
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
  }

  get pos(): number {
    return 80;
  }

  get top(): boolean {
    return true;
  }
}

/** 呼出替换面板并聚焦在替换输入框 */
export function openReplaceInView(view: EditorView): void {
  openSearchPanel(view);
  const panel = view.dom.querySelector(".vscode-search-panel");
  if (panel) {
    const toggle = panel.querySelector(".vs-toggle-btn") as HTMLButtonElement | null;
    const replaceRow = panel.querySelector(".vs-replace-row") as HTMLElement | null;
    if (replaceRow && replaceRow.style.display === "none") {
      toggle?.click();
    }
    const replaceInput = panel.querySelector(".vs-replace-input") as HTMLInputElement | null;
    setTimeout(() => {
      replaceInput?.focus();
      replaceInput?.select();
    }, 50);
  }
}
