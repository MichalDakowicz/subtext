import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError } from '../api/client';
import { useApi } from '../api/useApi';
import { Banner } from '../components/Banner';
import { useRouter } from '../lib/router-context';
import { errorMessage } from '../lib/useAction';

/** Stands in until the canvas of slice 2.8. */
export function SpaceView({ spaceId }: { spaceId: string }) {
  const api = useApi();
  const { navigate } = useRouter();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; gone: boolean } | null>(null);

  const load = useCallback(
    () =>
      api.getSpace(spaceId).then(
        (response) => setName(response.space.name),
        (cause: unknown) =>
          setError({ message: errorMessage(cause), gone: cause instanceof ApiRequestError && cause.status === 404 }),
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
            <p className="workspace-copy">This space is saved.</p>
          </>
        ) : error ? (
          <>
            <Banner message={error.message} />
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (error.gone) {
                  navigate('/');
                  return;
                }
                setError(null);
                void load();
              }}
            >
              {error.gone ? 'Back to Spaces' : 'Retry'}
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
