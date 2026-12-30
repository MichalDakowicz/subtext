import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskAnswer, GraphResponse, ResearchPlan, ResearchRun, SetProgressRequest, SpaceTitle } from '@subtext/shared';
import { createApi } from '../../api/client';
import { RouterProvider } from '../../lib/router';
import SpaceView from '../SpaceView';
import { watchSpace } from './live';
import { stepMarker } from './progress';
import { canContinue, readingRange, runText } from './research-text';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('../../api/useApi', () => ({ useApi: () => fake.api }));

const title = (over: Partial<SpaceTitle> = {}): SpaceTitle => ({
  id: 'show',
  spaceId: 's1',
  userId: 'u1',
  tmdbId: null,
  tvmazeId: null,
  wikipediaSlug: null,
  mediaType: 'tv',
  title: 'Show',
  releaseYear: null,
  watchOrder: 0,
  totalSeasons: 2,
  episodeCounts: { 1: 3, 2: 2 },
  ...over,
});

const at = (season: number, episode: number): SetProgressRequest => ({ status: 'in_progress', season, episode });

describe('stepMarker', () => {
  it('walks a series over its season end and stops at the last known episode', () => {
    const forward: SetProgressRequest[] = [{ status: 'not_started' }];
    for (let next = stepMarker(title(), forward[0]!, 1); next; next = stepMarker(title(), next, 1)) forward.push(next);
    expect(forward.slice(1)).toEqual([at(1, 1), at(1, 2), at(1, 3), at(2, 1), at(2, 2), { status: 'watched' }]);
    expect(stepMarker(title(), at(2, 1), -1)).toEqual(at(1, 3));
    expect(stepMarker(title(), { status: 'watched' }, -1)).toEqual(at(2, 2));
  });

  it('never goes back to a later point when a season has no count', () => {
    const uncounted = title({ episodeCounts: {} });
    expect(stepMarker(uncounted, at(2, 1), -1)).toEqual(at(1, 1));
    expect(stepMarker(uncounted, { status: 'watched' }, -1)).toEqual(at(2, 1));
  });

  it('gives a film no episodes between not started and watched', () => {
    const film = title({ mediaType: 'movie', totalSeasons: 0, episodeCounts: {} });
    expect(stepMarker(film, { status: 'not_started' }, 1)).toEqual({ status: 'watched' });
    expect(stepMarker(film, { status: 'watched' }, -1)).toEqual({ status: 'not_started' });
    expect(stepMarker(film, { status: 'watched' }, 1)).toBeNull();
  });
});

const RUN: ResearchRun = {
  id: 'r1', titleId: '33333333-3333-4333-8333-333333333333', mode: 'prepare', provider: 'anthropic', model: 'claude-sonnet-5-6',
  status: 'running', stopping: false, episodes: [{ season: 1, episode: 1 }], done: 0, reading: [], left: 0, withoutText: [], leftOut: [],
  unavailable: [], notes: 0, inputTokens: 0, outputTokens: 0, error: null, fix: null,
};

describe('what the user is told about a research', () => {
  it('names exactly the episodes that will be paid for, also with gaps and over a season end', () => {
    const points = [[1, 1], [1, 2], [1, 4], [2, 1]].map(([season, episode]) => ({ season: season!, episode: episode! }));
    expect(readingRange(title(), points)).toBe('season 1, episodes 1 to 2 and 4; season 2, episode 1');
  });

  it('says which episodes were not read, and whether another try can help', () => {
    const run: ResearchRun = {
      ...RUN, status: 'completed', episodes: Array(3).fill(RUN.episodes[0]), done: 3, notes: 1, inputTokens: 1200, outputTokens: 300, withoutText: [{ season: 1, episode: 2 }],
    };
    expect(runText(run, title())).toBe('Show: done. 1 note added, 1,500 tokens used. No text was found for S01 E02.');
    expect(runText({ ...run, status: 'stopped', episodes: Array(6).fill(run.episodes[0]), left: 1 }, title())).toContain('4 more episodes to read.');
    // Another try brings nothing for these, so only what is really left leads to one.
    const doubtful: ResearchRun = { ...run, withoutText: [], leftOut: [{ season: 1, episode: 2 }] };
    expect(runText(doubtful, title())).toContain('Left out: season 1, episode 2. Its number differs between the sources.');
    expect([canContinue(doubtful), canContinue({ ...doubtful, left: 1 })]).toEqual([false, true]);
    expect(runText({ ...run, unavailable: ['Wikipedia'] }, title())).toContain('S01 E02 could not be read, because Wikipedia did not answer.');
  });
});

