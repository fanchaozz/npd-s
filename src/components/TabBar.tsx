import { FileIcon, IconClose, IconPlus } from "./Icons";
import type { Tab } from "../types";

interface TabBarProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew?: (event: React.MouseEvent<HTMLElement>) => void;
  onContextMenu?: (event: React.MouseEvent, tab: Tab) => void;
}

export function TabBar({ tabs, activeId, onActivate, onClose, onNew, onContextMenu }: TabBarProps) {
  return (
    <div className="tab-bar-container">
      <div className="tab-bar" role="tablist">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            role="tab"
            aria-selected={tab.id === activeId}
            className={`tab${tab.id === activeId ? " active" : ""}${tab.dirty ? " dirty" : ""}`}
            title={tab.path ?? tab.name}
            onClick={() => onActivate(tab.id)}
            onContextMenu={(event) => {
              event.preventDefault();
              onContextMenu?.(event, tab);
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                onClose(tab.id);
              }
            }}
          >
            <span className="tab-icon">
              <FileIcon path={tab.path ?? tab.name} size={14} />
            </span>
            <span className="tab-name">{tab.name}</span>
            {tab.dirty ? (
              <span className="dirty-dot" aria-label="未保存" title="未保存" />
            ) : (
              <button
                type="button"
                className="tab-close"
                aria-label="关闭"
                title="关闭 (Ctrl+W)"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <IconClose size={12} />
              </button>
            )}
            {tab.dirty && (
              <button
                type="button"
                className="tab-close tab-close-dirty"
                aria-label="关闭"
                title="关闭 (Ctrl+W)"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <IconClose size={12} />
              </button>
            )}
          </div>
        ))}
      </div>
      {onNew && (
        <button
          type="button"
          className="tab-new-btn"
          title="新建 (Ctrl+N / Ctrl+Shift+N)"
          aria-label="新建"
          onClick={onNew}
        >
          <IconPlus size={14} />
        </button>
      )}
    </div>
  );
}
