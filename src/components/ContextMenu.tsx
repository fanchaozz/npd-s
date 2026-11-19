export interface MenuItem {
  label: string;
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
              <span>{item.label}</span>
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
  return (
    <div className="menu-overlay" onMouseDown={onClose} onContextMenu={(e) => e.preventDefault()}>
      <div
        className="menu"
        style={{ left: x, top: y }}
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <MenuList items={items} onClose={onClose} />
      </div>
    </div>
  );
}
