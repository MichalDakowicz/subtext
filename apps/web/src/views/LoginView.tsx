import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircleIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  RefreshIcon,
} from '../components/Icons';
import { SculptedFrame } from '../components/SculptedFrame';
import { Wordmark } from '../components/TopBar';
import { useAuth } from '../lib/auth-context';
import './LoginView.css';

type AuthMode = 'signin' | 'signup' | 'reset';

const SUBMIT_LABELS: Record<AuthMode, { idle: string; busy: string }> = {
  signin: { idle: 'Sign in', busy: 'Signing in...' },
  signup: { idle: 'Create account', busy: 'Creating account...' },
  reset: { idle: 'Send reset link', busy: 'Sending reset...' },
};

function StatusBanner({ kind, message }: { kind: 'error' | 'success'; message: string }) {
  return (
    <div
      className={`auth-banner auth-banner--${kind}`}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-live={kind === 'success' ? 'polite' : undefined}
    >
      <span className="auth-banner-icon">
        {kind === 'error' ? <AlertCircleIcon size={15} /> : <CheckIcon size={15} />}
      </span>
      <span>{message}</span>
    </div>
  );
}

export function LoginView() {
  const { config, loading, error: configError, retryConfig, signIn, register, requestPasswordReset } =
    useAuth();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const emailId = useId();
  const passwordId = useId();
  const inviteId = useId();

  const registrationMode = config?.registrationMode ?? 'closed';
  const canSignUp = registrationMode === 'invite' || registrationMode === 'open';
  const effectiveMode: AuthMode = mode === 'signup' && !canSignUp ? 'signin' : mode;

  useEffect(() => {
    if (!loading && config && !configError) {
      emailInputRef.current?.focus();
    }
  }, [config, configError, loading]);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setFormError(null);
    setResetNotice(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setResetNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setFormError('Enter your email address.');
      return;
    }

    if (effectiveMode === 'reset') {
      setSubmitting(true);
      const result = await requestPasswordReset(trimmedEmail);
      setSubmitting(false);
      if (!result.ok) {
        setFormError(result.error ?? 'Could not request a password reset.');
        return;
      }
      setResetNotice(result.message ?? 'Password reset instructions processed.');
      return;
    }

    if (!password) {
      setFormError('Enter your password.');
      return;
    }

    if (effectiveMode === 'signup' && registrationMode === 'invite' && !inviteCode.trim()) {
      setFormError('Enter your invite code to create an account.');
      return;
    }

    setSubmitting(true);
    const result =
      effectiveMode === 'signup'
        ? await register(trimmedEmail, password, inviteCode)
        : await signIn(trimmedEmail, password);
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error ?? 'Authentication failed. Check your details and try again.');
    }
  }

  return (
    <SculptedFrame canvasLabel="Sign in to Subtext">
      <div className="login-stage">
        <section className="auth-card" aria-label="Account authentication">
          <div className="auth-header">
            <Wordmark size="lg" />
            <p className="auth-subtitle">
              Spoiler-gated notes for film, series, and franchises.
            </p>
          </div>

          {loading ? (
            <div className="auth-loading" role="status" aria-live="polite">
              <span className="auth-spinner auth-spinner--light" aria-hidden="true" />
              <span>Loading instance configuration...</span>
            </div>
          ) : configError ? (
            <>
              <StatusBanner kind="error" message={configError} />
              <button type="button" className="auth-submit" onClick={() => void retryConfig()}>
                <RefreshIcon size={14} />
                <span>Retry connection</span>
              </button>
            </>
          ) : (
            <>
              {canSignUp && effectiveMode !== 'reset' ? (
                <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
                  {(['signin', 'signup'] as const).map((tabMode) => (
                    <button
                      key={tabMode}
                      type="button"
                      role="tab"
                      aria-selected={effectiveMode === tabMode}
                      className={`auth-tab${effectiveMode === tabMode ? ' auth-tab--active' : ''}`}
                      disabled={submitting}
                      onClick={() => switchMode(tabMode)}
                    >
                      {tabMode === 'signin' ? 'Sign in' : 'Create account'}
                    </button>
                  ))}
                </div>
              ) : null}

              {effectiveMode === 'reset' ? (
                <p className="auth-reset-intro">
                  Enter the email address for your account to request a password reset link.
                </p>
              ) : null}

              {formError ? <StatusBanner kind="error" message={formError} /> : null}
              {resetNotice ? <StatusBanner kind="success" message={resetNotice} /> : null}

              <form className="auth-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
                <div className="auth-field">
                  <label htmlFor={emailId} className="auth-label">
                    Email
                  </label>
                  <input
                    ref={emailInputRef}
                    id={emailId}
                    name="email"
                    type="email"
                    className="auth-input"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    disabled={submitting}
                    aria-invalid={Boolean(formError)}
                    required
                  />
                </div>

                {effectiveMode !== 'reset' ? (
                  <div className="auth-field">
                    <div className="auth-label-row">
                      <label htmlFor={passwordId} className="auth-label">
                        Password
                      </label>
                      {effectiveMode === 'signin' ? (
                        <button
                          type="button"
                          className="auth-link-btn"
                          disabled={submitting}
                          onClick={() => switchMode('reset')}
                        >
                          Forgot password?
                        </button>
                      ) : null}
                    </div>
                    <div className="auth-input-wrap">
                      <input
                        id={passwordId}
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        className="auth-input auth-input--with-toggle"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder={effectiveMode === 'signup' ? 'At least 8 characters' : 'Enter password'}
                        autoComplete={effectiveMode === 'signup' ? 'new-password' : 'current-password'}
                        disabled={submitting}
                        required
                      />
                      <button
                        type="button"
                        className="auth-password-toggle"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        disabled={submitting}
                        onClick={() => setShowPassword((current) => !current)}
                      >
                        {showPassword ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
                      </button>
                    </div>
                  </div>
                ) : null}

                {effectiveMode === 'signup' && registrationMode === 'invite' ? (
                  <div className="auth-field">
                    <label htmlFor={inviteId} className="auth-label">
                      Invite code
                    </label>
                    <input
                      id={inviteId}
                      name="inviteCode"
                      type="text"
                      className="auth-input auth-input--mono"
                      value={inviteCode}
                      onChange={(event) => setInviteCode(event.target.value)}
                      placeholder="Enter invite code"
                      autoComplete="one-time-code"
                      disabled={submitting}
                      required
                    />
                    <p className="auth-field-hint">Required by this private Subtext instance.</p>
                  </div>
                ) : null}

                <button type="submit" className="auth-submit" disabled={submitting}>
                  {submitting ? <span className="auth-spinner" aria-hidden="true" /> : null}
                  <span>
                    {submitting
                      ? SUBMIT_LABELS[effectiveMode].busy
                      : SUBMIT_LABELS[effectiveMode].idle}
                  </span>
                </button>

                {effectiveMode === 'reset' ? (
                  <button
                    type="button"
                    className="auth-secondary-btn"
                    disabled={submitting}
                    onClick={() => switchMode('signin')}
                  >
                    Back to sign in
                  </button>
                ) : null}
              </form>
            </>
          )}
        </section>

        <footer className="auth-footer">
          <span className="auth-footer-dot" aria-hidden="true" />
          <span>Private instance · Spoiler-safe spaces</span>
        </footer>
      </div>
    </SculptedFrame>
  );
}
