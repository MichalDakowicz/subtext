import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SpaceDetail, SpaceTitle } from '@subtext/shared';
import type { Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { ChevronDownIcon, PlusIcon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { useAction } from '../../lib/useAction';
import { TitleEntry, TitleSearchNote } from './TitleEntry';
import { TitleFields } from './TitleFields';
import { isSearching, useTitleSearch } from './title-search';
import { draftFrom, moveTitle, NOT_PICKED, parseDraft, sortByWatchOrder, typeLabel, type TitleDraft } from './titles';

export interface ManageTitlesModalProps<S extends SpaceDetail> {
  api: Api;
  space: S;
  onClose: () => void;
  /** Called after every change the server has taken. */
  onChange: (space: S) => void;
}

type Panel =
  | { kind: 'list' }
  | { kind: 'add' }
  | { kind: 'edit'; title: SpaceTitle }
  | { kind: 'remove'; title: SpaceTitle };

export function ManageTitlesModal<S extends SpaceDetail>({ api, space, onClose, onChange }: ManageTitlesModalProps<S>) {
  const search = useTitleSearch(api);
  const [panel, setPanel] = useState<Panel>({ kind: 'list' });
  const [draft, setDraft] = useState<TitleDraft>(draftFrom);
  const { busy, error, setError, run } = useAction();
  const titles = sortByWatchOrder(space.titles);
  const content = useRef<HTMLDivElement>(null);

  // The button that changed the panel is gone, so the focus needs a new place.
  useEffect(() => {
    content.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, [panel]);

  function open(next: Panel) {
    setError(null);
    if (next.kind === 'add') setDraft(draftFrom());
    if (next.kind === 'edit') setDraft(draftFrom(next.title));
    setPanel(next);
  }

  function move(index: number, delta: -1 | 1) {
    if (busy || !titles[index + delta]) return;
    const button = document.activeElement as HTMLElement | null;
    void run(async () => {
      const saved = new Map<string, SpaceTitle>();
      try {
        for (const { id, watchOrder } of moveTitle(titles, index, delta)) {
          saved.set(id, (await api.updateTitle(space.id, id, { watchOrder })).title);
        }
      } finally {
        // Also after a failure half way, so that the list shows what the server has.
        onChange({ ...space, titles: sortByWatchOrder(titles.map((title) => saved.get(title.id) ?? title)) });
        requestAnimationFrame(() => button?.focus());
      }
    });
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const previous = panel.kind === 'edit' ? panel.title : undefined;
    if (!previous && isSearching(draft, search)) return setError(NOT_PICKED);
    const parsed = parseDraft(draft, previous);
    if ('error' in parsed) return setError(parsed.error);
    void run(async () => {
      if (previous) {
        const { mediaType: _fixed, tmdbId: _linked, ...changes } = parsed.value;
        const { title } = await api.updateTitle(space.id, previous.id, changes);
        onChange({ ...space, titles: space.titles.map((item) => (item.id === title.id ? title : item)) });
      } else {
        const added = await api.addTitle(space.id, parsed.value);
        onChange({
          ...space,
          titles: [...space.titles, added.title],
          progress: [...space.progress, added.progress],
        });
      }
      setPanel({ kind: 'list' });
    });
  }

  function remove(title: SpaceTitle) {
    void run(async () => {
      await api.deleteTitle(space.id, title.id);
      onChange({
        ...space,
        titles: space.titles.filter((item) => item.id !== title.id),
        progress: space.progress.filter((item) => item.titleId !== title.id),
      });
      setPanel({ kind: 'list' });
    });
  }

  const back = (
    <button
      type="button"
      className="btn"
      data-autofocus={panel.kind === 'remove' || undefined}
      disabled={busy}
      onClick={() => open({ kind: 'list' })}
    >
      Cancel
    </button>
  );

  return (
    <Modal title="Manage titles" onClose={onClose} busy={busy}>
      <div ref={content}>
        {panel.kind === 'list' ? (
          <div className="form">
            <ol className="manage-list" aria-label="Titles in watch order">
              {titles.map((title, index) => (
                <li key={title.id}>
                  <span className="manage-order mono" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="manage-name">
                    <strong>{title.title}</strong>
                    <span>{typeLabel(title)}</span>
                  </div>
                  <div className="manage-actions">
                    {([-1, 1] as const).map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        className={`icon-btn${delta === -1 ? ' icon-btn--up' : ''}`}
                        aria-label={`Move ${title.title} ${delta === -1 ? 'up' : 'down'}`}
                        // Not `disabled`: that would drop the focus of somebody using the keyboard.
                        aria-disabled={busy || !titles[index + delta]}
                        onClick={() => move(index, delta)}
                      >
                        <ChevronDownIcon />
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Edit ${title.title}`}
                      disabled={busy}
                      onClick={() => open({ kind: 'edit', title })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn--quiet"
                      aria-label={`Remove ${title.title}`}
                      disabled={busy}
                      onClick={() => open({ kind: 'remove', title })}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            {error ? <Banner message={error} /> : null}
            <div className="form-actions">
              <button
                type="button"
                className="btn"
                data-autofocus
                disabled={busy}
                onClick={() => open({ kind: 'add' })}
              >
                <PlusIcon size={14} />
                Add title
              </button>
              <button type="button" className="btn btn--primary" disabled={busy} onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : panel.kind === 'remove' ? (
          <div className="form">
            <p className="form-text">
              Remove “{panel.title.title}”? Its progress marker and everything recorded from it are deleted too.
            </p>
            {error ? <Banner message={error} /> : null}
            <div className="form-actions">
              {back}
              <button type="button" className="btn btn--danger" disabled={busy} onClick={() => remove(panel.title)}>
                {busy ? 'Removing...' : 'Remove title'}
              </button>
            </div>
          </div>
        ) : (
          <form className="form" onSubmit={save} noValidate>
            {panel.kind === 'edit' ? (
              <TitleFields draft={draft} onChange={setDraft} autoFocus previous={panel.title} />
            ) : (
              <>
                <TitleEntry
                  api={api}
                  search={search}
                  draft={draft}
                  onChange={(next) => {
                    setError(null);
                    setDraft(next);
                  }}
                  autoFocus
                />
                <TitleSearchNote search={search} />
              </>
            )}
            {error ? <Banner message={error} /> : null}
            <div className="form-actions">
              {back}
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {busy ? 'Saving...' : panel.kind === 'edit' ? 'Save title' : 'Add title'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
