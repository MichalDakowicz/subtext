import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpaceSummary } from '@subtext/shared';
import { useApi } from '../../api/useApi';
import { Banner } from '../../components/Banner';
import { PlusIcon, SearchIcon, SettingsIcon } from '../../components/Icons';
import { LibraryRail } from '../../components/LibraryRail';
import { SculptedFrame } from '../../components/SculptedFrame';
import { TopBar } from '../../components/TopBar';
import { useRouter } from '../../lib/router-context';
import { errorMessage } from '../../lib/useAction';
import { ManageTitlesModal } from './ManageTitlesModal';
import { NewSpaceModal } from './NewSpaceModal';
import { SpaceCard, type SpaceAction } from './SpaceCard';
import { DeleteSpaceModal, RenameSpaceModal } from './SpaceDialogs';
import { useTitleSearch } from './title-search';
import './library.css';

type Dialog = { kind: 'new' } | { kind: SpaceAction; spaceId: string } | null;

/** `onDialog`: says whether something is being filled in here. */
export function LibraryView({ onDialog }: { onDialog?: (open: boolean) => void }) {
  const api = useApi();
  const titleSearch = useTitleSearch(api);
  const { navigate } = useRouter();
  const [spaces, setSpaces] = useState<SpaceSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const newButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(
    () =>
      api.listSpaces().then(
        (response) => {
          setSpaces(response.spaces);
          setLoadError(null);
        },
        (error: unknown) => setLoadError(errorMessage(error)),
      ),
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => onDialog?.(dialog !== null), [dialog, onDialog]);

  const needle = search.trim().toLowerCase();
  const shown = spaces?.filter((space) =>
    [space.name, ...space.titles.map((title) => title.title)].some((text) => text.toLowerCase().includes(needle)),
  );
  const selected = dialog && dialog.kind !== 'new' ? spaces?.find((space) => space.id === dialog.spaceId) : undefined;
  const update = (id: string, change: (space: SpaceSummary) => SpaceSummary) =>
    setSpaces((current) => current?.map((space) => (space.id === id ? change(space) : space)) ?? null);
  const close = () => setDialog(null);
  const newSpace = () => setDialog({ kind: 'new' });

  return (
    <SculptedFrame
      canvasLabel="Spaces Library"
      leftRail={<LibraryRail active="spaces" />}
      topBar={
        <TopBar
          onBrandClick={(event) => {
            event.preventDefault();
            navigate('/');
          }}
          center={
            <label className="library-search">
              <SearchIcon size={14} />
              <span className="sr-only">Search spaces</span>
              <input
                type="search"
                placeholder="Search spaces and titles"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          }
          right={
            <>
              <button ref={newButton} type="button" className="btn btn--primary" onClick={newSpace}>
                <PlusIcon size={14} />
                New Space
              </button>
              <button type="button" className="icon-btn library-settings" aria-label="Settings" onClick={() => navigate('/settings')}>
                <SettingsIcon />
              </button>
            </>
          }
        />
      }
    >
      <div className="library">
        <h1 className="sr-only">Spaces Library</h1>

        {loadError ? (
          <div className="library-error">
            <Banner message={loadError} />
            <button
              type="button"
              className="btn"
              onClick={() => {
                setLoadError(null);
                void load();
              }}
            >
              Retry
            </button>
          </div>
        ) : null}

        {!spaces && !loadError ? (
          <div className="library-grid" role="status" aria-label="Loading spaces">
            {[1, 2, 3].map((key) => (
              <div key={key} className="space-card space-card--skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            ))}
          </div>
        ) : null}

        {spaces && spaces.length === 0 ? (
          <section className="library-empty">
            <h2>No spaces yet</h2>
            <p>A space holds one movie, one series or a whole franchise, and remembers how far you have watched.</p>
            <button type="button" className="btn btn--primary" onClick={newSpace}>
              <PlusIcon size={14} />
              New Space
            </button>
          </section>
        ) : null}

        {shown && shown.length > 0 ? (
          <div className="library-grid">
            {shown.map((space) => (
              <SpaceCard key={space.id} space={space} onAction={(kind) => setDialog({ kind, spaceId: space.id })} />
            ))}
          </div>
        ) : null}

        {spaces?.length && shown?.length === 0 ? (
          <p className="library-none" role="status">
            No space matches “{search.trim()}”.
          </p>
        ) : null}
      </div>

      {dialog?.kind === 'new' ? (
        <NewSpaceModal
          api={api}
          search={titleSearch}
          onClose={close}
          onCreated={(id) => navigate(`/spaces/${encodeURIComponent(id)}`)}
        />
      ) : null}
      {selected && dialog?.kind === 'titles' ? (
        <ManageTitlesModal
          api={api}
          space={selected}
          onChange={(next) => update(next.id, () => next)}
          onClose={() => {
            close();
            // Counts and order in the library depend on the titles.
            void load();
          }}
        />
      ) : null}
      {selected && dialog?.kind === 'rename' ? (
        <RenameSpaceModal
          api={api}
          space={selected}
          onClose={close}
          onRenamed={(name) => update(selected.id, (space) => ({ ...space, name }))}
        />
      ) : null}
      {selected && dialog?.kind === 'delete' ? (
        <DeleteSpaceModal
          api={api}
          space={selected}
          onClose={close}
          onDeleted={() => {
            setSpaces((current) => current?.filter((space) => space.id !== selected.id) ?? null);
            close();
            // The card that opened the dialog is gone.
            requestAnimationFrame(() => newButton.current?.focus());
          }}
        />
      ) : null}
    </SculptedFrame>
  );
}
