import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../api/useApi';
import { Banner } from '../components/Banner';
import { errorMessage } from '../lib/useAction';

/** Stands in until the canvas of slice 2.8. */
export function SpaceView({ spaceId }: { spaceId: string }) {
  const api = useApi();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.getSpace(spaceId).then(
        (response) => setName(response.space.name),
        (cause: unknown) => setError(errorMessage(cause)),
      ),
    [api, spaceId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="workspace-stage">
      <section className="workspace-card">
        {name !== null ? (
          <>
            <h1 className="workspace-title">{name}</h1>
            <p className="workspace-copy">This space is saved. Its canvas is not built yet and comes next.</p>
          </>
        ) : error ? (
          <>
            <Banner message={error} />
            <button
              type="button"
              className="btn"
              onClick={() => {
                setError(null);
                void load();
              }}
            >
              Retry
            </button>
          </>
        ) : (
          <p className="workspace-copy" role="status">
            Loading space...
          </p>
        )}
      </section>
    </div>
  );
}
