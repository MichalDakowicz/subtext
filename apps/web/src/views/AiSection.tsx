import { useCallback, useEffect, useRef, useState } from 'react';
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

  const newest = useRef(0);

  const load = useCallback(() => {
    const own = ++newest.current;
    // An answer from before the last change shows what was, not what is.
    const ifNewest = (show: () => void) => {
      if (own === newest.current) show();
    };
    return api.listKeys().then(
      (list) =>
        ifNewest(() => {
          setKeys(list.keys);
          setLoadError(null);
        }),
      (error: unknown) => ifNewest(() => setLoadError(errorMessage(error))),
    );
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  function change(status: KeyStatus) {
    // The buttons are in separate forms, so the browser does not clear the others.
    const others = status.isActive ? { isActive: false } : {};
    setKeys((current) => current?.map((key) => (key.provider === status.provider ? status : { ...key, ...others })) ?? null);
    // After a removal the default moves to another row.
    void load();
  }

  return (
    <section className="settings-section" aria-labelledby="ai-heading">
      <h2 id="ai-heading">AI Providers</h2>
      <div className="settings-row settings-intro">
        <p>
          Research and questions run on your own key, and its provider bills you for them. With more than one key, the
          default provider is the one that is asked. Your questions and notes go to that provider, and its web searches can
          cost extra.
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
