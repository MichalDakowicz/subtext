import { useId, useRef, useState, type FormEvent } from 'react';
import { SaveKeyRequestSchema, type KeyStatus } from '@subtext/shared';
import type { Api } from '../api/client';
import { useAction } from '../lib/useAction';
import { Banner } from './Banner';
import './KeyConfigRow.css';

export interface KeyConfigRowProps {
  api: Api;
  /** What the key is called, for example "TMDB key". */
  label: string;
  status: KeyStatus;
  onChange: (status: KeyStatus) => void;
}

export function KeyConfigRow({ api, label, status, onChange }: KeyConfigRowProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();
  const stored = status.configured || status.unreadable;

  function start(action: () => Promise<string>) {
    setDone(null);
    void run(async () => setDone(await action()));
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const checked = SaveKeyRequestSchema.safeParse({ key });
    if (!checked.success) {
      setDone(null);
      return setError(checked.error.issues[0]!.message);
    }
    start(async () => {
      onChange((await api.saveKey(status.provider, checked.data)).key);
      setKey('');
      return 'Key saved.';
    });
  }

  const test = () =>
    start(async () => {
      await api.testKey(status.provider);
      return 'The key works.';
    });

  const remove = () =>
    start(async () => {
      await api.deleteKey(status.provider);
      onChange({ ...status, configured: false, unreadable: false, keyHint: null, defaultModel: null, isActive: false });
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
          autoComplete="off"
          aria-describedby={`${id}-status`}
          placeholder={status.configured ? 'Paste a new key to replace it' : undefined}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <button type="submit" className="btn btn--primary" disabled={busy || !key.trim()}>
          Save key
        </button>
      </div>
      {status.unreadable ? (
        <p className="form-text">The server cannot open the stored key any more. Paste it again to go on using it.</p>
      ) : null}
      {error ? <Banner message={error} /> : null}
      {done ? <Banner kind="success" message={done} /> : null}
      {stored ? (
        <div className="key-row-actions">
          {status.configured ? (
            // It tests the stored key, not the one in the field.
            <button type="button" className="btn" disabled={busy || key.trim() !== ''} onClick={test}>
              Test key
            </button>
          ) : null}
          <button type="button" className="btn" disabled={busy} onClick={remove}>
            Remove
          </button>
        </div>
      ) : null}
    </form>
  );
}
