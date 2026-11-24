export interface UserSettings {
  theme: "auto" | "light" | "dark";
  uiFontSize: number; // 12 ~ 18, 默认 14
  uiFontFamily: string; // 界面字体
  editorFontSize: number; // 12 ~ 24, 默认 15
  editorFontFamily: string; // 代码等宽字体
  lineWrapping: boolean;
  tabSize: number; // 2 或 4
  restoreSession: boolean; // 启动时恢复上一次打开的标签
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: "auto",
  uiFontSize: 14,
  uiFontFamily: "default",
  editorFontSize: 15,
  editorFontFamily: "Cascadia Code, JetBrains Mono, Consolas, SF Mono, monospace",
  lineWrapping: true,
  tabSize: 2,
  restoreSession: true,
};

const SETTINGS_KEY = "npds.settings.v1";

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      theme: ["auto", "light", "dark"].includes(parsed.theme) ? parsed.theme : DEFAULT_SETTINGS.theme,
      uiFontSize: typeof parsed.uiFontSize === "number" && parsed.uiFontSize >= 12 && parsed.uiFontSize <= 20
        ? parsed.uiFontSize
        : DEFAULT_SETTINGS.uiFontSize,
      uiFontFamily: typeof parsed.uiFontFamily === "string" ? parsed.uiFontFamily : DEFAULT_SETTINGS.uiFontFamily,
      editorFontSize: typeof parsed.editorFontSize === "number" && parsed.editorFontSize >= 12 && parsed.editorFontSize <= 26
        ? parsed.editorFontSize
        : DEFAULT_SETTINGS.editorFontSize,
      editorFontFamily: typeof parsed.editorFontFamily === "string" && parsed.editorFontFamily.trim()
        ? parsed.editorFontFamily
        : DEFAULT_SETTINGS.editorFontFamily,
      lineWrapping: typeof parsed.lineWrapping === "boolean" ? parsed.lineWrapping : DEFAULT_SETTINGS.lineWrapping,
      tabSize: parsed.tabSize === 4 ? 4 : 2,
      restoreSession: typeof parsed.restoreSession === "boolean" ? parsed.restoreSession : DEFAULT_SETTINGS.restoreSession,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore storage quota/disabled errors */
  }
}

export function applySettings(settings: UserSettings): void {
  const root = document.documentElement;

  // 1. 主题应用
  if (settings.theme === "auto") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", settings.theme);
  }

  // 2. 界面字体与字号
  root.style.setProperty("--font-ui-size", `${settings.uiFontSize}px`);
  if (settings.uiFontFamily && settings.uiFontFamily !== "default") {
    root.style.setProperty("--ui-override", settings.uiFontFamily);
  } else {
    root.style.removeProperty("--ui-override");
  }

  // 3. 编辑器字体与字号
  root.style.setProperty("--font-editor-size", `${settings.editorFontSize}px`);
  if (settings.editorFontFamily && settings.editorFontFamily.trim()) {
    root.style.setProperty("--mono-override", settings.editorFontFamily);
  } else {
    root.style.removeProperty("--mono-override");
  }
}
