import type { Tab } from "../types";

interface TabBarProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (path: string) => void;
  onClose: (path: string) => void;
}

export function TabBar({ tabs, activeId, onActivate, onClose }: TabBarProps) {
  if (tabs.length === 0) return null;
  return (
    <div className="tab-bar" role="tablist">
      {tabs.map((tab) => (
        <div
          key={tab.path}
          role="tab"
          aria-selected={tab.path === activeId}
          className={`tab${tab.path === activeId ? " active" : ""}${tab.dirty ? " dirty" : ""}`}
          title={tab.path}
          onClick={() => onActivate(tab.path)}
          onAuxClick={(event) => {
            if (event.button === 1) {
              event.preventDefault();
              onClose(tab.path);
            }
          }}
        >
          <span className="tab-name">{tab.name}</span>
          {tab.dirty && <span className="dirty-dot" aria-label="未保存" />}
          <button
            type="button"
            className="tab-close"
            aria-label="关闭"
            onClick={(event) => {
              event.stopPropagation();
              onClose(tab.path);
            }}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
