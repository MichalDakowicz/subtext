import { useId, useRef, useState, type FormEvent } from 'react';
import type { SetProgressRequest, SpaceTitle, VisibleBeat } from '@subtext/shared';
import { ApiRequestError, type Api } from '../../../api/client';
import { Banner } from '../../../components/Banner';
import type { EditTarget } from '../../../components/canvas/edit-target';
import type { CanvasEntity } from '../../../components/canvas/graph';
import { Modal } from '../../../components/Modal';
import { useEpisodeTag } from '../../../lib/episode-tag';
import { useAction } from '../../../lib/useAction';
import { changedFields, isAhead, markerPlace, places, SCHEMAS, startDraft, toBody, type Draft } from './draft';
import './edit.css';

export interface EditDialogProps {
  target: EditTarget;
  api: Api;
  spaceId: string;
  /** Sends one write in turn with the page's other writes, and loads afterwards. */
  save: <T>(send: () => Promise<T>) => Promise<T>;
  /** In watch order. */
  titles: readonly SpaceTitle[];
  /** The title chosen in the progress control. */
  titleId: string;
  markerOf: (titleId: string) => SetProgressRequest;
  /** The nodes of the graph. */
  entities: readonly CanvasEntity[];
  beats: readonly VisibleBeat[];
  onClose: (deleted?: EditTarget['type']) => void;
}

const NOUN = { note: 'note', fact: 'fact', edge: 'connection', beat: 'beat' };
const DELETES = {
  note: 'Delete this note, with its facts and connections?',
  fact: 'Delete this fact?',
  edge: 'Delete this connection?',
  beat: 'Delete this beat?',
};
// The same whether the record is hidden or gone: which of the two must not be told.
const NOT_SAVED = 'Nothing was saved. Copy your text, close this form and check your progress marker before you try again.';
const NOT_DELETED = 'Nothing was deleted. Close this form and check your progress marker before you try again.';
const HIDDEN_TOO = 'This also removes notes you have not unlocked yet.';

const KINDS = [
  ['character', 'Character'],
  ['faction', 'Faction'],
  ['place', 'Place'],
  ['turning_point', 'Turning point'],
  ['subtext', 'Subtext'],
  ['motif', 'Motif'],
] as const;
const LAYERS = [
  ['on_screen', 'On screen'],
  ['subtext', 'Subtext'],
  ['visual_cue', 'Visual cue'],
] as const;
const CONFIDENCE = [
  ['confirmed', 'Confirmed'],
  ['interpretation', 'Interpretation'],
] as const;

const LABELS: Record<string, string> = {
  name: 'Name',
  subtitle: 'Subtitle',
  actorName: 'Actor',
  department: 'Department',
  content: 'Fact',
  sourceTimestamp: 'Time',
  sourceLabel: 'Source',
  sourceUrl: 'Link',
  fromEntityId: 'From',
  toEntityId: 'To',
  label: 'Relation',
  explanation: 'Explanation',
  title: 'Title',
  summary: 'On screen',
  subtext: 'Subtext',
};

