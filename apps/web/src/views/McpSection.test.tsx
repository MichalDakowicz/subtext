import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpToken } from '@subtext/shared';
import type { Api } from '../api/client';
import { McpSection } from './McpSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const token = (id: string, label: string): McpToken => ({
  id,
  label,
  prefix: 'stx_abcd',
  createdAt: '2026-12-29T10:00:00Z',
  lastUsedAt: null,
});

describe('McpSection', () => {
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

  const render = (api: Partial<Api>) => act(async () => root.render(<McpSection api={api as Api} />));

  async function create(name: string) {
    const input = container.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  }

  it('keeps the new token on screen when the page gets a new sign-in or the list fails', async () => {
    const createMcpToken = vi.fn(async () => ({ token: token('b', 'Phone'), secret: 'stx_only_once' }));
    await render({ listMcpTokens: async () => ({ tokens: [token('a', 'Laptop')] }), createMcpToken });
    await create('Phone');
    // A refreshed sign-in makes a new client, and the list loads again.
    await render({ listMcpTokens: () => Promise.reject(new Error('Database away')), createMcpToken });

    expect(createMcpToken).toHaveBeenCalledExactlyOnceWith({ label: 'Phone' });
    expect(container.querySelector('.mcp-secret')?.textContent).toContain('stx_only_once');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Database away');
    expect(container.querySelector('.mcp-tokens')?.textContent).toContain('Laptop');
  });

  it('puts the new token into the setup of every client', async () => {
    await render({
      listMcpTokens: async () => ({ tokens: [] }),
      createMcpToken: async () => ({ token: token('b', 'Phone'), secret: 'stx_only_once' }),
    });
    const setups = () => [...container.querySelectorAll('.mcp-client pre')].map((box) => box.textContent);
    expect(setups()).toHaveLength(4);
    expect(setups().every((text) => text.includes('Bearer stx_YOUR_TOKEN'))).toBe(true);
    await create('Phone');
    expect(setups().every((text) => text.includes('Bearer stx_only_once'))).toBe(true);
  });
});
