import type { Tab } from "../types";

interface TabBarProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}

export function TabBar({ tabs, activeId, onActivate, onClose }: TabBarProps) {
  if (tabs.length === 0) return null;
  return (
    <div className="tab-bar" role="tablist">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === activeId}
          className={`tab${tab.id === activeId ? " active" : ""}${tab.dirty ? " dirty" : ""}`}
          title={tab.path ?? tab.name}
          onClick={() => onActivate(tab.id)}
          onAuxClick={(event) => {
            if (event.button === 1) {
              event.preventDefault();
              onClose(tab.id);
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
              onClose(tab.id);
            }}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
