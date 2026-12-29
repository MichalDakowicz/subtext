import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { RegisterRequestSchema, type KeyStatus } from '@subtext/shared';
import { useApi } from '../api/useApi';
import { Banner } from '../components/Banner';
import { LogOutIcon } from '../components/Icons';
import { KeyConfigRow } from '../components/KeyConfigRow';
import { LibraryRail } from '../components/LibraryRail';
import { Modal } from '../components/Modal';
import { SculptedFrame } from '../components/SculptedFrame';
import { TmdbNotice } from '../components/TmdbNotice';
import { TopBar } from '../components/TopBar';
import { useAuth } from '../lib/auth-context';
import { useRouter } from '../lib/router-context';
import { errorMessage, useAction } from '../lib/useAction';
import { AiSection } from './AiSection';
import { McpSection } from './McpSection';
import './SettingsView.css';

function TmdbSection() {
  const api = useApi();
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.listKeys().then(
        ({ keys }) => {
          setStatus(keys.find((key) => key.provider === 'tmdb') ?? null);
          setLoadError(null);
        },
        (error: unknown) => setLoadError(errorMessage(error)),
      ),
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="settings-section" aria-labelledby="tmdb-heading">
      <h2 id="tmdb-heading">TMDB Integration</h2>
      <div className="settings-row settings-intro">
        <p>
          Finds titles with their seasons and episodes. Takes the API key or the read access token from the{' '}
          <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">
            API page of your TMDB account
          </a>
          .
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
        {status ? (
          <KeyConfigRow api={api} label="TMDB key" status={status} onChange={setStatus} />
        ) : loadError ? null : (
          <div className="settings-skeleton" role="status" aria-label="Loading keys" />
        )}
      </div>
      <div className="settings-row">
        <TmdbNotice />
      </div>
    </section>
  );
}

function PasswordForm() {
  const { changePassword } = useAuth();
  const id = useId();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [changed, setChanged] = useState(false);
  const { busy, error, setError, run } = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    setChanged(false);
    const checked = RegisterRequestSchema.shape.password.safeParse(password);
    if (!checked.success) return setError(checked.error.issues[0]!.message);
    if (password !== repeat) return setError('The two passwords are not the same.');
    void run(async () => {
      const result = await changePassword(password);
      if (!result.ok) throw new Error(result.error);
      setPassword('');
      setRepeat('');
      setChanged(true);
    });
  }

  return (
    <form className="form settings-row" onSubmit={submit} noValidate>
      <h3>Change password</h3>
      {(
        [
          ['new', 'New password', password, setPassword],
          ['repeat', 'Repeat new password', repeat, setRepeat],
        ] as const
      ).map(([key, label, value, setValue]) => (
        <div key={key} className="auth-field">
          <label className="auth-label" htmlFor={`${id}-${key}`}>
            {label}
          </label>
          <input
            id={`${id}-${key}`}
            type="password"
            className="auth-input"
            autoComplete="new-password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
      ))}
      {error ? <Banner message={error} /> : null}
      {changed ? <Banner kind="success" message="Password changed." /> : null}
      <div>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? 'Saving...' : 'Change password'}
        </button>
      </div>
    </form>
  );
}

function DeleteAccountModal({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const { signOut } = useAuth();
  const { navigate } = useRouter();
  const inputId = useId();
  const [confirmation, setConfirmation] = useState('');
  const { busy, error, run } = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (confirmation !== 'DELETE') return;
    void run(async () => {
      await api.deleteAccount();
      await signOut();
      navigate('/login', { replace: true });
    });
  }

  return (
    <Modal title="Delete account" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <p className="form-text">
          This removes your account with all spaces, stored keys and access tokens. It cannot be undone.
        </p>
        <div className="auth-field">
          <label className="auth-label" htmlFor={inputId}>
            Type DELETE to confirm
          </label>
          <input
            id={inputId}
            className="auth-input auth-input--mono"
            autoComplete="off"
            data-autofocus
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        {error ? <Banner message={error} /> : null}
        <div className="form-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--danger" disabled={busy || confirmation !== 'DELETE'}>
            {busy ? 'Deleting...' : 'Delete account'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function SettingsView() {
  const api = useApi();
  const { user, signOut } = useAuth();
  const { navigate } = useRouter();
  const [deleting, setDeleting] = useState(false);

  function goTo(path: string) {
    return (event: { preventDefault: () => void }) => {
      event.preventDefault();
      navigate(path);
    };
  }

  return (
    <SculptedFrame
      canvasLabel="Settings"
      leftRail={<LibraryRail active="settings" />}
      topBar={
        <TopBar
          onBrandClick={goTo('/')}
          right={
            <a className="btn" href="/" onClick={goTo('/')}>
              Back to Spaces
            </a>
          }
        />
      }
    >
      <div className="settings">
        <h1>Settings</h1>
        <AiSection api={api} />
        <TmdbSection />
        <McpSection api={api} />
        <section className="settings-section" aria-labelledby="account-heading">
          <h2 id="account-heading">Account &amp; Credits</h2>

          <div className="settings-row settings-identity">
            <div>
              <span>Signed in as</span>
              <strong>{user?.email}</strong>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => void signOut().then(() => navigate('/login', { replace: true }))}
            >
              <LogOutIcon size={14} />
              Sign out
            </button>
          </div>

          <PasswordForm />

          <div className="settings-row settings-identity">
            <div>
              <h3>Delete account</h3>
              <span>Removes your account and everything in it.</span>
            </div>
            <button type="button" className="btn btn--danger" onClick={() => setDeleting(true)}>
              Delete account
            </button>
          </div>

          <div className="settings-row settings-credits">
            <h3>Source credits</h3>
            <TmdbNotice />
            <p>Episode information from TVmaze and from Wikipedia, licensed CC BY-SA 4.0.</p>
          </div>
        </section>
      </div>
      {deleting ? <DeleteAccountModal onClose={() => setDeleting(false)} /> : null}
    </SculptedFrame>
  );
}