const encoder = new TextEncoder();
const event = (updatedAt: string) => encoder.encode(`data: ${JSON.stringify({ type: 'space_updated', updatedAt })}\n\n`);

function openStream() {
  let send!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      send = controller;
    },
  });
  return { response: new Response(body), send };
}

describe('watchSpace', () => {
  let hidden = false;
  beforeEach(() => {
    hidden = false;
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const show = (value: boolean) => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('retries with growing pauses, polls meanwhile, and stops polling once the stream is back', async () => {
    const open = vi.fn<() => Promise<Response>>().mockRejectedValue(new Error('offline'));
    const poll = vi.fn(async () => 'v2');
    const onVersion = vi.fn();
    const stop = watchSpace({ open, poll, onVersion, onResearch: () => {} });

    await vi.advanceTimersByTimeAsync(7_000);
    // At 0, 1, 3 and 7 seconds.
    expect(open).toHaveBeenCalledTimes(4);
    expect(onVersion).toHaveBeenCalledWith('v2');

    const stream = openStream();
    open.mockResolvedValueOnce(stream.response);
    await vi.advanceTimersByTimeAsync(8_000);
    stream.send.enqueue(event('v3'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onVersion).toHaveBeenLastCalledWith('v3');
    const polls = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(poll).toHaveBeenCalledTimes(polls);
    stop();
  });

  it('does nothing in a hidden tab, and gives up a stream that went silent', async () => {
    const open = vi.fn(async () => openStream().response);
    const poll = vi.fn(async () => 'v');
    const stop = watchSpace({ open, poll, onVersion: () => {}, onResearch: () => {} });
    await vi.advanceTimersByTimeAsync(0);

    show(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(open).toHaveBeenCalledTimes(1);
    expect(poll).not.toHaveBeenCalled();

    show(false);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(open).toHaveBeenCalledTimes(3);
    stop();
  });
});

/** The forms check what they send: a title id has to look like one. */
const SHOW = '33333333-3333-4333-8333-333333333333';

describe('the space page', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** What the server has. */
  let version = 1;
  let marker = 1;
  let names: string[] = ['Ines', 'Sable'];
  let stream: ReturnType<typeof openStream>;
  /** Set to hold the next graph answer back. */
  let hold: Promise<void> | null = null;
  const puts: { episode: number; answer: () => void }[] = [];
  let graphLoads = 0;
  /** The bodies of the manual edits, and what to answer each with. */
  let edits: unknown[] = [];
  let answers: (() => Response)[] = [];
  /** The research on the server, and what was sent to start or stop it. */
  let research: ResearchRun | null = null;
  let sent: unknown[] = [];
  /** The question on its way to the user's AI. */
  let reply!: (response: Response) => void;

  const progress = () => [{ titleId: SHOW, status: 'in_progress', season: 1, episode: marker }];
  const graph = (): GraphResponse =>
    ({
      progress: progress(),
      locked: [{ titleId: SHOW, count: 3 }],
      entities: names.map((name) => ({
        id: name,
        kind: 'character',
        lane: 'characters',
        name,
        subtitle: null,
        actorName: null,
        tmdbPersonId: null,
        actorProfilePath: null,
        department: null,
        debutTitleId: SHOW,
        debutSeason: 1,
        debutEpisode: 1,
        positionX: null,
        positionY: null,
        isManual: false,
        confidence: 'confirmed',
        facts: [],
      })),
      edges: [],
    }) as GraphResponse;

  async function fetchImpl(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const path = String(input);
    if (path.endsWith('/events')) return (stream = openStream()).response;
    if (path.endsWith('/version')) return Response.json({ updatedAt: `v${version}` });
    if (path.includes('/research/plan')) {
      const plan: ResearchPlan = {
        titleId: SHOW, mode: 'prepare', episodes: [{ season: 1, episode: 1 }], left: 0, read: 0, uncounted: [], leftOut: [], waitsFor: null,
        ai: { provider: 'anthropic', model: 'claude-sonnet-5-6' }, aiProblem: null,
      };
      return Response.json({ plan });
    }
    if (path.endsWith('/ask/stop')) {
      sent.push('stop');
      return Response.json({ stopped: true });
    }
    if (path.endsWith('/ask')) {
      sent.push(JSON.parse(String(init.body)));
      return new Promise((resolve, reject) => {
        reply = resolve;
        init.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error));
      });
    }
    if (path.includes('/research')) {
      if (init.method === 'POST') {
        sent.push(path.endsWith('/stop') ? 'stop' : JSON.parse(String(init.body)));
        research = path.endsWith('/stop') ? { ...research!, stopping: true } : RUN;
      }
      return Response.json({ run: research });
    }
    if (path.includes('/entities')) {
      edits.push(JSON.parse(String(init.body)));
      return answers.shift()!();
    }
    if (path.endsWith('/graph')) {
      graphLoads += 1;
      const answer = Response.json(graph());
      const wait = hold;
      hold = null;
      await wait;
      return answer;
    }
    if (path.endsWith('/progress')) {
      const { episode } = JSON.parse(String(init.body)) as { episode: number };
      await new Promise<void>((answer) => puts.push({ episode, answer }));
      marker = episode;
      version += 1;
      return Response.json({ progress: progress()[0] });
    }
    return Response.json({
      space: {
        id: 's1',
        userId: 'u1',
        name: 'Harbour',
        mode: 'prepare',
        createdAt: '',
        updatedAt: '',
        titles: [title({ id: SHOW, episodeCounts: { 1: 9 } })],
        progress: progress(),
      },
    });
  }

  beforeEach(async () => {
    [version, marker, names, hold] = [1, 1, ['Ines', 'Sable'], null];
    puts.length = 0;
    [graphLoads, edits, answers] = [0, [], []];
    [research, sent] = [null, []];
    localStorage.clear();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    fake.api = createApi({ getToken: () => 't', onUnauthorized: () => {}, fetchImpl });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () =>
      root.render(
        <RouterProvider>
          <SpaceView spaceId="s1" />
        </RouterProvider>,
      ),
    );
    await settle();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  const click = (element: Element) => act(async () => (element as HTMLElement).click());
  const card = (name: string) => container.querySelector(`[data-node-id="${name}"]`);
  const forward = () => container.querySelector('[aria-label="One step forward"]')!;
  const chosen = () => container.querySelector<HTMLSelectElement>('[aria-label="Watched in Show"]')!.value;
  async function change(next: () => void) {
    next();
    version += 1;
    stream.send.enqueue(event(`v${version}`));
    await settle();
  }

  const button = (name: string) =>
    [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === name)!;
  const field = (label: string) =>
    container.querySelector<HTMLInputElement>(
      `#${CSS.escape([...container.querySelectorAll('label')].find((item) => item.textContent === label)!.htmlFor)}`,
    )!;
  async function type(input: HTMLInputElement | HTMLSelectElement, value: string) {
    await act(async () => {
      const prototype = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  }
  const escape = () =>
    act(async () => {
      field('Name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

  it('keeps what is typed through a live refresh and asks before Escape throws it away', async () => {
    await click(button('Add note'));
    await type(field('Name'), 'Mrs. Selvig');
    await change(() => (names = ['Ines']));
    expect(field('Name').value).toBe('Mrs. Selvig');
    await escape();
    expect(container.textContent).toContain('Discard what you wrote?');
    expect(field('Name').value).toBe('Mrs. Selvig');
  });

  it('starts what was shown, follows it live, and keeps a closed result closed', async () => {
    // The phone's top bar has the sign only.
    const open = () => container.querySelector<HTMLButtonElement>('[aria-label="Research up to here"]')!;
    await click(open());
    await settle();
    expect(container.querySelector('dialog')!.textContent).toContain('Claude Sonnet 5.6, with your Anthropic key');
    await click(button('Start'));
    await settle();
    expect(sent).toEqual([
      { titleId: SHOW, mode: 'prepare', episodes: [{ season: 1, episode: 1 }], provider: 'anthropic', model: 'claude-sonnet-5-6' },
    ]);
    expect(container.querySelector('dialog')).toBeNull();
    expect(open().disabled).toBe(true);

    const hear = async (run: ResearchRun) => {
      research = run;
      stream.send.enqueue(encoder.encode('data: {"type":"research_progress"}\n\n'));
      await settle();
    };
    await hear({ ...RUN, reading: RUN.episodes });
    expect(container.textContent).toContain('reading S01 E01');
    await click(button('Stop'));
    await settle();
    expect([sent.at(-1), button('Stop').disabled]).toEqual(['stop', true]);

    await hear({ ...RUN, status: 'failed', error: 'Anthropic does not accept this key.', fix: 'settings' });
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('Anthropic does not accept this key.');
    expect(button('Open Settings')).toBeDefined();
    await click(container.querySelector('.space-status [aria-label="Close"]')!);
    await hear(research!);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    // The next one shows again.
    await hear({ ...RUN, id: 'r2', status: 'stopped' });
    expect(container.textContent).toContain('Show: stopped.');
  });

  it('takes a hidden save as saved, not as a failure', async () => {
    answers = [() => Response.json({ entity: null }, { status: 201 })];
    await click(button('Add note'));
    await type(field('Name'), 'Later');
    await type(field('First known at'), '1:5');
    expect(container.textContent).toContain('This is past where you are.');
    await click(button('Save'));
    await settle();
    expect(edits).toMatchObject([{ name: 'Later', debutTitleId: SHOW, debutSeason: 1, debutEpisode: 5 }]);
    expect(container.textContent).toContain('Saved. It shows once you get there.');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks before hidden notes go too, and then sends the same change confirmed', async () => {
    answers = [
      () => Response.json({ error: 'Hidden items', confirmHidden: true }, { status: 409 }),
      () => Response.json({ deleted: true }),
    ];
    await click(card('Sable')!);
    await click(button('Inspect'));
    await click(button('Edit note'));
    await click(button('Delete'));
    await click(button('Delete note'));
    await settle();
    expect(container.textContent).toContain('This also removes notes you have not unlocked yet.');
    await click(button('Delete anyway'));
    await settle();
    expect(edits).toEqual([{}, { confirmHidden: true }]);
    expect(container.querySelector('dialog')).toBeNull();
  });

  it('loads once for its own save, and again for a change somebody else made meanwhile', async () => {
    for (const foreign of [false, true]) {
      let release!: () => void;
      answers = [
        () => {
          version += 1;
          hold = new Promise((resolve) => (release = resolve));
          return Response.json({ entity: null }, { status: 201 });
        },
      ];
      graphLoads = 0;
      await click(button('Add note'));
      await type(field('Name'), 'Pim');
      await click(button('Save'));
      await settle();
      // The event arrives while the load after the save is still on its way.
      if (foreign) version += 1;
      stream.send.enqueue(event(`v${version}`));
      await settle();
      await act(async () => release());
      await settle();
      expect(graphLoads).toBe(foreign ? 2 : 1);
      await click(button('Done'));
    }
  });

  it('keeps the newest marker when older answers come late', async () => {
    let release!: () => void;
    hold = new Promise((resolve) => (release = resolve));
    // A refresh for episode 1 is on its way while the user steps twice.
    await change(() => {});
    await click(forward());
    await click(forward());
    // One write at a time, so the server cannot end on the older one.
    expect(puts.map((put) => put.episode)).toEqual([2]);
    expect(chosen()).toBe('1:3');
    await act(async () => puts[0]!.answer());
    await settle();
    await act(async () => puts[1]!.answer());
    await settle();
    await act(async () => release());
    await settle();
    expect(chosen()).toBe('1:3');
  });

  it('keeps the old graph out of sight until the one for the new marker is there', async () => {
    await click(forward());
    expect(container.querySelector('.space-graph')!.hasAttribute('inert')).toBe(true);
    await act(async () => puts[0]!.answer());
    await settle();
    expect(container.querySelector('.space-graph')!.hasAttribute('inert')).toBe(false);
  });

  it('keeps the open card through a refresh and closes it for good once it is hidden', async () => {
    const inspect = () => container.querySelector('.canvas-inspect-bar');
    await click(card('Sable')!);
    await change(() => (names = ['Ines', 'Sable', 'Pim']));
    expect(card('Pim')).not.toBeNull();
    expect(inspect()?.textContent).toContain('Sable');

    await change(() => (names = ['Ines']));
    expect(inspect()).toBeNull();
    await change(() => (names = ['Ines', 'Sable']));
    expect(inspect()).toBeNull();
  });

  const answer: AskAnswer = {
    statements: [{ text: 'Sable keeps the ledger.', sources: [{ id: 'n1', kind: 'fact', label: 'Sable', cardIds: ['Sable'], titleId: SHOW, season: 1, episode: 1 }] }],
    complete: true,
  };
  const answerBox = () => container.querySelector('.ask-answer');
  const question = () => field('Ask the spoiler-safe graph');
  async function ask(text: string) {
    await type(question(), text);
    await click(container.querySelector('[aria-label="Ask the graph"]')!);
  }
  const answerWith = async (response: Response) => {
    await act(async () => reply(response));
    await settle();
  };

  it('shows no answer from another point of the story, neither an open one nor one that comes late', async () => {
    await ask('Who has the ledger?');
    await answerWith(Response.json({ answer }));
    expect(answerBox()!.textContent).toContain('Sable keeps the ledger.');
    await click(forward());
    expect(answerBox()).toBeNull();
    await act(async () => puts[0]!.answer());
    await settle();
    expect(answerBox()).toBeNull();

    await ask('And now?');
    await click(forward());
    expect(sent.at(-1)).toBe('stop');
    await answerWith(Response.json({ answer }));
    await act(async () => puts[1]!.answer());
    await settle();
    expect(answerBox()).toBeNull();
  });

  it('ends a question at the server with Stop, gives its text back, and takes the next one', async () => {
    await ask('Who has the ledger?');
    const late = reply;
    await click(button('Stop'));
    await settle();
    expect(sent.at(-1)).toBe('stop');
    expect([answerBox(), question().value]).toEqual([null, 'Who has the ledger?']);

    await ask('Who is Ines?');
    await act(async () => late(Response.json({ answer })));
    expect(answerBox()!.textContent).toContain('Reading your notes...');
  });

  it('lights the cards of an answer and opens the one of a source', async () => {
    await ask('Who has the ledger?');
    await answerWith(Response.json({ answer }));
    const isDimmed = (name: string) => card(name)!.classList.contains('canvas-card--dimmed');
    expect([isDimmed('Ines'), isDimmed('Sable')]).toEqual([true, false]);
    await click(answerBox()!.querySelector('.ask-source')!);
    expect(container.querySelector('.canvas-inspect-bar')!.textContent).toContain('Sable');
  });

  it('leads to Settings when the key is what is wrong, and keeps the question', async () => {
    await ask('Who has the ledger?');
    await answerWith(Response.json({ error: 'The key was refused.', fix: 'settings' }, { status: 409 }));
    expect(answerBox()!.textContent).toContain('The key was refused.');
    expect(question().value).toBe('Who has the ledger?');
    await click(button('Open Settings'));
    expect(window.location.pathname).toBe('/settings');
  });
});
