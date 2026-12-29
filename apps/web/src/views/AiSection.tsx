import { useCallback, useEffect, useState } from 'react';
import { AiProviderIdSchema, type AiProviderId, type KeyStatus } from '@subtext/shared';
import type { Api } from '../api/client';
import { Banner } from '../components/Banner';
import { KeyConfigRow } from '../components/KeyConfigRow';
import { errorMessage } from '../lib/useAction';

const PROVIDERS: Record<AiProviderId, { label: string; keyPage: string }> = {
  anthropic: { label: 'Anthropic (Claude)', keyPage: 'https://platform.claude.com/settings/keys' },
  openai: { label: 'OpenAI (ChatGPT)', keyPage: 'https://platform.openai.com/api-keys' },
  google: { label: 'Google (Gemini)', keyPage: 'https://aistudio.google.com/api-keys' },
};

export function AiSection({ api }: { api: Api }) {
  const [keys, setKeys] = useState<KeyStatus[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.listKeys().then(
        (list) => {
          setKeys(list.keys);
          setLoadError(null);
        },
        (error: unknown) => setLoadError(errorMessage(error)),
      ),
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function change(status: KeyStatus) {
    setKeys((current) => current?.map((key) => (key.provider === status.provider ? status : key)) ?? null);
    // The default can have moved to or from another row.
    void load();
  }

  return (
    <section className="settings-section" aria-labelledby="ai-heading">
      <h2 id="ai-heading">AI Providers</h2>
      <div className="settings-row settings-intro">
        <p>
          Research and questions run on your own key, and its provider bills you for them. With more than one key, the
          default provider is the one that is asked.
        </p>
        {loadError ? (
          <div className="settings-load-error">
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
      </div>
      {AiProviderIdSchema.options.map((provider) => {
        const status = keys?.find((key) => key.provider === provider);
        if (!status && loadError) return null;
        return (
          <div key={provider} className="settings-row">
            {status ? (
              <KeyConfigRow api={api} {...PROVIDERS[provider]} status={status} onChange={change} />
            ) : (
              <div className="settings-skeleton settings-skeleton--ai" role="status" aria-label="Loading keys" />
            )}
          </div>
        );
      })}
    </section>
  );
}
