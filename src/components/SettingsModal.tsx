import { useEffect, useState } from "react";
import { IconClose } from "./Icons";
import { DEFAULT_SETTINGS, type UserSettings } from "../lib/settings";

interface SettingsModalProps {
  isOpen: boolean;
  settings: UserSettings;
  onChange: (settings: UserSettings) => void;
  onClose: () => void;
}

const UI_FONT_PRESETS = [
  { label: "系统默认 (Segoe UI / 系统字体)", value: "default" },
  { label: "微软雅黑 (Microsoft YaHei)", value: '"Microsoft YaHei", sans-serif' },
  { label: "苹方 (PingFang SC)", value: '"PingFang SC", "Hiragino Sans GB", sans-serif' },
  { label: "Segoe UI", value: '"Segoe UI", sans-serif' },
];

const EDITOR_FONT_PRESETS = [
  { label: "Cascadia Code (推荐)", value: '"Cascadia Code", Consolas, monospace' },
  { label: "JetBrains Mono", value: '"JetBrains Mono", Consolas, monospace' },
  { label: "Fira Code", value: '"Fira Code", Consolas, monospace' },
  { label: "Consolas", value: "Consolas, monospace" },
  { label: "Source Code Pro", value: '"Source Code Pro", Consolas, monospace' },
];

