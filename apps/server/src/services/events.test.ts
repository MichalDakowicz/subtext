import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { announceChange, spaceEvents } from './events.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function open(options: Partial<Parameters<typeof spaceEvents>[0]> = {}) {
  const spaceId = randomUUID();
  let version = 1;
  const readVersion = vi.fn(async () => `v${version}`);
  const stream = spaceEvents({ spaceId, readVersion, expiresAt: Date.now() + 60_000, ...options });
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  const change = () => {
    version++;
    announceChange(spaceId);
  };
  return { reader, readVersion, change, spaceId };
}
const event = (updatedAt: string) => ({
  done: false,
  value: `data: {"type":"space_updated","updatedAt":"${updatedAt}"}\n\n`,
});

it('keeps nothing for a client that does not read: a thousand changes are one event', async () => {
  const { reader, readVersion, change } = open();
  expect(await reader.read()).toEqual(event('v1'));
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 1000; i++) {
    change();
    await vi.advanceTimersByTimeAsync(0);
  }
  // What the pipes already asked for is allowed, one message each.
  expect(readVersion.mock.calls.length).toBeLessThan(6);
  let last;
  do {
    last = await reader.read();
  } while (last.value !== event('v1001').value);
  expect(readVersion.mock.calls.length).toBeLessThan(8);
});

it('sends a sign of life while nothing happens, and stays silent about a change that was none', async () => {
  const { reader, spaceId } = open();
  await reader.read();
  announceChange(spaceId);
  const next = reader.read();
  await vi.advanceTimersByTimeAsync(25_000);
  expect((await next).value).toBe(': still here\n\n');
});

it.each([
  ['the sign-in expires', {}, 60_000],
  ['the database does not answer', { readVersion: async () => Promise.reject(new Error('down')) }, 0],
])('ends when %s, and lets go of the space', async (_case, options, wait) => {
  const { reader, readVersion, change } = open({ heartbeatMs: 1e6, ...options });
  if (wait) {
    await reader.read();
  }
  const next = reader.read();
  await vi.advanceTimersByTimeAsync(wait);
  expect((await next).done).toBe(true);
  const reads = readVersion.mock.calls.length;
  change();
  await vi.advanceTimersByTimeAsync(0);
  expect(readVersion).toHaveBeenCalledTimes(reads);
  expect(vi.getTimerCount()).toBe(0);
});

it('lets go of the space when the client leaves', async () => {
  const { reader, readVersion, change } = open();
  await reader.read();
  await reader.cancel();
  const reads = readVersion.mock.calls.length;
  change();
  await vi.advanceTimersByTimeAsync(0);
  expect(readVersion).toHaveBeenCalledTimes(reads);
  expect(vi.getTimerCount()).toBe(0);
});
