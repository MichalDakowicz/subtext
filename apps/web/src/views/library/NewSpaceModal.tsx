import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { CreateSpaceRequestSchema, type NewTitle } from '@subtext/shared';
import type { Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { PlusIcon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { useAction } from '../../lib/useAction';
import { TitleEntry, TitleSearchNote } from './TitleEntry';
import { isSearching, type TitleSearch } from './title-search';
import { draftFrom, NOT_PICKED, parseDraft } from './titles';

export interface NewSpaceModalProps {
  api: Api;
  search: TitleSearch;
  onClose: () => void;
  onCreated: (spaceId: string) => void;
}

export function NewSpaceModal({ api, search, onClose, onCreated }: NewSpaceModalProps) {
  const nameId = useId();
  const [name, setName] = useState('');
  const nextKey = useRef(1);
  const [drafts, setDrafts] = useState(() => [{ key: 0, draft: draftFrom() }]);
  const { busy, error, setError, run } = useAction();

  // Somebody who left the page while it saved is not pulled into the new space.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const titles: NewTitle[] = [];
    for (const { draft } of drafts) {
      if (isSearching(draft, search)) return setError(NOT_PICKED);
      const parsed = parseDraft(draft);
      if ('error' in parsed) return setError(parsed.error);
      titles.push(parsed.value);
    }
    const request = CreateSpaceRequestSchema.safeParse({ name, titles });
    if (!request.success) return setError(request.error.issues[0]!.message);
    void run(async () => {
      const { space } = await api.createSpace(request.data);
      if (open.current) onCreated(space.id);
    });
  }

  return (
    <Modal title="New Space" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="auth-field">
          <label className="auth-label" htmlFor={nameId}>
            Space name
          </label>
          <input
            id={nameId}
            className="auth-input"
            value={name}
            maxLength={200}
            autoComplete="off"
            data-autofocus
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        {drafts.map(({ key, draft }, index) => (
          <section key={key} className="title-block" aria-label={`Title ${index + 1}`}>
            <div className="title-block-head">
              <h3>Title {index + 1}</h3>
              {drafts.length > 1 ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setDrafts(drafts.filter((item) => item.key !== key))}
                >
                  Remove title {index + 1}
                </button>
              ) : null}
            </div>
            <TitleEntry
              api={api}
              search={search}
              draft={draft}
              onChange={(next) => {
                setError(null);
                setDrafts((current) => current.map((item) => (item.key === key ? { key, draft: next } : item)));
              }}
            />
          </section>
        ))}

        <button
          type="button"
          className="btn"
          onClick={() => setDrafts([...drafts, { key: nextKey.current++, draft: draftFrom() }])}
        >
          <PlusIcon size={14} />
          Add another title
        </button>

        <TitleSearchNote search={search} />

        {error ? <Banner message={error} /> : null}

        <div className="form-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? 'Creating...' : 'Create space'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
