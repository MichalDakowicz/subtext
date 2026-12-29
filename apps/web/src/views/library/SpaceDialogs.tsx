import { useId, useState, type FormEvent } from 'react';
import { UpdateSpaceRequestSchema, type SpaceSummary } from '@subtext/shared';
import type { Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { Modal } from '../../components/Modal';
import { useAction } from '../../lib/useAction';

interface DialogProps {
  api: Api;
  space: SpaceSummary;
  onClose: () => void;
}

export function RenameSpaceModal({ api, space, onClose, onRenamed }: DialogProps & { onRenamed: (name: string) => void }) {
  const nameId = useId();
  const [name, setName] = useState(space.name);
  const { busy, error, setError, run } = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    const request = UpdateSpaceRequestSchema.safeParse({ name });
    if (!request.success) return setError(request.error.issues[0]!.message);
    void run(async () => {
      const response = await api.updateSpace(space.id, request.data);
      onRenamed(response.space.name);
      onClose();
    });
  }

  return (
    <Modal title="Rename space" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="auth-field">
          <label className="auth-label" htmlFor={nameId}>
            Space name
          </label>
          <input
            id={nameId}
            className="auth-input"
            value={name}
            maxLength={200}
            autoComplete="off"
            data-autofocus
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {error ? <Banner message={error} /> : null}
        <div className="form-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? 'Saving...' : 'Save name'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function DeleteSpaceModal({ api, space, onClose, onDeleted }: DialogProps & { onDeleted: () => void }) {
  const { busy, error, run } = useAction();

  return (
    <Modal title="Delete space" onClose={onClose} busy={busy}>
      <div className="form">
        <p className="form-text">
          Delete “{space.name}” with its titles, progress and everything recorded in it? This cannot be undone.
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
                await api.deleteSpace(space.id);
                onDeleted();
              })
            }
          >
            {busy ? 'Deleting...' : 'Delete space'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