export function SettingsModal({ isOpen, settings, onChange, onClose }: SettingsModalProps) {
  const [activeNav, setActiveNav] = useState<"appearance" | "editor" | "shortcuts">("appearance");

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const update = (patch: Partial<UserSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const resetDefaults = () => {
    onChange({ ...DEFAULT_SETTINGS });
  };

  return (
    <div className="settings-overlay" onClick={onClose}>
      <div className="settings-dialog modern" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        {/* 左侧侧边栏导航 */}
        <aside className="settings-sidebar">
          <div className="settings-sidebar-header">
            <div className="settings-logo-pill">
              <span className="dot" />
              <span>npd-s 偏好设置</span>
            </div>
          </div>

          <nav className="settings-nav">
            <button
              type="button"
              className={`settings-nav-item${activeNav === "appearance" ? " active" : ""}`}
              onClick={() => setActiveNav("appearance")}
            >
              <span className="nav-icon">🎨</span>
              <span className="nav-text">外观与主题</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item${activeNav === "editor" ? " active" : ""}`}
              onClick={() => setActiveNav("editor")}
            >
              <span className="nav-icon">💻</span>
              <span className="nav-text">代码与字体</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item${activeNav === "shortcuts" ? " active" : ""}`}
              onClick={() => setActiveNav("shortcuts")}
            >
              <span className="nav-icon">⌨️</span>
              <span className="nav-text">快捷键速查</span>
            </button>
          </nav>

          <div className="settings-sidebar-footer">
            <button type="button" className="settings-btn-ghost-danger" onClick={resetDefaults}>
              恢复默认设置
            </button>
          </div>
        </aside>

        {/* 右侧主工作区 */}
        <main className="settings-content">
          <header className="settings-content-header">
            <div className="settings-breadcrumb">
              {activeNav === "appearance" && "外观与主题 / Appearance & Themes"}
              {activeNav === "editor" && "代码与字体 / Editor & Typography"}
              {activeNav === "shortcuts" && "键盘快捷键速查 / Shortcuts"}
            </div>
            <button
              type="button"
              className="icon-button settings-close-modern-btn"
              title="关闭 (Esc)"
              onClick={onClose}
            >
              <IconClose size={16} />
            </button>
          </header>

          <div className="settings-content-scroll">
            {activeNav === "appearance" && (
              <div className="settings-cards-stack">
                {/* 主题选择卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">主题配色</div>
                    <div className="settings-card-subtitle">选择符合视觉习惯的深浅风格，改动即时生效</div>
                  </div>

                  <div className="theme-grid">
                    {/* 跟随系统卡片 */}
                    <div
                      className={`theme-card${settings.theme === "auto" ? " selected" : ""}`}
                      onClick={() => update({ theme: "auto" })}
                    >
                      <div className="theme-preview auto-preview">
                        <div className="preview-split-light">
                          <div className="preview-bar" />
                          <div className="preview-line w-70" />
                          <div className="preview-line w-40" />
                        </div>
                        <div className="preview-split-dark">
                          <div className="preview-bar" />
                          <div className="preview-line w-70" />
                          <div className="preview-line w-40" />
                        </div>
                      </div>
                      <div className="theme-card-caption">
                        <span className="theme-name">跟随系统</span>
                        <span className="theme-badge">自动</span>
                      </div>
                    </div>

                    {/* 浅色模式卡片 */}
                    <div
                      className={`theme-card${settings.theme === "light" ? " selected" : ""}`}
                      onClick={() => update({ theme: "light" })}
                    >
                      <div className="theme-preview light-preview">
                        <div className="preview-bar" />
                        <div className="preview-line w-80 blue" />
                        <div className="preview-line w-50" />
                        <div className="preview-line w-60 green" />
                      </div>
                      <div className="theme-card-caption">
                        <span className="theme-name">浅色模式</span>
                        <span className="theme-badge">明亮</span>
                      </div>
                    </div>

                    {/* 深色模式卡片 */}
                    <div
                      className={`theme-card${settings.theme === "dark" ? " selected" : ""}`}
                      onClick={() => update({ theme: "dark" })}
                    >
                      <div className="theme-preview dark-preview">
                        <div className="preview-bar" />
                        <div className="preview-line w-80 purple" />
                        <div className="preview-line w-50" />
                        <div className="preview-line w-60 green" />
                      </div>
                      <div className="theme-card-caption">
                        <span className="theme-name">深色模式</span>
                        <span className="theme-badge">暗黑</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 界面字号卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">界面字号 (UI)</div>
                    <div className="settings-card-subtitle">控制顶栏、侧边栏、搜索替换及所有中文界面的文字大小</div>
                  </div>

                  <div className="segmented-control">
                    {[
                      { size: 12, label: "12px 紧凑" },
                      { size: 13, label: "13px 标准" },
                      { size: 14, label: "14px 默认" },
                      { size: 15, label: "15px 舒适" },
                      { size: 16, label: "16px 大字" },
                    ].map((item) => (
                      <button
                        key={item.size}
                        type="button"
                        className={`segmented-item${settings.uiFontSize === item.size ? " active" : ""}`}
                        onClick={() => update({ uiFontSize: item.size })}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="stepper-row">
                    <span className="stepper-label">细粒度调节：</span>
                    <input
                      type="range"
                      min={12}
                      max={18}
                      step={1}
                      value={settings.uiFontSize}
                      onChange={(e) => update({ uiFontSize: Number(e.target.value) })}
                    />
                    <span className="stepper-val">{settings.uiFontSize}px</span>
                  </div>
                </div>

                {/* 界面字体卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">界面字体</div>
                    <div className="settings-card-subtitle">全局 UI 文本显示采用的字体族</div>
                  </div>

                  <div className="modern-form-row">
                    <select
                      className="modern-select"
                      value={
                        UI_FONT_PRESETS.some((p) => p.value === settings.uiFontFamily)
                          ? settings.uiFontFamily
                          : "custom"
                      }
                      onChange={(e) => {
                        if (e.target.value !== "custom") {
                          update({ uiFontFamily: e.target.value });
                        }
                      }}
                    >
                      {UI_FONT_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                      {!UI_FONT_PRESETS.some((p) => p.value === settings.uiFontFamily) && (
                        <option value="custom">自定义界面字体</option>
                      )}
                    </select>

                    <input
                      type="text"
                      className="modern-input"
                      placeholder="自定义字体族，例如 'Microsoft YaHei', sans-serif"
                      value={settings.uiFontFamily === "default" ? "" : settings.uiFontFamily}
                      onChange={(e) => update({ uiFontFamily: e.target.value.trim() || "default" })}
                    />
                  </div>
                </div>

                {/* 会话与工作现场卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">会话与工作现场</div>
                    <div className="settings-card-subtitle">
                      关闭应用后记住所有打开的标签页与光标位置，重开时无缝还原现场
                    </div>
                  </div>

                  <div className="modern-form-row">
                    <label className="settings-toggle-label">
                      <input
                        type="checkbox"
                        className="modern-checkbox"
                        checked={settings.restoreSession}
                        onChange={(e) => update({ restoreSession: e.target.checked })}
                      />
                      <span>启动时自动恢复上一次打开的文件标签（推荐）</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {activeNav === "editor" && (
              <div className="settings-cards-stack">
                {/* 编辑器字号卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">编辑器代码字号</div>
                    <div className="settings-card-subtitle">控制编辑区代码与文本的查看/编辑字号</div>
                  </div>

                  <div className="segmented-control">
                    {[
                      { size: 13, label: "13px" },
                      { size: 14, label: "14px" },
                      { size: 15, label: "15px 推荐" },
                      { size: 16, label: "16px" },
                      { size: 18, label: "18px" },
                      { size: 20, label: "20px" },
                    ].map((item) => (
                      <button
                        key={item.size}
                        type="button"
                        className={`segmented-item${settings.editorFontSize === item.size ? " active" : ""}`}
                        onClick={() => update({ editorFontSize: item.size })}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="stepper-row">
                    <span className="stepper-label">细粒度调节：</span>
                    <input
                      type="range"
                      min={12}
                      max={24}
                      step={1}
                      value={settings.editorFontSize}
                      onChange={(e) => update({ editorFontSize: Number(e.target.value) })}
                    />
                    <span className="stepper-val">{settings.editorFontSize}px</span>
                  </div>
                </div>

                {/* 代码字体卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">代码等宽字体</div>
                    <div className="settings-card-subtitle">支持 Cascadia Code, JetBrains Mono 等现代编程连字字体</div>
                  </div>

                  <div className="modern-form-row">
                    <select
                      className="modern-select"
                      value={
                        EDITOR_FONT_PRESETS.some((p) => p.value === settings.editorFontFamily)
                          ? settings.editorFontFamily
                          : "custom"
                      }
                      onChange={(e) => {
                        if (e.target.value !== "custom") {
                          update({ editorFontFamily: e.target.value });
                        }
                      }}
                    >
                      {EDITOR_FONT_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                      {!EDITOR_FONT_PRESETS.some((p) => p.value === settings.editorFontFamily) && (
                        <option value="custom">自定义编程字体</option>
                      )}
                    </select>

                    <input
                      type="text"
                      className="modern-input"
                      placeholder="自定义等宽字体，例如 Cascadia Code, Consolas"
                      value={settings.editorFontFamily}
                      onChange={(e) => update({ editorFontFamily: e.target.value })}
                    />
                  </div>
                </div>

                {/* 编辑行为卡片 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">编辑行为</div>
                    <div className="settings-card-subtitle">自动换行与缩进宽度，改动对已打开的标签即时生效</div>
                  </div>

                  <div className="modern-form-row">
                    <label className="settings-toggle-label">
                      <input
                        type="checkbox"
                        className="modern-checkbox"
                        checked={settings.lineWrapping}
                        onChange={(e) => update({ lineWrapping: e.target.checked })}
                      />
                      <span>自动换行（长行折行显示，关闭后改为水平滚动）</span>
                    </label>
                  </div>

                  <div className="modern-form-row">
                    <span className="stepper-label">制表符宽度：</span>
                    <div className="segmented-control">
                      {[2, 4].map((size) => (
                        <button
                          key={size}
                          type="button"
                          className={`segmented-item${settings.tabSize === size ? " active" : ""}`}
                          onClick={() => update({ tabSize: size })}
                        >
                          {size} 空格
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 实时效果预览窗 */}
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">效果即时预览</div>
                    <div className="settings-card-subtitle">真实渲染编辑器排版效果</div>
                  </div>

                  <div
                    className="modern-preview-box"
                    style={{
                      fontSize: `${settings.editorFontSize}px`,
                      fontFamily: settings.editorFontFamily,
                    }}
                  >
                    <div className="code-line">
                      <span className="code-ln">1</span>
                      <span className="code-kw">function</span> <span className="code-fn">greetDeveloper</span>() &#123;
                    </div>
                    <div className="code-line">
                      <span className="code-ln">2</span>
                      &nbsp;&nbsp;<span className="code-str">"你好，npd-s 桌面工作台！"</span>;
                    </div>
                    <div className="code-line">
                      <span className="code-ln">3</span>
                      &nbsp;&nbsp;<span className="code-comment">// 符号连字验证: =&gt; &lt;= != !== &amp;&amp; || ===</span>
                    </div>
                    <div className="code-line">
                      <span className="code-ln">4</span>
                      &#125;
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeNav === "shortcuts" && (
              <div className="settings-cards-stack">
                <div className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">键盘快捷键指南</div>
                    <div className="settings-card-subtitle">快速掌握 npd-s 高效键盘工作流</div>
                  </div>

                  <div className="shortcuts-grid">
                    <div className="shortcut-card highlight">
                      <div className="shortcut-name">快速打开文件</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>P</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">查找文本</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>F</kbd></div>
                    </div>
                    <div className="shortcut-card highlight">
                      <div className="shortcut-name">呼出替换</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>R</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">转到行</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>G</kbd></div>
                    </div>
                    <div className="shortcut-card highlight">
                      <div className="shortcut-name">偏好设置</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>,</kbd></div>
                    </div>
                    <div className="shortcut-card highlight">
                      <div className="shortcut-name">Markdown 源码/阅读</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>/</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">Markdown 大纲</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>O</kbd></div>
                    </div>
                    <div className="shortcut-card highlight">
                      <div className="shortcut-name">在文件夹中查找</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">一键格式化</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">新建文件</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>N</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">新建画板</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">保存当前标签</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>S</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">隐藏/显示侧栏</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>B</kbd></div>
                    </div>
                    <div className="shortcut-card">
                      <div className="shortcut-name">关闭当前标签</div>
                      <div className="shortcut-keys"><kbd>Ctrl</kbd> + <kbd>W</kbd></div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <footer className="settings-content-footer">
            <span className="settings-status-tip">✨ 改动已即时生效并保存到本地</span>
            <button type="button" className="action-btn primary settings-done-btn" onClick={onClose}>
              完成
            </button>
          </footer>
        </main>
      </div>
    </div>
  );
}