export function EditDialog(props: EditDialogProps) {
  const { target, api, spaceId, save, titles, titleId, markerOf, entities, beats, onClose } = props;
  const id = useId();
  const tag = useEpisodeTag();
  const [initial] = useState<Draft>(() => {
    const title = titles.find((item) => item.id === titleId)!;
    return startDraft(target, title.id, markerPlace(title, markerOf(title.id)));
  });
  const [draft, setDraft] = useState(initial);
  const [step, setStep] = useState<'form' | 'discard' | 'delete' | 'saved'>('form');
  /** The server asks before it takes hidden notes with it. */
  const [confirm, setConfirm] = useState(false);
  const { busy, error, setError, run } = useAction();

  const { type, record } = target;
  const text = (name: string) => draft.text[name] ?? '';
  const set = (name: string, value: string) => {
    setConfirm(false);
    setError(null);
    setDraft((now) => ({
      ...now,
      text: {
        ...now.text,
        [name]: value,
        // Another title has other episodes.
        ...(name === 'titleId'
          ? { at: markerPlace(titles.find((title) => title.id === value)!, markerOf(value)) }
          : {}),
      },
    }));
  };
  const isDirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const title = titles.find((item) => item.id === text('titleId'));
  // Not for a place nobody picked here: the marker may have moved back under the form, and then nothing gets saved.
  const picked = text('at') !== initial.text.at || text('titleId') !== initial.text.titleId;
  const ahead =
    title !== undefined && (picked || (type === 'note' && !record)) && isAhead(title, markerOf(title.id), text('at'));
  const nameOf = (entityId: string) => entities.find((entity) => entity.id === entityId)?.name ?? '';

  /** Where the typing was when a question came up over the form. */
  const from = useRef<HTMLElement | null>(null);

  function backToForm() {
    setConfirm(false);
    setError(null);
    setStep('form');
    requestAnimationFrame(() => {
      const to = from.current?.isConnected
        ? from.current
        : document.querySelector<HTMLElement>('.modal[open] :is(input, select, textarea)');
      to?.focus();
    });
  }

  function requestClose() {
    if (step === 'discard' || step === 'delete') backToForm();
    else if (step === 'saved' || !isDirty) onClose();
    else {
      from.current = document.activeElement as HTMLElement | null;
      setStep('discard');
    }
  }

  /** A 409 that asks comes back as the question, everything else as the error of `run`. */
  async function orAsk(send: () => Promise<unknown>, done: (answer: unknown) => void, missing = NOT_SAVED) {
    try {
      done(await save(send));
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.status === 404) throw new Error(missing, { cause });
      if (!(cause instanceof ApiRequestError && cause.confirmHidden)) throw cause;
      setConfirm(true);
    }
  }

  function send(confirmHidden?: boolean): (() => Promise<object>) | null {
    const parsed = SCHEMAS[type].safeParse(toBody(type, draft));
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      const field = LABELS[String(issue.path[0])];
      setError(field ? `${field}: ${issue.message}` : issue.message);
      return null;
    }
    // Checked just above against the schema of this type.
    const body = parsed.data as never;
    if (!record) {
      if (target.type === 'note') return () => api.createEntity(spaceId, body);
      if (target.type === 'fact') return () => api.createFact(spaceId, target.entityId, body);
      if (target.type === 'edge') return () => api.createEdge(spaceId, body);
      return () => api.createBeat(spaceId, body);
    }
    const before = SCHEMAS[type].safeParse(toBody(type, initial));
    const changes = changedFields(type, before.success ? before.data : toBody(type, initial), body) as never;
    if (Object.keys(changes).length === 0) {
      onClose();
      return null;
    }
    const asked = confirmHidden ? { confirmHidden } : {};
    if (type === 'note') return () => api.updateEntity(spaceId, record.id, { ...(changes as object), ...asked });
    if (type === 'fact') return () => api.updateFact(spaceId, record.id, changes);
    if (type === 'edge') return () => api.updateEdge(spaceId, record.id, changes);
    return () => api.updateBeat(spaceId, record.id, { ...(changes as object), ...asked });
  }

  function submit(event?: FormEvent, confirmHidden?: boolean) {
    event?.preventDefault();
    const request = send(confirmHidden);
    if (!request) return;
    void run(() =>
      orAsk(request, (answer) => {
        // Null: stored, but past the marker.
        if (Object.values(answer as object)[0] === null) setStep('saved');
        else onClose();
      }),
    );
  }

  function remove() {
    const request = {
      note: () => api.deleteEntity(spaceId, record!.id, confirm || undefined),
      fact: () => api.deleteFact(spaceId, record!.id),
      edge: () => api.deleteEdge(spaceId, record!.id),
      beat: () => api.deleteBeat(spaceId, record!.id, confirm || undefined),
    }[type];
    void run(() => orAsk(request, () => onClose(type), NOT_DELETED));
  }

  const field = (name: string, options: { optional?: boolean; rows?: number; max: number; autoFocus?: boolean }) => (
    <div className="auth-field">
      <label className="auth-label" htmlFor={`${id}-${name}`}>
        {LABELS[name]}
        {options.optional ? <span className="edit-optional"> (optional)</span> : null}
      </label>
      {options.rows ? (
        <textarea
          id={`${id}-${name}`}
          className="auth-input edit-textarea"
          rows={options.rows}
          maxLength={options.max}
          value={text(name)}
          data-autofocus={options.autoFocus || undefined}
          onChange={(event) => set(name, event.target.value)}
        />
      ) : (
        <input
          id={`${id}-${name}`}
          className="auth-input"
          maxLength={options.max}
          autoComplete="off"
          value={text(name)}
          data-autofocus={options.autoFocus || undefined}
          onChange={(event) => set(name, event.target.value)}
        />
      )}
    </div>
  );

  const select = (name: string, label: string, choices: readonly (readonly [string, string])[]) => (
    <div className="auth-field">
      <label className="auth-label" htmlFor={`${id}-${name}`}>
        {label}
      </label>
      <select id={`${id}-${name}`} className="auth-input" value={text(name)} onChange={(e) => set(name, e.target.value)}>
        {choices.map(([value, shown]) => (
          <option key={value} value={value}>
            {shown}
          </option>
        ))}
      </select>
    </div>
  );

  const when = (label: string) => (
    <div className="edit-row">
      {titles.length > 1
        ? select(
            'titleId',
            'In',
            titles.map((item) => [item.id, item.title] as const),
          )
        : null}
      {select(
        'at',
        label,
        places(title!, text('at')).map((place) => {
          const [season, episode] = place.split(':').map(Number) as [number, number];
          return [place, tag(title!.id, season, episode)] as const;
        }),
      )}
    </div>
  );

  const noteChoices = [['', 'Choose a note'] as const, ...entities.map((entity) => [entity.id, entity.name] as const)];

  const fields = () => {
    if (type === 'note') {
      return (
        <>
          {select('kind', 'Kind', KINDS)}
          {field('name', { max: 300, autoFocus: true })}
          {when('First known at')}
          {field('subtitle', { max: 300, optional: true })}
          {text('kind') === 'character' ? field('actorName', { max: 300, optional: true }) : null}
          {field('department', { max: 300, optional: true })}
          <p className="form-text edit-hint">
            Name, subtitle and department show from that point on, so they must not tell a later truth.
          </p>
        </>
      );
    }
    if (type === 'fact') {
      return (
        <>
          {select('layer', 'Layer', LAYERS)}
          {field('content', { max: 10_000, rows: 4, autoFocus: true })}
          {select('confidence', 'Confidence', CONFIDENCE)}
          {when('Episode')}
          <div className="edit-row">
            {field('sourceTimestamp', { max: 50, optional: true })}
            {field('sourceLabel', { max: 300, optional: true })}
          </div>
          {field('sourceUrl', { max: 2000, optional: true })}
        </>
      );
    }
    if (type === 'edge') {
      return (
        <>
          {record ? (
            <p className="form-text">
              {nameOf(text('fromEntityId'))} → {nameOf(text('toEntityId'))}
            </p>
          ) : (
            select('fromEntityId', 'From', noteChoices)
          )}
          {field('label', { max: 200, autoFocus: true })}
          {record ? null : select('toEntityId', 'To', noteChoices)}
          {field('explanation', { max: 10_000, rows: 3, optional: true })}
          {select('confidence', 'Confidence', CONFIDENCE)}
          {when('Episode')}
          {field('sourceUrl', { max: 2000, optional: true })}
        </>
      );
    }
    return (
      <>
        {field('title', { max: 300, autoFocus: true })}
        {when('Episode')}
        {field('summary', { max: 10_000, rows: 3 })}
        {field('subtext', { max: 10_000, rows: 3, optional: true })}
        {select('causeBeatId', 'Because of', [
          ['', 'Nothing'],
          ...beats.filter((beat) => beat.id !== record?.id).map((beat) => [beat.id, beat.title] as const),
        ])}
        {entities.length > 0 ? (
          <fieldset className="edit-linked">
            <legend className="auth-label">In it</legend>
            {entities.map((entity) => (
              <label key={entity.id}>
                <input
                  type="checkbox"
                  checked={draft.linked.includes(entity.id)}
                  onChange={(event) => {
                    const { checked } = event.target;
                    setDraft((now) => ({
                      ...now,
                      linked: checked ? [...now.linked, entity.id] : now.linked.filter((item) => item !== entity.id),
                    }));
                  }}
                />
                {entity.name}
              </label>
            ))}
          </fieldset>
        ) : null}
        {select('confidence', 'Confidence', CONFIDENCE)}
        {field('sourceUrl', { max: 2000, optional: true })}
      </>
    );
  };

  const heading = `${record ? 'Edit' : 'Add'} ${NOUN[type]}`;

  return (
    <Modal title={step === 'delete' ? `Delete ${NOUN[type]}` : heading} onClose={requestClose} busy={busy}>
      {step === 'saved' ? (
        <div className="form">
          <p className="form-text" role="status">
            Saved. It shows once you get there.
          </p>
          <div className="form-actions">
            <button type="button" className="btn btn--primary" autoFocus onClick={() => onClose()}>
              Done
            </button>
          </div>
        </div>
      ) : step === 'delete' ? (
        <div className="form">
          <p className="form-text" role="alert">
            {confirm ? HIDDEN_TOO : `${DELETES[type]} This cannot be undone.`}
          </p>
          {error ? <Banner message={error} /> : null}
          <div className="form-actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              autoFocus
              onClick={backToForm}
            >
              Cancel
            </button>
            <button type="button" className="btn btn--danger" disabled={busy} onClick={remove}>
              {busy ? 'Deleting...' : confirm ? 'Delete anyway' : `Delete ${NOUN[type]}`}
            </button>
          </div>
        </div>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          {fields()}
          {ahead ? (
            <p className="edit-ahead" role="status">
              This is past where you are. It is saved but hidden until you get there, and there is no list of hidden
              notes to find it in before.
            </p>
          ) : null}
          {error ? <Banner message={error} /> : null}
          {step === 'discard' ? (
            <div className="edit-ask">
              <p role="alert">Discard what you wrote?</p>
              <div className="form-actions">
                <button type="button" className="btn" autoFocus onClick={backToForm}>
                  Keep editing
                </button>
                <button type="button" className="btn btn--danger" onClick={() => onClose()}>
                  Discard
                </button>
              </div>
            </div>
          ) : confirm ? (
            <div className="edit-ask">
              <p role="alert">{HIDDEN_TOO}</p>
              <div className="form-actions">
                <button type="button" className="btn" disabled={busy} autoFocus onClick={backToForm}>
                  Cancel
                </button>
                <button type="button" className="btn btn--danger" disabled={busy} onClick={() => submit(undefined, true)}>
                  {busy ? 'Saving...' : 'Save anyway'}
                </button>
              </div>
            </div>
          ) : (
            <div className="form-actions">
              {record ? (
                <button
                  type="button"
                  className="btn btn--danger edit-delete"
                  disabled={busy}
                  onClick={() => {
                    from.current = null;
                    setError(null);
                    setStep('delete');
                  }}
                >
                  Delete
                </button>
              ) : null}
              <button type="button" className="btn" disabled={busy} onClick={requestClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {busy ? 'Saving...' : 'Save'}
              </button>
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
