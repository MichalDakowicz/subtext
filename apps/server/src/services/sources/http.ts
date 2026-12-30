// The only two addresses the research texts come from. An id or a page name goes into the path as a number or
// into the query, so it cannot change the host or the path.
const TVMAZE = 'https://api.tvmaze.com';
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 4_000_000;
const CACHE_MS = 60 * 60_000;
const CACHE_BYTES = 30_000_000;
/** A "too many requests" is waited out once, when it asks for no more than this. */
const MAX_WAIT_S = 60;
/** A service that ran out of time is left alone this long. */
const REST_MS = 60_000;

/** Which service did not answer, and nothing else. */
export class SourceError extends Error {
  /** For the log: a status or the kind of failure. */
  readonly detail: string;

  constructor(
    readonly source: 'TVmaze' | 'Wikipedia',
    reason: string,
  ) {
    super(`${source} does not answer right now.`);
    this.detail = `${source}: ${reason}`;
  }
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      throw new Error('answer too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createSourceHttp(publicHost: string) {
  // Both services ask who is calling. The address of the app, never a person.
  const agent = `SubtextBot/0.1${publicHost ? ` (+https://${publicHost})` : ''}`;
  // shortcut: lives in this process and starts over with it, move it to Postgres when there is a second server.
  const cache = new Map<string, { until: number; text: string }>();
  let cached = 0;
  // One call at a time to each service, as MediaWiki asks.
  const queue = new Map<string, Promise<unknown>>();

  /** Until when a service is left alone. */
  const resting = new Map<string, number>();

  function forget(address: string) {
    cached -= cache.get(address)?.text.length ?? 0;
    cache.delete(address);
  }

  /** Null when there is no such thing (404). Nothing is asked or waited for past `deadline`. */
  async function get(source: SourceError['source'], url: URL, deadline: number): Promise<unknown> {
    const address = url.href;
    const load = async () => {
      const hit = cache.get(address);
      if (hit && hit.until > Date.now()) {
        return JSON.parse(hit.text) as unknown;
      }
      if (Date.now() < (resting.get(source) ?? 0)) {
        throw new SourceError(source, 'left alone after a timeout');
      }
      let limit = 0;
      try {
        const send = () => {
          limit = Math.min(TIMEOUT_MS, deadline - Date.now());
          if (limit <= 0) {
            throw new Error('no time left');
          }
          return fetch(url, {
            headers: { Accept: 'application/json', 'User-Agent': agent },
            redirect: 'manual',
            signal: AbortSignal.timeout(limit),
          });
        };
        let response = await send();
        const wait = Number(response.headers.get('retry-after') ?? 5);
        if (response.status === 429 && wait <= MAX_WAIT_S && Date.now() + wait * 1000 < deadline) {
          await response.body?.cancel();
          await new Promise((resolve) => setTimeout(resolve, wait * 1000));
          response = await send();
        }
        if (response.status !== 200) {
          await response.body?.cancel();
          if (response.status === 404) {
            return null;
          }
          throw new Error(`status ${response.status}`);
        }
        const text = await readLimited(response);
        const value = JSON.parse(text) as unknown;
        forget(address);
        cache.set(address, { until: Date.now() + CACHE_MS, text });
        cached += text.length;
        while (cached > CACHE_BYTES) {
          forget(cache.keys().next().value!);
        }
        return value;
      } catch (error) {
        const { name, message } = error as Error;
        // Not when only the load had little time left.
        if (name === 'TimeoutError' && limit === TIMEOUT_MS) {
          resting.set(source, Date.now() + REST_MS);
        }
        throw new SourceError(source, name === 'Error' ? message : name);
      }
    };
    const result = (queue.get(source) ?? Promise.resolve()).then(load);
    queue.set(
      source,
      result.catch(() => {}),
    );
    return result;
  }

  return {
    tvmaze(deadline: number, path: `/shows/${number}/episodes` | '/search/shows', params: Record<string, string> = {}) {
      const url = new URL(TVMAZE + path);
      url.search = new URLSearchParams(params).toString();
      return get('TVmaze', url, deadline);
    },
    wikipedia(deadline: number, titles: readonly string[]) {
      const url = new URL(WIKIPEDIA);
      url.search = new URLSearchParams({
        action: 'query',
        prop: 'revisions',
        rvprop: 'content',
        rvslots: 'main',
        redirects: '1',
        format: 'json',
        formatversion: '2',
        titles: titles.join('|'),
      }).toString();
      return get('Wikipedia', url, deadline);
    },
  };
}
