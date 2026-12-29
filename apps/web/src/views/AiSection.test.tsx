import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderIdSchema, type KeyStatus } from '@subtext/shared';
import type { Api } from '../api/client';
import { AiSection } from './AiSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = (provider: KeyStatus['provider'], over: Partial<KeyStatus> = {}): KeyStatus => ({
  provider,
  configured: false,
  unreadable: false,
  keyHint: null,
  defaultModel: null,
  isActive: false,
  ...over,
});

describe('AiSection', () => {
  let container: HTMLDivElement;
  let root: Root;
  let keys: KeyStatus[];
  const set = (provider: string, over: Partial<KeyStatus>) => {
    keys = keys.map((key) => (key.provider === provider ? { ...key, ...over } : key));
    return { key: keys.find((key) => key.provider === provider)! };
  };
  const api = {
    listKeys: vi.fn(async () => ({ keys })),
    saveKey: vi.fn(async (provider: string) => set(provider, { configured: true, keyHint: 'cdef' })),
    updateAiKey: vi.fn(async (provider: string, change: { model?: string; isActive?: true }) => {
      if (change.isActive) keys = keys.map((key) => ({ ...key, isActive: false }));
      return set(provider, change.isActive ? { isActive: true } : { defaultModel: change.model! });
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    api.listKeys.mockImplementation(async () => ({ keys }));
    keys = ProviderIdSchema.options.map((provider) => status(provider));
    set('anthropic', { configured: true, keyHint: 'aaaa', isActive: true });
    set('google', { configured: true, keyHint: 'gggg', defaultModel: 'gemini-from-elsewhere' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<AiSection api={api as unknown as Api} />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const row = (index: number) => container.querySelectorAll('form')[index]!;
  const button = (index: number, text: string) => [...row(index).querySelectorAll('button')].find((item) => item.textContent === text)!;
  const submit = (index: number) =>
    act(async () => void row(index).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  const enter = (field: Element, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });

  it('sends the model only when it was changed, and alone when there is no new key', async () => {
    await enter(row(1).querySelector('input[type="password"]')!, 'not-a-real-key-not-a-real-key');
    await submit(1);
    expect(api.saveKey).toHaveBeenLastCalledWith('openai', { key: 'not-a-real-key-not-a-real-key' });

    await enter(row(0).querySelector('select')!, 'own');
    // A test now would be of the model before.
    expect(button(0, 'Test connection').disabled).toBe(true);
    await enter(row(0).querySelector('[placeholder="Model ID"]')!, 'models/no');
    await submit(0);
    expect(row(0).querySelector('[role="alert"]')).not.toBeNull();
    expect(api.updateAiKey).not.toHaveBeenCalled();
    await enter(row(0).querySelector('[placeholder="Model ID"]')!, 'my-model');
    await submit(0);
    expect(api.updateAiKey).toHaveBeenLastCalledWith('anthropic', { model: 'my-model' });
    expect(button(0, 'Test connection').disabled).toBe(false);
  });

  it('shows a stored model that is not on the list', () => {
    expect(row(2).querySelector<HTMLInputElement>('[placeholder="Model ID"]')?.value).toBe('gemini-from-elsewhere');
  });

  it('shows one default at once, and no older answer brings the one before back', async () => {
    const radios = () => [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    const checked = () => radios().map((radio) => radio.checked);
    const lists: ((list: { keys: KeyStatus[] }) => void)[] = [];
    api.listKeys.mockImplementation(() => new Promise((resolve) => lists.push(resolve)));

    await act(async () => radios()[1]!.click());
    expect(checked()).toEqual([false, true]);
    const google = keys;
    await act(async () => radios()[0]!.click());
    expect(checked()).toEqual([true, false]);
    await act(async () => lists[1]!({ keys }));
    await act(async () => lists[0]!({ keys: google }));
    expect(checked()).toEqual([true, false]);
  });
});
