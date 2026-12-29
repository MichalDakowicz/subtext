import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceTitle } from '@subtext/shared';
import { createApi, type Api } from '../../api/client';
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
        <NewSpaceModal api={{ createSpace } as unknown as Api} onClose={() => {}} onCreated={() => {}} />,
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
});
