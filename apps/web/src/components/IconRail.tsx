import { Fragment, type ReactNode } from 'react';
import './ShellChrome.css';

export interface IconRailItem {
  id: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onClick?: () => void;
}

export interface IconRailProps {
  items: readonly IconRailItem[];
}

export function IconRail({ items }: IconRailProps) {
  return (
    <nav className="icon-rail" aria-label="Primary sections">
      {items.map((item) => (
        <Fragment key={item.id}>
          {item.dividerBefore ? <span className="icon-rail-sep" aria-hidden="true" /> : null}
          <button
            type="button"
            className={`icon-rail-btn${item.active ? ' icon-rail-btn--active' : ''}`}
            aria-label={item.label}
            aria-current={item.active ? 'page' : undefined}
            title={item.label}
            disabled={item.disabled}
            onClick={item.onClick}
          >
            {item.icon}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}
