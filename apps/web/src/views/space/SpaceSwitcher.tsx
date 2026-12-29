import { useId, useState, type ToggleEvent } from 'react';
import type { SpaceSummary } from '@subtext/shared';
import type { Api } from '../../api/client';
import { ChevronDownIcon } from '../../components/Icons';
import { errorMessage } from '../../lib/useAction';

export interface SpaceSwitcherProps {
  api: Api;
  spaceId: string;
  name: string;
  onOpen: (spaceId: string) => void;
  onManageTitles: () => void;
}

/** A native popover: it closes on Escape and on a click outside, and gives the focus back. */
export function SpaceSwitcher({ api, spaceId, name, onOpen, onManageTitles }: SpaceSwitcherProps) {
  const id = useId();
  const [spaces, setSpaces] = useState<SpaceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  function beforeToggle(event: ToggleEvent<HTMLDivElement>) {
    if (event.newState !== 'open') return;
    const trigger = document.querySelector(`[popovertarget="${id}"]`)!.getBoundingClientRect();
    const menu = event.currentTarget;
    menu.style.top = `${trigger.bottom + 4}px`;
    menu.style.left = `${Math.max(8, Math.min(trigger.left, window.innerWidth - 268))}px`;
    setError(null);
    api.listSpaces().then(
      (response) => setSpaces(response.spaces),
      (cause: unknown) => setError(errorMessage(cause)),
    );
  }

  const close = () => document.getElementById(id)?.hidePopover();

  return (
    <>
      <button type="button" className="space-switcher" popoverTarget={id}>
        <span>{name}</span>
        <ChevronDownIcon size={14} />
      </button>
      <div id={id} popover="auto" className="space-menu" onBeforeToggle={beforeToggle}>
        {error ? <p role="alert">{error}</p> : null}
        {!spaces && !error ? <p role="status">Loading spaces...</p> : null}
        {spaces?.map((space) => (
          <button
            key={space.id}
            type="button"
            aria-current={space.id === spaceId ? 'page' : undefined}
            onClick={() => {
              close();
              if (space.id !== spaceId) onOpen(space.id);
            }}
          >
            {space.name}
          </button>
        ))}
        <button
          type="button"
          className="space-menu-manage"
          onClick={() => {
            close();
            onManageTitles();
          }}
        >
          Manage titles
        </button>
      </div>
    </>
  );
}
