import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CreateMcpTokenRequestSchema, type McpToken } from '@subtext/shared';
import type { Api } from '../api/client';
import { Banner } from '../components/Banner';
import { Modal } from '../components/Modal';
import { errorMessage, useAction } from '../lib/useAction';
import './McpSection.css';

const ENDPOINT = `${window.location.origin}/mcp`;
const STARTER_PROMPT = 'Research <title> up to <progress> and fill my Subtext space.';

const day = (date: string) =>
  new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function CopyBox({ label, text }: { label: string; text: string }) {
  const code = useRef<HTMLPreElement>(null);
  const [done, setDone] = useState({ text: '', result: '' });

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone({ text, result: 'Copied' });
    } catch {
      // Not allowed here: select it, so that the user can copy it by hand.
      window.getSelection()?.selectAllChildren(code.current!);
      setDone({ text, result: 'Selected' });
    }
  }

  return (
    <div className="mcp-copy">
      <pre ref={code} tabIndex={0} role="group" aria-label={label}>
        {text}
      </pre>
      <button type="button" className="btn" aria-label={`Copy ${label}`} onClick={() => void copy()}>
        <span aria-live="polite">{done.text === text ? done.result : 'Copy'}</span>
      </button>
    </div>
  );
}

function RevokeTokenModal({
  api,
  token,
  onClose,
  onRevoked,
}: {
  api: Api;
  token: McpToken;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const { busy, error, run } = useAction();

  return (
    <Modal title="Revoke token" onClose={onClose} busy={busy}>
      <div className="form">
        <p className="form-text">
          Revoke “{token.label}”? The app that uses it loses access at once. Notes it has saved stay.
        </p>
        {error ? <Banner message={error} /> : null}
        <div className="form-actions">
          <button type="button" className="btn" disabled={busy} data-autofocus onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.revokeMcpToken(token.id);
                onRevoked();
              })
            }
          >
            {busy ? 'Revoking...' : 'Revoke token'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Client({ name, children }: { name: string; children: ReactNode }) {
  return (
    <details className="mcp-client">
      <summary>{name}</summary>
      <div className="mcp-client-steps">{children}</div>
    </details>
  );
}

/** The commands hold the new token as long as it is shown, so that one copy is enough. */
function ClientSetup({ secret }: { secret: string }) {
  return (
    <div className="settings-row mcp-row">
      <h3>Connect your AI</h3>
      <p>Create a token first. While it is shown above, the commands below already hold it.</p>
      <div>
        <Client name="Claude (web, desktop and phone)">
          <ol>
            <li>On claude.ai or in the desktop app, open Settings, then Connectors.</li>
            <li>Choose Add custom connector and enter the server address from above.</li>
            <li>
              As sign-in method choose API key, paste the token and send it as “Authorization: Bearer”. If your
              version has no API key option, choose No sign-in and add a request header named “Authorization” with this value:
              <CopyBox label="header value for Claude" text={`Bearer ${secret}`} />
            </li>
            <li>The connector then works in the phone app too.</li>
          </ol>
        </Client>
        <Client name="Claude Code">
          <p>Run this in a terminal:</p>
          <CopyBox
            label="command for Claude Code"
            text={`claude mcp add --transport http --scope user subtext ${ENDPOINT} --header "Authorization: Bearer ${secret}"`}
          />
        </Client>
        <Client name="Codex CLI">
          <p>
            Add this to <code>~/.codex/config.toml</code>:
          </p>
          <CopyBox
            label="settings for Codex CLI"
            text={`[mcp_servers.subtext]\nurl = "${ENDPOINT}"\nhttp_headers = { "Authorization" = "Bearer ${secret}" }`}
          />
        </Client>
        <Client name="Gemini CLI">
          <p>Run this in a terminal:</p>
          <CopyBox
            label="command for Gemini CLI"
            text={`gemini mcp add --transport http --scope user --header "Authorization: Bearer ${secret}" subtext ${ENDPOINT}`}
          />
        </Client>
      </div>
    </div>
  );
}

export function McpSection({ api }: { api: Api }) {
  const labelId = useId();
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<{ id: string; secret: string } | null>(null);
  const [revoking, setRevoking] = useState<McpToken | null>(null);
  const { busy, error, setError, run } = useAction();

  const load = useCallback(
    () =>
      api.listMcpTokens().then(
        (response) => {
          setTokens(response.tokens);
          setLoadError(null);
        },
        (cause: unknown) => setLoadError(errorMessage(cause)),
      ),
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const request = CreateMcpTokenRequestSchema.safeParse({ label });
    if (!request.success) return setError(request.error.issues[0]!.message);
    void run(async () => {
      const { token, secret } = await api.createMcpToken(request.data);
      setCreated({ id: token.id, secret });
      setLabel('');
      await load();
    });
  }

  return (
    <section className="settings-section" aria-labelledby="mcp-heading">
      <h2 id="mcp-heading">MCP Server</h2>

      <div className="settings-row mcp-row">
        <h3>Server address</h3>
        <p>Lets your own AI app research a title and save its notes in your spaces.</p>
        <CopyBox label="server address" text={ENDPOINT} />
      </div>

      <div className="settings-row mcp-row">
        <h3>Access tokens</h3>
        <form className="mcp-create" onSubmit={submit} noValidate>
          <div className="auth-field">
            <label className="auth-label" htmlFor={labelId}>
              Token name
            </label>
            <input
              id={labelId}
              className="auth-input"
              value={label}
              maxLength={100}
              autoComplete="off"
              placeholder="Claude on my laptop"
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? 'Creating...' : 'Create token'}
          </button>
        </form>
        {error ? <Banner message={error} /> : null}

        {created ? (
          <div className="mcp-secret" role="status">
            <strong>Copy this token now. It is not shown again.</strong>
            <p>Whoever has it can read and change your spaces.</p>
            <CopyBox label="new token" text={created.secret} />
          </div>
        ) : null}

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

        {tokens?.length ? (
          <table className="mcp-tokens">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Token</th>
                <th scope="col">Created</th>
                <th scope="col">Last used</th>
                <td />
              </tr>
            </thead>
            <tbody>
              {tokens.map((token) => (
                <tr key={token.id}>
                  <th scope="row">{token.label}</th>
                  <td data-label="Token">
                    <code>{token.prefix}...</code>
                  </td>
                  <td data-label="Created">{day(token.createdAt)}</td>
                  <td data-label="Last used">{token.lastUsedAt ? day(token.lastUsedAt) : 'Never'}</td>
                  <td>
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Revoke ${token.label}`}
                      onClick={() => setRevoking(token)}
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tokens ? (
          <p>No MCP tokens created yet</p>
        ) : loadError ? null : (
          <div className="mcp-skeleton" role="status" aria-label="Loading tokens">
            <div />
            <div />
          </div>
        )}
      </div>

      <ClientSetup secret={created?.secret ?? 'stx_YOUR_TOKEN'} />

      <div className="settings-row mcp-row">
        <h3>Starter prompt</h3>
        <p>Put in the title and how far you have watched, for example “Severance” and “S1E4”.</p>
        <CopyBox label="starter prompt" text={STARTER_PROMPT} />
      </div>

      {revoking ? (
        <RevokeTokenModal
          api={api}
          token={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={() => {
            setTokens((all) => all?.filter(({ id }) => id !== revoking.id) ?? null);
            if (created?.id === revoking.id) setCreated(null);
            setRevoking(null);
          }}
        />
      ) : null}
    </section>
  );
}
