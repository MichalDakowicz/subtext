import { useId, useRef, useState, type FormEvent } from 'react';
import {
  CURATED_MODELS,
  recommendedModel,
  SaveKeyRequestSchema,
  type AiProviderId,
  type KeyStatus,
  type SaveKeyRequest,
} from '@subtext/shared';
import type { Api } from '../api/client';
import { useAction } from '../lib/useAction';
import { Banner } from './Banner';
import './KeyConfigRow.css';

export interface KeyConfigRowProps {
  api: Api;
  /** What the key is called, for example "TMDB key". */
  label: string;
  /** Where the user makes a key. */
  keyPage?: string;
  /** An AI provider also gets a model and the choice of the default. */
  status: KeyStatus;
  onChange: (status: KeyStatus) => void;
}

const OWN_MODEL = 'own';

function savedModel(provider: AiProviderId, { defaultModel }: KeyStatus) {
  const id = defaultModel ?? recommendedModel(provider);
  return { id, own: !CURATED_MODELS[provider].some((model) => model.id === id) };
}

export function KeyConfigRow({ api, label, keyPage, status, onChange }: KeyConfigRowProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState('');
  /** Null until the user changes the model. */
  const [draft, setDraft] = useState<{ id: string; own: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();
  const stored = status.configured || status.unreadable;
  const ai = status.provider === 'tmdb' ? null : status.provider;
  const saved = ai && savedModel(ai, status);
  const model = draft ?? saved;
  const modelChanged = model?.id !== saved?.id;
  const keyEntered = key.trim() !== '';

  function start(action: () => Promise<string>) {
    setDone(null);
    void run(async () => setDone(await action()));
  }

  function refuse(message: string) {
    setDone(null);
    setError(message);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const newModel = modelChanged ? { model: model?.id } : {};
    if (keyEntered) {
      const checked = SaveKeyRequestSchema.safeParse({ key, ...newModel });
      if (!checked.success) return refuse(checked.error.issues[0]!.message);
      return start(() => store(checked.data));
    }
    const checked = SaveKeyRequestSchema.shape.model.safeParse(newModel.model);
    if (!checked.success) return refuse(checked.error.issues[0]!.message);
    start(async () => {
      onChange((await api.updateAiKey(ai!, { model: checked.data })).key);
      setDraft(null);
      return 'Model saved.';
    });
  }

  async function store(body: SaveKeyRequest) {
    onChange((await api.saveKey(status.provider, body)).key);
    setKey('');
    setDraft(null);
    return 'Key saved.';
  }

  const test = () =>
    start(async () => {
      await api.testKey(status.provider);
      return ai ? 'The key works with this model. This does not check your credit.' : 'The key works.';
    });

  function makeDefault() {
    setDone(null);
    void run(async () => onChange((await api.updateAiKey(ai!, { isActive: true })).key));
  }

  const remove = () =>
    start(async () => {
      await api.deleteKey(status.provider);
      onChange({ ...status, configured: false, unreadable: false, keyHint: null, defaultModel: null, isActive: false });
      setDraft(null);
      // The button that was pressed is gone.
      input.current?.focus();
      return 'Key removed.';
    });

  return (
    <form className="form key-row" onSubmit={save} noValidate>
      <div className="key-row-head">
        <label className="auth-label" htmlFor={id}>
          {label}
        </label>
        <span id={`${id}-status`} className={`key-status key-status--${status.configured ? 'ok' : stored ? 'error' : 'none'}`}>
          {status.configured ? (
            <>
              Saved <span className="mono">...{status.keyHint}</span>
            </>
          ) : stored ? (
            'Enter it again'
          ) : (
            'Not configured'
          )}
        </span>
      </div>
      <div className="key-row-entry">
        <input
          ref={input}
          id={id}
          type="password"
          className="auth-input auth-input--mono"
          // "off" is ignored for passwords: the browser would fill in or save the key as one of this site.
          autoComplete="new-password"
          aria-describedby={`${id}-status`}
          placeholder={status.configured ? 'Paste a new key to replace it' : ai ? 'API key' : undefined}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        {ai ? null : (
          <button type="submit" className="btn btn--primary" disabled={busy || !keyEntered}>
            Save key
          </button>
        )}
      </div>
      {ai && model ? (
        <div className="key-row-entry">
          <select
            className="auth-input"
            aria-label={`Model for ${label}`}
            value={model.own ? OWN_MODEL : model.id}
            onChange={({ target }) =>
              setDraft(target.value === OWN_MODEL ? { id: '', own: true } : { id: target.value, own: false })
            }
          >
            {CURATED_MODELS[ai].map((curated) => (
              <option key={curated.id} value={curated.id}>
                {curated.label}
                {curated.recommended ? ' (recommended)' : ''}
              </option>
            ))}
            <option value={OWN_MODEL}>Own model ID</option>
          </select>
          {model.own ? (
            <input
              className="auth-input auth-input--mono"
              aria-label={`Own model ID for ${label}`}
              placeholder="Model ID"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={model.id}
              onChange={(event) => setDraft({ id: event.target.value, own: true })}
            />
          ) : null}
          <button type="submit" className="btn btn--primary" disabled={busy || !(keyEntered || (stored && modelChanged))}>
            Save
          </button>
        </div>
      ) : null}
      {status.unreadable ? (
        <p className="form-text">The server cannot open the stored key any more. Paste it again to go on using it.</p>
      ) : null}
      {keyPage && !stored ? (
        <p className="form-text">
          Make a key on the{' '}
          <a href={keyPage} target="_blank" rel="noreferrer">
            key page of {label}
          </a>
          .
        </p>
      ) : null}
      {error ? <Banner message={error} /> : null}
      {done ? <Banner kind="success" message={done} /> : null}
      {stored ? (
        <div className="key-row-actions">
          {status.configured ? (
            // It tests what is stored, not what is in the fields.
            <button type="button" className="btn" disabled={busy || keyEntered || modelChanged} onClick={test}>
              {ai ? 'Test connection' : 'Test key'}
            </button>
          ) : null}
          <button type="button" className="btn" disabled={busy} onClick={remove}>
            Remove
          </button>
          {ai ? (
            <label className="key-row-default">
              <input
                type="radio"
                name="default-provider"
                aria-label={`Default provider: ${label}`}
                checked={status.isActive}
                disabled={busy || !status.configured}
                onChange={makeDefault}
              />
              Default provider
            </label>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
