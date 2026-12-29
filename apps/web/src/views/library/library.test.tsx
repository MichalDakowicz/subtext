import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateSpaceRequest, SpaceTitle, TmdbResult } from '@subtext/shared';
import { ApiRequestError, createApi, type Api } from '../../api/client';
import { NewSpaceModal } from './NewSpaceModal';
import { draftFrom, moveTitle, parseDraft } from './titles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const title = (id: string, watchOrder: number, over: Partial<SpaceTitle> = {}): SpaceTitle => ({
  id,
  spaceId: 's1',
  userId: 'u1',
  tmdbId: null,
  tvmazeId: null,
  wikipediaSlug: null,
  mediaType: 'movie',
  title: id,
  releaseYear: null,
  watchOrder,
  totalSeasons: 0,
  episodeCounts: {},
  ...over,
});

describe('titles', () => {
  it('moves a title even when two share a watchOrder', () => {
    const titles = [title('a', 0), title('b', 0), title('c', 5)];
    const changes = moveTitle(titles, 1, -1);
    const after = titles
      .map((item) => ({ ...item, ...changes.find((change) => change.id === item.id) }))
      .sort((x, y) => x.watchOrder - y.watchOrder);
    expect(after.map((item) => item.id)).toEqual(['b', 'a', 'c']);
  });

  it('drops the counts of removed seasons and keeps the specials', () => {
    const series = title('tv', 0, { mediaType: 'tv', totalSeasons: 3, episodeCounts: { 0: 2, 1: 9, 2: 10, 3: 8 } });
    const parsed = parseDraft({ ...draftFrom(series), seasons: '2' }, series);
    expect(parsed).toMatchObject({ value: { totalSeasons: 2, episodeCounts: { 0: 2, 1: 9, 2: 10 } } });
  });
});

describe('API client', () => {
  it('signs out on 401 and on nothing else', async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: 'Database away' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ error: 'Sign in to continue' }, { status: 401 }));
    const api = createApi({ getToken: () => 't', onUnauthorized, fetchImpl });

    await expect(api.listSpaces()).rejects.toThrow('Database away');
    expect(onUnauthorized).not.toHaveBeenCalled();
    await expect(api.listSpaces()).rejects.toThrow('Sign in to continue');
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });
});

describe('NewSpaceModal', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  function type(input: HTMLInputElement, value: string) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  it('sends one request for a double submit and keeps the input when it fails', async () => {
    let fail = (_error: Error) => {};
    const createSpace = vi.fn(() => new Promise((_resolve, reject) => (fail = reject)));
    await act(async () =>
      root.render(
        <NewSpaceModal
          api={{ createSpace } as unknown as Api}
          search={{ off: 'No key', settings: false }}
          onClose={() => {}}
          onCreated={() => {}}
        />,
      ),
    );
    const [name, first] = container.querySelectorAll<HTMLInputElement>('input.auth-input');
    await act(async () => {
      type(name!, 'Severance');
      type(first!, 'Severance S1');
    });
    const form = container.querySelector('form')!;
    const submit = () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await act(async () => {
      submit();
      submit();
    });
    await act(async () => fail(new Error('Could not reach the server.')));

    expect(createSpace).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not reach the server.');
    expect(name!.value).toBe('Severance');
    expect(first!.value).toBe('Severance S1');
  });

  describe('with a TMDB key', () => {
    const severance: TmdbResult = { tmdbId: 95396, mediaType: 'tv', title: 'Severance', releaseYear: 2022 };
    const buttonWith = (text: string) =>
      [...container.querySelectorAll('button')].find((button) => button.textContent?.includes(text))!;
    const click = (text: string) => act(async () => buttonWith(text).click());
    const searchFor = async (query: string) => {
      await act(async () => type(container.querySelector('input[type="search"]')!, query));
      await act(async () => vi.advanceTimersByTime(1000));
    };
    const open = (api: object) =>
      act(async () =>
        root.render(
          <NewSpaceModal api={api as Api} search="ready" onClose={() => {}} onCreated={() => {}} />,
        ),
      );

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('saves the picked series with its seasons, also when another title was added while TMDB answered', async () => {
      let answer = (_response: object) => {};
      const createSpace = vi.fn(async (_request: CreateSpaceRequest) => ({ space: { id: 's1' } }));
      await open({
        createSpace,
        searchTmdb: async () => ({ results: [severance] }),
        getTmdbTitle: () => new Promise((resolve) => (answer = resolve)),
      });
      await act(async () => type(container.querySelector('input')!, 'My space'));
      await searchFor('sever');
      await click('Severance');
      await click('Add another title');
      await act(async () => answer({ title: { ...severance, totalSeasons: 2, episodeCounts: { 1: 9, 2: 10 } } }));

      const second = container.querySelector('[aria-label="Title 2"]')!;
      await act(async () => [...second.querySelectorAll('button')].find((b) => b.textContent === 'Type it by hand')!.click());
      await act(async () => type(second.querySelector('input')!, 'By hand'));
      await click('Create space');

      expect(createSpace.mock.calls[0]?.[0].titles).toEqual([
        {
          title: 'Severance',
          mediaType: 'tv',
          tmdbId: 95396,
          releaseYear: 2022,
          totalSeasons: 2,
          episodeCounts: { 1: 9, 2: 10 },
          wikipediaSlug: null,
        },
        { title: 'By hand', mediaType: 'movie', wikipediaSlug: null },
      ]);
    });

    it('shows the answer to what is typed now, not to an older search that took longer', async () => {
      const answers = new Map<string, (response: object) => void>();
      await open({ searchTmdb: (query: string) => new Promise((resolve) => answers.set(query, resolve)) });
      await searchFor('sever');
      await searchFor('dune');
      await act(async () => answers.get('dune')!({ results: [{ ...severance, title: 'Dune' }] }));
      await act(async () => answers.get('sever')!({ results: [severance] }));
      expect(container.querySelector('.title-results')?.textContent).toContain('Dune');
    });

    it('says why TMDB failed and goes on by hand with what was typed', async () => {
      await open({ searchTmdb: () => Promise.reject(new ApiRequestError('TMDB does not answer right now.', 503)) });
      await searchFor('Dune');
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('TMDB does not answer right now.');
      await click('Type it by hand');
      expect(container.querySelector<HTMLInputElement>('.title-block input')?.value).toBe('Dune');
    });
  });
});
