import './ShellChrome.css';

export interface ViewTabItem {
  id: string;
  label: string;
  count?: number;
}

export interface ViewTabsProps {
  items: readonly ViewTabItem[];
  activeId: string;
  onSelect: (id: string) => void;
  ariaLabel?: string;
}

export function ViewTabs({
  items,
  activeId,
  onSelect,
  ariaLabel = 'Workspace views',
}: ViewTabsProps) {
  return (
    <nav aria-label={ariaLabel}>
      <div className="view-tabs" role="tablist">
        {items.map((item) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`view-tab${isActive ? ' view-tab--active' : ''}`}
              onClick={() => onSelect(item.id)}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' ? (
                <span className="view-tab-count">{item.count}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
