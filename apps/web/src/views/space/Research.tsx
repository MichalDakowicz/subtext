import { useCallback, useEffect, useState } from 'react';
import { CURATED_MODELS, type AiProviderId, type ResearchPlan, type ResearchRun, type SpaceTitle } from '@subtext/shared';
import type { Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { CloseIcon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { errorMessage, useAction } from '../../lib/useAction';
import { canContinue, leftOutText, leftText, readingRange, runText } from './research-text';

const PROVIDERS: Record<AiProviderId, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' };

interface DialogProps {
  api: Api;
  spaceId: string;
  title: SpaceTitle;
  /** "S01 E04": where the user is. */
  at: string;
  onStarted: (run: ResearchRun | null) => void;
  onSettings: () => void;
  onManageTitles: () => void;
  onClose: () => void;
}

/** What one click reads and who is asked, before it costs anything. */
export function ResearchDialog({ api, spaceId, title, at, onStarted, onSettings, onManageTitles, onClose }: DialogProps) {
  const [plan, setPlan] = useState<ResearchPlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const load = useCallback(
    () =>
      api.planResearch(spaceId, title.id).then(
        (answer) => {
          setPlan(answer.plan);
          setLoadError(null);
        },
        (cause: unknown) => setLoadError(errorMessage(cause)),
      ),
    [api, spaceId, title.id],
  );
  useEffect(() => void load(), [load]);

  const start = ({ titleId, mode, episodes, ai }: ResearchPlan) =>
    run(async () => {
      try {
        onStarted((await api.startResearch(spaceId, { titleId, mode, episodes, ...ai! })).run);
      } catch (cause) {
        // What was shown may not be so any more.
        await load();
        throw cause;
      }
      onClose();
    });

  const uncounted = plan && plan.uncounted.length > 0 ? plan.uncounted : null;
  return (
    <Modal title="Research up to here" onClose={onClose} busy={busy}>
      <div className="form">
        {loadError ? <Banner message={loadError} /> : null}
        {!plan ? (
          loadError ? null : (
            <p className="form-text" role="status">
              Looking up what there is to read...
            </p>
          )
        ) : plan.waitsFor ? (
          <p className="form-text">
            What one knows before {title.title} can give away how {plan.waitsFor} ends. Mark {plan.waitsFor} as watched first.
          </p>
        ) : plan.episodes.length > 0 ? (
          <>
            {plan.ai ? null : <Banner message={plan.aiProblem!} />}
            <dl className="research-plan">
              <dt>Reads</dt>
              <dd>
                {title.title}: {readingRange(title, plan.episodes)}
              </dd>
              <dt>Notes for</dt>
              <dd>{plan.mode === 'prepare' ? 'Prepare, before you watch on' : 'Debrief, after watching'}</dd>
              {plan.ai ? (
                <>
                  <dt>Written by</dt>
                  <dd>
                    {CURATED_MODELS[plan.ai.provider].find(({ id }) => id === plan.ai!.model)?.label ?? plan.ai.model}, with your{' '}
                    {PROVIDERS[plan.ai.provider]} key
                  </dd>
                </>
              ) : null}
            </dl>
            {plan.left > 0 ? <p className="form-text">{leftText(plan.left)}</p> : null}
            {plan.ai ? (
              <p className="form-text">
                {plan.mode === 'debrief' ? 'It also searches the web for background. ' : ''}
                {PROVIDERS[plan.ai.provider]} bills you for it. You can stop it at any time.
              </p>
            ) : null}
          </>
        ) : plan.read > 0 ? (
          <p className="form-text">Everything up to here ({at}) has been read.</p>
        ) : uncounted || plan.leftOut.length > 0 ? null : (
          <p className="form-text">
            Nothing of {title.title} is watched yet, so there is nothing to look back at. Choose Prepare, or set your progress first.
          </p>
        )}
        {plan && plan.leftOut.length > 0 ? <p className="form-text">{leftOutText(title, plan.leftOut)}</p> : null}
        {uncounted ? (
          <p className="form-text">
            Season{uncounted.length > 1 ? 's' : ''} {uncounted.join(', ')} cannot be read, because the number of episodes is missing.
            You can add it in Manage titles.
          </p>
        ) : null}
        {error ? <Banner message={error} /> : null}
        <div className="form-actions">
          <button type="button" className="btn" disabled={busy} data-autofocus onClick={onClose}>
            {plan?.episodes.length ? 'Cancel' : 'Close'}
          </button>
          {uncounted ? (
            <button type="button" className="btn" disabled={busy} onClick={onManageTitles}>
              Manage titles
            </button>
          ) : null}
          {loadError ? (
            <button type="button" className="btn" onClick={() => void load()}>
              Retry
            </button>
          ) : plan && plan.episodes.length > 0 ? (
            plan.ai ? (
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void start(plan)}>
                {busy ? 'Starting...' : 'Start'}
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={onSettings}>
                Open Settings
              </button>
            )
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

interface StatusProps {
  run: ResearchRun;
  title: SpaceTitle | undefined;
  onStop: () => Promise<void>;
  onContinue: () => void;
  onSettings: () => void;
  onManageTitles: () => void;
  onDismiss: () => void;
}

/** One quiet line: how far it is, and how it ended until the user closes it. */
export function ResearchStatus({ run, title, onStop, onContinue, onSettings, onManageTitles, onDismiss }: StatusProps) {
  const stop = useAction();
  const text = runText(run, title);
  if (run.status === 'running') {
    return (
      <div className="research-line">
        <p role="status">{stop.error ?? text}</p>
        <button type="button" className="btn" disabled={run.stopping || stop.busy} onClick={() => void stop.run(onStop)}>
          Stop
        </button>
      </div>
    );
  }
  return (
    <div className="research-line">
      {run.error ? <Banner message={text} /> : <p role="status">{text}</p>}
      {run.fix ? (
        <button type="button" className="btn" onClick={run.fix === 'settings' ? onSettings : onManageTitles}>
          {run.fix === 'settings' ? 'Open Settings' : 'Manage titles'}
        </button>
      ) : null}
      {title && canContinue(run) ? (
        <button type="button" className="btn" onClick={onContinue}>
          Continue
        </button>
      ) : null}
      <button type="button" className="icon-btn" aria-label="Close" onClick={onDismiss}>
        <CloseIcon />
      </button>
    </div>
  );
}
