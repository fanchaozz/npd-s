import type React from "react";
import { useEffect, useRef, useState } from "react";

export interface MenuItem {
  label: string;
  shortcut?: string;
  icon?: React.ReactNode;
  checked?: boolean;
  onClick?: () => void;
  children?: MenuItem[];
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
}

interface MenuListProps {
  items: MenuItem[];
  onClose: () => void;
}

function MenuList({ items, onClose }: MenuListProps) {
  return (
    <ul className="menu-list">
      {items.map((item, index) =>
        item.separator ? (
          <li key={`sep-${index}`} className="menu-separator" />
        ) : (
          <li key={`${item.label}-${index}`} className="menu-item">
            <button
              type="button"
              disabled={item.disabled}
              className={item.danger ? "menu-button danger" : "menu-button"}
              onClick={() => {
                if (item.children) return;
                item.onClick?.();
                onClose();
              }}
            >
              <span className="menu-label-group">
                {item.checked !== undefined && (
                  <span className="menu-check" style={{ width: 14, textAlign: "center", marginRight: 4 }}>
                    {item.checked ? "✓" : ""}
                  </span>
                )}
                {item.icon && <span className="menu-icon">{item.icon}</span>}
                <span>{item.label}</span>
              </span>
              {item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>}
              {item.children && <span className="menu-arrow">›</span>}
            </button>
            {item.children && item.children.length > 0 && (
              <div className="menu-submenu">
                <MenuList items={item.children} onClose={onClose} />
              </div>
            )}
          </li>
        ),
      )}
    </ul>
  );
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - rect.width - 8);
    }
    if (top + rect.height > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - rect.height - 8);
    }
    setPos({ left, top });
  }, [x, y]);

  return (
    <div className="menu-overlay" onMouseDown={onClose} onContextMenu={(e) => e.preventDefault()}>
      <div
        ref={menuRef}
        className="menu"
        style={{ left: pos.left, top: pos.top }}
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <MenuList items={items} onClose={onClose} />
      </div>
    </div>
  );
}

