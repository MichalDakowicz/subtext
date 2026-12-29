import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { PGlite } from '@electric-sql/pglite';
import type { SpaceDetail } from '@subtext/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { OTHER_USER_ID, testConfig, USER_ID } from '../testing/fake-supabase.js';
import { callTool, insertRows, send, serveSupabase, signIn } from '../testing/live-supabase.js';
import { createTestDb } from '../testing/test-db.js';

let db: PGlite;
let mine: string;
let theirs: string;
beforeAll(async () => {
  db = await createTestDb([USER_ID, OTHER_USER_ID]);
}, 30_000);
afterAll(() => db.close());
beforeEach(async () => {
  serveSupabase(db);
  await db.query('delete from public.mcp_tokens');
  await db.query('delete from public.spaces');
  [mine, theirs] = [(await newToken(USER_ID)).secret, (await newToken(OTHER_USER_ID)).secret];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const TOKENS = '/api/settings/mcp-tokens';
const newToken = async (userId: string, label = 'Laptop') =>
  (await send(userId, 'POST', TOKENS, { label })).json() as { secret: string; token: { id: string } };
const tool = (name: string, args: object) => callTool(mine, name, args);
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

const URL_OF_SOURCE = 'https://example.com/recap';
const sure = { confidence: 'confirmed', source_url: URL_OF_SOURCE };

/** A series at S1E2, and a film nobody has seen. */
async function createSpace() {
  const made = await tool('create_space', {
    name: 'Night Shift',
    titles: [
      { title: 'Night Shift', type: 'series', year: 2020, episodes_per_season: [9, 10] },
      { title: 'Night Shift: The Film', type: 'film' },
    ],
  });
  expect(made.isError, made.text).toBe(false);
  const spaceId = made.json().space_id as string;
  const { space } = (await send(USER_ID, 'GET', `/api/spaces/${spaceId}`)).json() as { space: SpaceDetail };
  const [series, film] = ids(space.titles) as [string, string];
  await send(USER_ID, 'PUT', `/api/spaces/${spaceId}/titles/${series}/progress`, { status: 'in_progress', season: 1, episode: 2 });
  return { space_id: spaceId, series, film };
}
const at = (known_from: string, title = 'Night Shift') => ({ title, known_from });
/** Two cards of S1E1 with everything there is on them, and one of S1E9 with a secret. */
const batch = () => ({
  entities: [
    { key: 'ada', kind: 'character', name: 'Ada', subtitle: 'The night nurse', actor: 'Jo Doe', department: 'Ward 3', ...at('S1E1') },
    { key: 'ward', kind: 'place', name: 'Ward 3', ...at('before') },
    { key: 'ghost', kind: 'character', name: 'The Ghost', subtitle: 'Is Ada herself', ...at('S1E9') },
  ],
  facts: [
    { key: 'ada-lamp', about: 'ada', layer: 'visual_cue', content: 'Always the green lamp', ...at('S1E2'), ...sure, source_label: 'Recap', timestamp: '00:14:30' },
    { key: 'ada-dead', about: 'ada', layer: 'on_screen', content: 'Died years ago', ...at('S1E9'), ...sure },
  ],
  edges: [{ key: 'ada-ward', from: 'ada', to: 'ward', label: 'works in', explanation: 'Every night', ...at('S1E1'), ...sure }],
  beats: [
    { key: 'second', name: 'The light goes out', summary: 'All dark', involves: ['ada'], because_of: 'first', ...at('S1E2'), ...sure },
    { key: 'first', name: 'The storm', summary: 'It rains', subtext: 'Nobody else gets wet', involves: ['ada', 'ghost'], ...at('S1E1'), ...sure },
  ],
  briefings: [{ mode: 'prepare', summary: 'A hospital at night', who_to_watch: ['ada'], ...at('before') }],
});

const TABLES = ['entities', 'entity_facts', 'edges', 'timeline_beats', 'space_briefings'];
const everything = async (spaceId: string) => {
  const all = await Promise.all(TABLES.map((table) => db.query(`select * from public.${table} where space_id = $1 order by id`, [spaceId])));
  const { rows } = await db.query('select * from public.spaces where id = $1', [spaceId]);
  return [...all.map((result) => result.rows), rows];
};
const rowOf = async <T = Record<string, unknown>>(table: string, key: string) =>
  (await db.query<T>(`select * from public.${table} where dedup_key = $1`, [key])).rows[0]!;

describe('access tokens', () => {
  const ask = (headers: Record<string, string>, app = createApp(testConfig({ PUBLIC_HOST: 'app.example.com' }))) =>
    app.request('/mcp', {
      method: 'POST',
      headers: { Host: 'app.example.com', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
  const bearer = (secret: string) => ({ Authorization: `Bearer ${secret}` });

  it('lets in a token until it is revoked, and nothing else', async () => {
    const { secret, token } = await newToken(USER_ID);
    expect((await ask(bearer(secret))).status).toBe(200);

    const wrong = `stx_${'a'.repeat(43)}`;
    for (const headers of [{}, bearer(wrong), bearer(secret.slice(0, -1)), { Authorization: secret }, signIn(USER_ID)] as Record<string, string>[]) {
      const res = await ask(headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toMatch(/^Bearer realm="Subtext"/);
    }
    expect((await ask({})).headers.get('WWW-Authenticate')).not.toContain('error=');
    expect((await ask(bearer(wrong))).headers.get('WWW-Authenticate')).toContain('error="invalid_token"');

    // Somebody else can neither see nor revoke it.
    expect(ids((await send(OTHER_USER_ID, 'GET', TOKENS)).json().tokens)).not.toContain(token.id);
    expect((await send(OTHER_USER_ID, 'DELETE', `${TOKENS}/${token.id}`)).status).toBe(404);
    expect((await ask(bearer(secret))).status).toBe(200);

    expect((await send(USER_ID, 'DELETE', `${TOKENS}/${token.id}`)).status).toBe(200);
    expect((await ask(bearer(secret))).status).toBe(401);
    expect(ids((await send(USER_ID, 'GET', TOKENS)).json().tokens)).not.toContain(token.id);
  });

  it('keeps only the hash, and shows the token once', async () => {
    const { secret } = await newToken(USER_ID, ' Phone ');
    expect(secret).toMatch(/^stx_[\w-]{43}$/);
    const { rows } = await db.query('select * from public.mcp_tokens');
    const list = await send(USER_ID, 'GET', TOKENS);
    expect(JSON.stringify(rows) + list.text).not.toContain(secret.slice(9));
    expect(list.json().tokens[0]).toMatchObject({ label: 'Phone', prefix: secret.slice(0, 8), lastUsedAt: null });
  });

  it('stops at 20 that are in use', async () => {
    for (let count = 1; count < 20; count++) {
      expect((await send(USER_ID, 'POST', TOKENS, { label: `${count}` })).status).toBe(201);
    }
    const refused = await send(USER_ID, 'POST', TOKENS, { label: 'One more' });
    expect([refused.status, refused.json().error]).toEqual([409, expect.stringContaining('20 tokens')]);
    const { tokens } = (await send(USER_ID, 'GET', TOKENS)).json();
    expect(tokens).toHaveLength(20);
    await send(USER_ID, 'DELETE', `${TOKENS}/${tokens[0].id}`);
    expect((await send(USER_ID, 'POST', TOKENS, { label: 'One more' })).status).toBe(201);
  });

  it('writes the last use at most once a minute', async () => {
    const { secret, token } = await newToken(USER_ID);
    const lastUse = async () => {
      expect((await ask(bearer(secret))).status).toBe(200);
      return (await db.query<{ last_used_at: Date }>('select last_used_at from public.mcp_tokens where id = $1', [token.id])).rows[0]!.last_used_at.getTime();
    };
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const first = await lastUse();
    vi.setSystemTime(first + 59_000);
    expect(await lastUse()).toBe(first);
    vi.setSystemTime(first + 60_000);
    expect(await lastUse()).toBe(first + 60_000);
  });

  it('refuses another host name, a page of another site, a flood and a huge call', async () => {
    expect((await ask({ ...bearer(mine), Host: 'evil.example' })).status).toBe(403);
    expect((await ask({ ...bearer(mine), Origin: 'https://evil.example' })).status).toBe(403);
    expect((await ask({ ...bearer(mine), Origin: 'https://app.example.com' })).status).toBe(200);
    // The name of the site is not set: nothing but localhost.
    expect((await ask(bearer(mine), createApp(testConfig()))).status).toBe(403);

    const huge = await tool('add_notes', { space_id: randomUUID(), entities: 'x'.repeat(140_000) });
    expect([huge.status, huge.text]).toEqual([413, expect.stringContaining('split the notes')]);

    const app = createApp(testConfig({ PUBLIC_HOST: 'app.example.com' }));
    const answers = [];
    for (let count = 0; count < 121; count++) {
      answers.push((await ask(bearer(mine), app)).status);
    }
    expect([answers[119], answers[120]]).toEqual([200, 429]);
    // Each token has its own count.
    expect((await ask(bearer(theirs), app)).status).toBe(200);
  });
});

describe('tools', () => {
  it('works with the official client, and takes back what it gave out', async () => {
    const app = createApp(testConfig());
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${mine}`, Host: 'localhost' } },
      fetch: async (url, init) => app.request(String(url), init),
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    expect(client.getInstructions()).toContain('list_spaces');
    const { tools } = await client.listTools();
    expect(Object.keys(REQUESTS).sort()).toEqual(tools.map(({ name }) => name).sort());

    const { space_id, series } = await createSpace();
    const call = async (name: string, args: object = {}) => {
      const result = await client.callTool({ name, arguments: { space_id, ...args } });
      const text = (result.content as { text: string }[])[0]!.text;
      expect(result.isError, text).toBeFalsy();
      return JSON.parse(text);
    };
    expect(await call('add_notes', batch())).toEqual({ saved: 9, user_can_see: 7, stored_hidden_until_watched: 2 });

    const { page, pages, ...notes } = await call('read_graph');
    expect([page, pages]).toEqual([1, 1]);
    const { entities, facts, edges, beats, briefings } = batch();
    // A beat keeps quiet about a hidden entity in it. The position is the place in the episode.
    expect(notes).toEqual({
      entities: expect.arrayContaining(entities.slice(0, 2)), facts: [facts[0]], edges, briefings,
      beats: [{ ...beats[1], involves: ['ada'], story_position: 1001.01 }, { ...beats[0], story_position: 1002.01 }],
    });

    // The answer of read_graph is a call of add_notes, and this one changes nothing. Not even the hidden link of the beat.
    const before = await everything(space_id);
    expect(await call('add_notes', notes)).toMatchObject({ saved: 7, user_can_see: 7 });
    expect(await everything(space_id)).toEqual(before);

    const { titles } = await call('get_space');
    expect(titles).toMatchObject([
      { title: 'Night Shift', type: 'series', episodes: { 1: 9, 2: 10 }, user_has_seen: 'up to and including S1E2', notes: { before: 2, S1E1: 3, S1E2: 2 }, hidden_notes: { S1E9: 2 } },
      { title: 'Night Shift: The Film', type: 'film', user_has_seen: 'nothing yet', notes: {}, hidden_notes: {} },
    ]);
    await send(USER_ID, 'PUT', `/api/spaces/${space_id}/titles/${series}/progress`, { status: 'watched' });
    expect((await call('read_graph')).facts.map((fact: { key: string }) => fact.key).sort()).toEqual(['ada-dead', 'ada-lamp']);
    await client.close();
  });

  /** Every tool with a call that works. A new one has to be added here. */
  const REQUESTS: Record<string, (space_id: string) => object> = {
    list_spaces: () => ({}),
    create_space: () => ({ name: 'Another', titles: [{ title: 'Another', type: 'film' }] }),
    get_space: (space_id) => ({ space_id }),
    read_graph: (space_id) => ({ space_id }),
    add_notes: (space_id) => ({ space_id, ...batch() }),
    remove_notes: (space_id) => ({ space_id, entities: ['ada'], briefings: [{ mode: 'prepare', ...at('before') }] }),
  };

  it("does not reach somebody else's space with any tool", async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    const before = await everything(space_id);
    for (const [name, request] of Object.entries(REQUESTS)) {
      const answer = await callTool(theirs, name, request(space_id));
      if ('space_id' in request(space_id)) {
        expect([answer.isError, answer.text], name).toEqual([true, 'Space not found']);
      } else {
        expect(answer.text, name).not.toContain(space_id);
      }
    }
    expect(await everything(space_id)).toEqual(before);
    // The new one belongs to who asked for it.
    expect((await callTool(theirs, 'list_spaces')).json().spaces.map((space: { name: string }) => space.name)).toEqual(['Another']);
    for (const [name, request] of Object.entries(REQUESTS)) {
      expect((await tool(name, request(space_id))).isError, name).toBe(false);
    }
  });

  it('stores nothing of a call with a mistake in it, and names every one', async () => {
    const { space_id } = await createSpace();
    const before = await everything(space_id);
    const send = (changes: object) => tool('add_notes', { space_id, ...batch(), ...changes });
    const fact = batch().facts[0]!;

    const many = await send({
      entities: [...batch().entities, { key: 'ada', kind: 'motif', name: 'Twice', ...at('S1E1') }, { key: 'late', kind: 'motif', name: 'Late', ...at('S1E10') }],
      facts: [fact, { ...fact, key: 'lost', about: 'nobody' }, { ...fact, key: 'film-fact', known_from: 'film' }, { ...fact, key: 'which', title: undefined }],
      edges: [{ key: 'loop', from: 'ada', to: 'ada', label: 'is', ...at('S1E1'), ...sure }],
      beats: [{ key: 'alone', name: 'X', summary: 'X', because_of: 'nothing', ...at('S1E1', 'Night Shift: The Film'), ...sure }],
    });
    expect(many.isError).toBe(true);
    for (const line of [
      'entities "ada": this key is in the call twice',
      'entities "late": Season 1 of Night Shift has 9 episodes',
      'facts "lost": no entity "nobody" in this call or among the notes you can read',
      'facts "film-fact": "Night Shift" is a series, so known_from is "before" or an episode like "S1E3"',
      'facts "which": say in "title" which one it is: "Night Shift", "Night Shift: The Film"',
      'edges "loop": "from" and "to" are the same entity',
      'beats "alone": "Night Shift: The Film" is a film, so known_from is "before" or "film"',
    ]) {
      expect(many.text).toContain(line);
    }

    for (const [changes, message] of [
      [{ facts: [{ ...fact, source_url: undefined }] }, 'facts.0.source_url: "confirmed" needs a source_url'],
      [{ facts: [{ ...fact, source_url: 'javascript:alert(1)' }] }, 'facts.0.source_url'],
      [{ facts: [{ ...fact, content: 'a\0b' }] }, 'facts.0.content'],
      [{ facts: [{ ...fact, season: 1 }] }, 'season'],
      [{ entities: [{ key: 'Ada B', kind: 'motif', name: 'X', ...at('S1E1') }] }, 'mark-scout'],
    ] as const) {
      const answer = await send(changes);
      expect([answer.isError, answer.text], message).toEqual([true, expect.stringContaining(message)]);
    }
    expect(await everything(space_id)).toEqual(before);
  });

  it('changes nothing when a call is repeated, and updates by key', async () => {
    const { space_id } = await createSpace();
    const first = await tool('add_notes', { space_id, ...batch() });
    const before = await everything(space_id);
    expect((await tool('add_notes', { space_id, ...batch() })).text).toBe(first.text);
    expect(await everything(space_id)).toEqual(before);

    const { entities, facts } = batch();
    const { subtitle: _left, actor: _out, ...ada } = entities[0] as Record<string, unknown>;
    await tool('add_notes', { space_id, entities: [{ ...ada, name: 'Ada L.', department: null }], facts: [{ ...facts[0], content: 'A red lamp' }] });
    expect(await rowOf('entities', 'ada')).toMatchObject({ name: 'Ada L.', subtitle: 'The night nurse', actor_name: 'Jo Doe', department: null });
    expect(await rowOf('entity_facts', 'ada-lamp')).toMatchObject({ content: 'A red lamp', source_label: 'Recap' });
    const counts = (rows: unknown[][]) => rows.map((list) => list.length);
    expect(counts(await everything(space_id))).toEqual(counts(before));
  });

  it('keeps the real debut of somebody the user knows from another title, when a model sends back what it read', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', {
      space_id,
      entities: [{ key: 'guest', kind: 'character', name: 'Guest', subtitle: 'The killer in the film', ...at('film', 'Night Shift: The Film') }],
      facts: [{ key: 'guest-calls', about: 'guest', layer: 'on_screen', content: 'Calls once', ...at('S1E2'), ...sure }],
    });
    const before = await everything(space_id);
    const { entities } = (await tool('read_graph', { space_id })).json();
    expect(entities).toEqual([{ key: 'guest', kind: 'character', name: 'Guest', ...at('S1E2') }]);
    await tool('add_notes', { space_id, entities });
    expect(await everything(space_id)).toEqual(before);
  });

  it('leaves alone what the user wrote by hand', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    for (const table of TABLES) {
      await db.query(`update public.${table} set is_manual = true where space_id = $1`, [space_id]);
    }
    const [{ id }, before] = [await rowOf('entities', 'ada'), await everything(space_id)];

    const other = batch();
    const changed = {
      entities: other.entities.slice(0, 2).map((card) => ({ ...card, name: 'Mine now' })),
      facts: [{ ...other.facts[0], content: 'Mine now' }],
      edges: [{ ...other.edges[0], label: 'mine now' }],
      beats: other.beats.map((beat) => ({ ...beat, name: 'Mine now', because_of: undefined, involves: [] })),
      briefings: [{ ...other.briefings[0], summary: 'Mine now' }],
    };
    const answer = (await tool('add_notes', { space_id, ...changed })).json();
    expect(answer).toMatchObject({ saved: 0, kept_as_user_wrote: ['entities: ada', 'entities: ward', 'facts: ada-lamp', 'edges: ada-ward', 'beats: second', 'beats: first', 'briefings: prepare Night Shift before'] });
    const keys = { entities: ['ada', 'ward'], facts: ['ada-lamp'], edges: ['ada-ward'], beats: ['first', 'second'], briefings: [{ mode: 'prepare', ...at('before') }] };
    expect((await tool('remove_notes', { space_id, ...keys })).json()).toMatchObject({ removed: 0 });
    expect(await everything(space_id)).toEqual(before);

    // A card of a model, with one note of the user on it, stays too.
    await db.query('update public.entities set is_manual = false where id = $1', [id]);
    expect((await tool('remove_notes', { space_id, entities: ['ada'] })).json()).toEqual({ removed: 0, kept_as_user_wrote: ['entities: ada'] });
    // And a model can build on what the user wrote, by the key it reads.
    const own = await send(USER_ID, 'POST', `/api/spaces/${space_id}/entities`, {
      kind: 'motif', name: 'Rain', debutTitleId: (await rowOf('entities', 'ward')).debut_title_id, debutSeason: 0, debutEpisode: 0,
    });
    const { key } = (await tool('read_graph', { space_id })).json().entities.find((card: { name: string }) => card.name === 'Rain');
    expect(key).toBe(`manual:${own.json().entity.id}`);
    expect((await tool('add_notes', { space_id, facts: [{ ...other.facts[0], key: 'rain-again', about: key }] })).isError).toBe(false);
  });

  it('gives nothing away about a key that a hidden note has', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    const fact = { ...batch().facts[0]!, key: 'new' };
    // As a reference, to remove, and on its own: the same words as for a key that nobody has.
    for (const call of [
      (key: string) => tool('add_notes', { space_id, facts: [{ ...fact, about: key }] }),
      (key: string) => tool('add_notes', { space_id, edges: [{ key: 'new', from: 'ada', to: key, label: 'is', ...at('S1E1'), ...sure }] }),
      (key: string) => tool('add_notes', { space_id, briefings: [{ mode: 'debrief', summary: 'X', who_to_watch: [key], ...at('S1E1') }] }),
      (key: string) => tool('remove_notes', { space_id, entities: [key], facts: [key], beats: [key] }),
    ]) {
      const before = await everything(space_id);
      expect((await call('ghost')).text.replaceAll('ghost', 'KEY')).toBe((await call('spook')).text.replaceAll('spook', 'KEY'));
      expect(await everything(space_id)).toEqual(before);
    }

    // The key goes to a card that can be seen. What was hidden in it does not come out, also not as something left out.
    const seen = await tool('add_notes', { space_id, entities: [{ key: 'ghost', kind: 'character', name: 'A shadow', ...at('S1E1') }] });
    expect(seen.json()).toEqual({ saved: 1, user_can_see: 1, stored_hidden_until_watched: 0 });
    const { entities } = (await tool('read_graph', { space_id })).json();
    expect(entities.find((card: { key: string }) => card.key === 'ghost')).toEqual({ key: 'ghost', kind: 'character', name: 'A shadow', ...at('S1E1') });
  });

  it('removes a card without losing or mentioning what is still hidden on it', async () => {
    const { space_id, series } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    expect((await tool('remove_notes', { space_id, entities: ['ada', 'ward'] })).json()).toEqual({ removed: 2 });
    expect((await tool('read_graph', { space_id })).text).not.toContain('Ada');
    await send(USER_ID, 'PUT', `/api/spaces/${space_id}/titles/${series}/progress`, { status: 'watched' });
    const later = (await tool('read_graph', { space_id })).json();
    expect(later.facts.map((fact: { key: string }) => fact.key)).toEqual(['ada-dead']);
    expect(later.entities.map((card: { key: string }) => card.key).sort()).toEqual(['ada', 'ghost']);
  });

  it('neither gives out nor overwrites what came from TMDB', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    await db.query("update public.entities set tmdb_person_id = 77123, actor_profile_path = '/face.jpg', actor_name = 'From Tmdb' where dedup_key = 'ada'");
    const text = (await tool('read_graph', { space_id })).text + (await tool('get_space', { space_id })).text;
    expect(['77123', 'face.jpg', 'From Tmdb'].filter((secret) => text.includes(secret))).toEqual([]);
    await tool('add_notes', { space_id, ...batch() });
    expect(await rowOf('entities', 'ada')).toMatchObject({ actor_name: 'From Tmdb', tmdb_person_id: 77123 });
  });

  it('shows up in the open space at once', async () => {
    const { space_id } = await createSpace();
    const stream = (await createApp(testConfig()).request(`/api/spaces/${space_id}/events`, { headers: signIn(USER_ID) })).body!.getReader();
    const next = async () => new TextDecoder().decode((await stream.read()).value);
    const first = await next();
    const second = next();
    await tool('add_notes', { space_id, ...batch() });
    expect(await second).toMatch(/^data: \{"type":"space_updated"/);
    expect(await second).not.toBe(first);
    await stream.cancel();
  });

  it('reads a large space in pages, with every note once', async () => {
    const { space_id, series } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    const { id: entity_id } = await rowOf<{ id: string }>('entities', 'ada');
    await insertRows(db, 'entity_facts', Array.from({ length: 60 }, (_, index) => ({
      id: randomUUID(), entity_id, space_id, user_id: USER_ID, dedup_key: `long-${index}`, layer: 'subtext', content: 'x'.repeat(1000),
      confidence: 'interpretation', source_title_id: series, source_season: 1, source_episode: 1,
    })));
    const { pages } = (await tool('read_graph', { space_id })).json();
    const keys = [];
    for (let page = 1; page <= pages; page++) {
      const answer = await tool('read_graph', { space_id, page });
      expect(answer.text.length).toBeLessThan(30_000);
      keys.push(...(answer.json().facts ?? []).map((fact: { key: string }) => fact.key));
    }
    expect(pages).toBeGreaterThan(2);
    expect([new Set(keys).size, keys.length]).toEqual([61, 61]);
    expect((await tool('read_graph', { space_id, page: pages + 1 })).text).toBe(`There are only ${pages} pages.`);
  });

  it('does not make the same space twice', async () => {
    const { space_id } = await createSpace();
    const again = await tool('create_space', { name: 'night shift', titles: [{ title: 'Night Shift', type: 'film' }] });
    expect([again.isError, again.text]).toEqual([true, expect.stringContaining(space_id)]);
    expect((await tool('list_spaces', {})).json().spaces).toHaveLength(1);
  });
});
