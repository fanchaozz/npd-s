import { useEffect, useState } from "react";
import { IconClose, IconMonitor, IconMoon, IconSun } from "./Icons";
import { DEFAULT_SETTINGS, type UserSettings } from "../lib/settings";

interface SettingsModalProps {
  isOpen: boolean;
  settings: UserSettings;
  onChange: (settings: UserSettings) => void;
  onClose: () => void;
}

const UI_FONT_PRESETS = [
  { label: "系统默认", value: "default" },
  { label: "微软雅黑 (Microsoft YaHei)", value: '"Microsoft YaHei", sans-serif' },
  { label: "苹方 (PingFang SC)", value: '"PingFang SC", "Hiragino Sans GB", sans-serif' },
  { label: "Segoe UI", value: '"Segoe UI", sans-serif' },
];

const EDITOR_FONT_PRESETS = [
  { label: "Cascadia Code", value: '"Cascadia Code", Consolas, monospace' },
  { label: "JetBrains Mono", value: '"JetBrains Mono", Consolas, monospace' },
  { label: "Fira Code", value: '"Fira Code", Consolas, monospace' },
  { label: "Consolas", value: 'Consolas, monospace' },
  { label: "Source Code Pro", value: '"Source Code Pro", Consolas, monospace' },
];

export function SettingsModal({ isOpen, settings, onChange, onClose }: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<"appearance" | "editor">("appearance");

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
      <div className="settings-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        {/* 标题栏 */}
        <div className="settings-header">
          <div className="settings-title">偏好设置</div>
          <button
            type="button"
            className="icon-button settings-close-btn"
            title="关闭 (Esc)"
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </div>

        {/* 导航标签 */}
        <div className="settings-tabs">
          <button
            type="button"
            className={`settings-tab-btn${activeTab === "appearance" ? " active" : ""}`}
            onClick={() => setActiveTab("appearance")}
          >
            外观与界面
          </button>
          <button
            type="button"
            className={`settings-tab-btn${activeTab === "editor" ? " active" : ""}`}
            onClick={() => setActiveTab("editor")}
          >
            代码与编辑器
          </button>
        </div>

        {/* 内容区域 */}
        <div className="settings-body">
          {activeTab === "appearance" && (
            <div className="settings-section">
              {/* 主题选择 */}
              <div className="settings-item">
                <div className="settings-label">
                  <span>主题模式</span>
                  <span className="settings-desc">选择应用界面的明暗配色风格</span>
                </div>
                <div className="theme-toggle-group">
                  <button
                    type="button"
                    className={`theme-option${settings.theme === "auto" ? " active" : ""}`}
                    onClick={() => update({ theme: "auto" })}
                  >
                    <IconMonitor size={16} />
                    <span>跟随系统</span>
                  </button>
                  <button
                    type="button"
                    className={`theme-option${settings.theme === "light" ? " active" : ""}`}
                    onClick={() => update({ theme: "light" })}
                  >
                    <IconSun size={16} />
                    <span>浅色模式</span>
                  </button>
                  <button
                    type="button"
                    className={`theme-option${settings.theme === "dark" ? " active" : ""}`}
                    onClick={() => update({ theme: "dark" })}
                  >
                    <IconMoon size={16} />
                    <span>深色模式</span>
                  </button>
                </div>
              </div>

              {/* 界面字号 */}
              <div className="settings-item">
                <div className="settings-label">
                  <span>界面字号 (UI)</span>
                  <span className="settings-desc">调大可使顶栏、侧栏、搜索替换及所有中文字体更清晰</span>
                </div>
                <div className="size-control-group">
                  <div className="size-presets">
                    {[12, 13, 14, 15, 16].map((size) => (
                      <button
                        key={size}
                        type="button"
                        className={`size-btn${settings.uiFontSize === size ? " active" : ""}`}
                        onClick={() => update({ uiFontSize: size })}
                      >
                        {size}px
                        {size === 14 && <span className="badge-rec">默认</span>}
                      </button>
                    ))}
                  </div>
                  <div className="size-slider-row">
                    <input
                      type="range"
                      min={12}
                      max={18}
                      step={1}
                      value={settings.uiFontSize}
                      onChange={(e) => update({ uiFontSize: Number(e.target.value) })}
                    />
                    <span className="size-value">{settings.uiFontSize}px</span>
                  </div>
                </div>
              </div>

              {/* 界面字体 */}
              <div className="settings-item">
                <div className="settings-label">
                  <span>界面字体</span>
                  <span className="settings-desc">应用于标题栏、侧边栏和常规 UI 文本</span>
                </div>
                <div className="font-select-group">
                  <select
                    className="settings-select"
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
                      <option value="custom">自定义字体</option>
                    )}
                  </select>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="输入字体名称，如 'Microsoft YaHei', sans-serif"
                    value={settings.uiFontFamily === "default" ? "" : settings.uiFontFamily}
                    onChange={(e) => update({ uiFontFamily: e.target.value.trim() || "default" })}
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === "editor" && (
            <div className="settings-section">
              {/* 编辑器字号 */}
              <div className="settings-item">
                <div className="settings-label">
                  <span>编辑器字号</span>
                  <span className="settings-desc">控制文本和代码查看/编辑时的文字大小</span>
                </div>
                <div className="size-control-group">
                  <div className="size-presets">
                    {[13, 14, 15, 16, 18, 20].map((size) => (
                      <button
                        key={size}
                        type="button"
                        className={`size-btn${settings.editorFontSize === size ? " active" : ""}`}
                        onClick={() => update({ editorFontSize: size })}
                      >
                        {size}px
                        {size === 15 && <span className="badge-rec">推荐</span>}
                      </button>
                    ))}
                  </div>
                  <div className="size-slider-row">
                    <input
                      type="range"
                      min={12}
                      max={24}
                      step={1}
                      value={settings.editorFontSize}
                      onChange={(e) => update({ editorFontSize: Number(e.target.value) })}
                    />
                    <span className="size-value">{settings.editorFontSize}px</span>
                  </div>
                </div>
              </div>

              {/* 编辑器代码字体 */}
              <div className="settings-item">
                <div className="settings-label">
                  <span>代码等宽字体</span>
                  <span className="settings-desc">优化排版与连字体验的高品质编程字体</span>
                </div>
                <div className="font-select-group">
                  <select
                    className="settings-select"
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
                      <option value="custom">自定义字体</option>
                    )}
                  </select>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="输入等宽字体名称，如 Cascadia Code, Consolas"
                    value={settings.editorFontFamily}
                    onChange={(e) => update({ editorFontFamily: e.target.value })}
                  />
                </div>
              </div>

              {/* 预览示例 */}
              <div className="settings-item">
                <div className="settings-label">
                  <span>效果即时预览</span>
                </div>
                <div
                  className="font-preview-box"
                  style={{
                    fontSize: `${settings.editorFontSize}px`,
                    fontFamily: settings.editorFontFamily,
                  }}
                >
                  <div>const message = "你好，npd-s 桌面工作台！";</div>
                  <div style={{ color: "var(--tok-comment)" }}>// 1234567890 &lt;&gt; =&gt; != == &amp;&amp; ||</div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 底部按钮栏 */}
        <div className="settings-footer">
          <button type="button" className="settings-reset-btn" onClick={resetDefaults}>
            恢复默认设置
          </button>
          <div className="settings-tip">改动即时生效并自动持久化</div>
          <button type="button" className="action-btn settings-save-btn" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
