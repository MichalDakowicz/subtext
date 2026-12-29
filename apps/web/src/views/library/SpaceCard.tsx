import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { SpaceSummary } from '@subtext/shared';
import { MoreIcon } from '../../components/Icons';
import { useRouter } from '../../lib/router-context';
import { progressLabel, sortByWatchOrder, typeLabel } from './titles';

export type SpaceAction = 'titles' | 'rename' | 'delete';

const ACTIONS: readonly [SpaceAction, string][] = [
  ['titles', 'Manage titles'],
  ['rename', 'Rename'],
  ['delete', 'Delete'],
];

const SHOWN_TITLES = 3;

export function SpaceCard({ space, onAction }: { space: SpaceSummary; onAction: (action: SpaceAction) => void }) {
  const { navigate } = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const href = `/spaces/${encodeURIComponent(space.id)}`;
  const titles = sortByWatchOrder(space.titles);
  const hidden = titles.length - SHOWN_TITLES;

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  function openSpace(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(href);
  }

  return (
    <article className="space-card">
      <div className="space-card-head">
        <h2 className="space-card-name">
          <a href={href} onClick={openSpace} title={space.name}>
            {space.name}
          </a>
        </h2>
        <div className="space-card-menu" ref={menuRef}>
          <button
            ref={triggerRef}
            type="button"
            className="icon-btn"
            aria-label={`Actions for ${space.name}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <MoreIcon />
          </button>
          {menuOpen ? (
            <div className="space-card-popover">
              {ACTIONS.map(([action, label]) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    // The dialog gives the focus back to where it was, so put it on the trigger first.
                    triggerRef.current?.focus();
                    onAction(action);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <ul className="space-card-titles">
        {titles.slice(0, SHOWN_TITLES).map((title) => (
          <li key={title.id}>
            <div>
              <span className="space-card-title">{title.title}</span>
              <span className="space-card-type">{typeLabel(title)}</span>
            </div>
            <span className="space-card-progress mono">
              {progressLabel(
                title,
                space.progress.find((item) => item.titleId === title.id),
              )}
            </span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="space-card-more">{`And ${hidden} more`}</p> : null}

      <footer className="space-card-foot">
        <span>{`${space.counts.entities} ${space.counts.entities === 1 ? 'entity' : 'entities'}`}</span>
        <span>{`${space.counts.cast} cast`}</span>
        <time dateTime={space.updatedAt}>
          Updated{' '}
          {new Date(space.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
        </time>
      </footer>
    </article>
  );
}
