import { useState } from 'react';
import type { SpaceTitle } from '@subtext/shared';
import type { Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { Modal } from '../../components/Modal';
import { useAction } from '../../lib/useAction';
import { SearchPanel } from './TitleEntry';
import { draftFrom, resultLabel } from './titles';

interface LinkTitleModalProps {
  api: Api;
  spaceId: string;
  title: SpaceTitle;
  onLinked: () => void;
  onClose: () => void;
}

/** A title that was typed by hand gets its number on TMDB, so that it has a cast. Nothing else on it changes. */
export function LinkTitleModal({ api, spaceId, title, onLinked, onClose }: LinkTitleModalProps) {
  const [draft, setDraft] = useState(() => draftFrom(title));
  const { busy, error, setError, run } = useAction();
  const found = draft.tmdb;

  return (
    <Modal title="Find on TMDB" onClose={onClose} busy={busy}>
      <div className="form">
        {found ? (
          <>
            <p className="form-text">
              Is “{title.title}” the {found.mediaType === 'movie' ? 'movie' : 'series'} {resultLabel(found)}? What you entered stays
              as it is, but the link cannot be changed later.
            </p>
            {error ? <Banner message={error} /> : null}
            <div className="form-actions">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setDraft({ ...draft, tmdb: null });
                }}
              >
                Search again
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy}
                autoFocus
                onClick={() =>
                  void run(async () => {
                    // The server keeps a year that is there.
                    await api.updateTitle(spaceId, title.id, {
                      tmdbId: found.tmdbId,
                      ...(found.releaseYear === null ? {} : { releaseYear: found.releaseYear }),
                    });
                    onLinked();
                  })
                }
              >
                {busy ? 'Saving...' : 'Link title'}
              </button>
            </div>
          </>
        ) : (
          <SearchPanel api={api} initialQuery={draft.title} autoFocus only={title} onPick={setDraft} />
        )}
      </div>
    </Modal>
  );
}
