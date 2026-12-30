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
    { key: 'ada-lamp-s1e2', about: 'ada', layer: 'visual_cue', content: 'Always the green lamp', ...at('S1E2'), ...sure, source_label: 'Recap', timestamp: '00:14:30' },
    { key: 'ada-dead-s1e9', about: 'ada', layer: 'on_screen', content: 'Died years ago', ...at('S1E9'), ...sure },
  ],
  edges: [{ key: 'ada-ward-s1e1', from: 'ada', to: 'ward', label: 'works in', explanation: 'Every night', ...at('S1E1'), ...sure }],
  beats: [
    { key: 'second-s1e2', name: 'The light goes out', summary: 'All dark', involves: ['ada'], because_of: 'first-s1e1', ...at('S1E2'), ...sure },
    { key: 'first-s1e1', name: 'The storm', summary: 'It rains', subtext: 'Nobody else gets wet', involves: ['ada', 'ghost'], ...at('S1E1'), ...sure },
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

  it('stops a flood of wrong tokens, and nobody else behind the same address', async () => {
    const app = createApp(testConfig({ PUBLIC_HOST: 'app.example.com' }));
    const from = (address: string, secret: string) => ask({ ...bearer(secret), 'CF-Connecting-IP': address }, app);
    // At once: none of them is answered before the others come in.
    const right = await Promise.all(Array.from({ length: 80 }, () => from('192.0.2.1', mine)));
    expect(right.filter(({ status }) => status !== 200)).toEqual([]);
    const answers = [];
    for (let count = 0; count < 61; count++) {
      answers.push((await from('192.0.2.1', `stx_${'a'.repeat(43)}`)).status);
    }
    expect([answers[59], answers[60]]).toEqual([401, 429]);
    expect((await from('192.0.2.1', mine)).status).toBe(200);
    expect((await from('192.0.2.2', `stx_${'a'.repeat(43)}`)).status).toBe(401);
  });

  it('refuses a list of calls, which would count as one for the limit', async () => {
    const { space_id } = await createSpace();
    const before = await everything(space_id);
    const one = { jsonrpc: '2.0', method: 'tools/call', params: { name: 'add_notes', arguments: { space_id, ...batch() } } };
    const res = await createApp(testConfig()).request('/mcp', {
      method: 'POST',
      headers: { Host: 'localhost', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...bearer(mine) },
      body: ` \n${JSON.stringify([{ ...one, id: 1 }, { ...one, id: 2 }])}`,
    });
    expect(res.status).toBe(400);
    expect(await everything(space_id)).toEqual(before);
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
    // Two chats that both send "anna" make one card of two persons. Only this text keeps them from it.
    const { entities: cards } = tools.find(({ name }) => name === 'add_notes')!.inputSchema.properties as Record<string, { items: { properties: { key: { description: string } } } }>;
    expect(cards!.items.properties.key.description).toContain('a different person or thing with the same name needs another key');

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
    expect((await call('read_graph')).facts.map((fact: { key: string }) => fact.key).sort()).toEqual(['ada-dead-s1e9', 'ada-lamp-s1e2']);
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
      facts: [fact, { ...fact, key: 'lost-s1e2', about: 'nobody' }, { ...fact, key: 'fact-film', known_from: 'film' }, { ...fact, key: 'which-s1e2', title: undefined }],
      edges: [{ key: 'loop-s1e1', from: 'ada', to: 'ada', label: 'is', ...at('S1E1'), ...sure }],
      beats: [{ key: 'alone-s1e1', name: 'X', summary: 'X', because_of: 'nothing', ...at('S1E1', 'Night Shift: The Film'), ...sure }],
    });
    expect(many.isError).toBe(true);
    for (const line of [
      'entities "ada": this key is in the call twice',
      'entities "late": Season 1 of Night Shift has 9 episodes',
      'facts "lost-s1e2": no entity "nobody" in this call or among the notes you can read',
      'facts "fact-film": "Night Shift" is a series, so known_from is "before" or an episode like "S1E3"',
      'facts "which-s1e2": say in "title" which one it is: "Night Shift", "Night Shift: The Film"',
      'edges "loop-s1e1": "from" and "to" are the same entity',
      'beats "alone-s1e1": "Night Shift: The Film" is a film, so known_from is "before" or "film"',
    ]) {
      expect(many.text).toContain(line);
    }

    for (const [changes, message] of [
      [{ facts: [{ ...fact, source_url: undefined }] }, 'facts.0.source_url: "confirmed" needs a source_url'],
      [{ facts: [{ ...fact, source_url: 'javascript:alert(1)' }] }, 'facts.0.source_url'],
      [{ facts: [{ ...fact, content: 'a\0b' }] }, 'facts.0.content'],
      [{ facts: [{ ...fact, season: 1 }] }, 'season'],
      [{ facts: [{ ...fact, known_from: 'S01E03' }] }, 'facts.0.key: must end with known_from: "ada-lamp-s1e3"'],
      [{ beats: [{ ...batch().beats[1], key: 'storm' }] }, 'beats.0.key: must end with known_from: "storm-s1e1"'],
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
    expect(await rowOf('entity_facts', 'ada-lamp-s1e2')).toMatchObject({ content: 'A red lamp', source_label: 'Recap' });
    const counts = (rows: unknown[][]) => rows.map((list) => list.length);
    expect(counts(await everything(space_id))).toEqual(counts(before));
  });

  it('keeps the real debut of somebody the user knows from another title, when a model sends back what it read', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', {
      space_id,
      entities: [{ key: 'guest', kind: 'character', name: 'Guest', subtitle: 'The killer in the film', ...at('film', 'Night Shift: The Film') }],
      facts: [{ key: 'guest-calls-s1e2', about: 'guest', layer: 'on_screen', content: 'Calls once', ...at('S1E2'), ...sure }],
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
    expect(answer).toMatchObject({ saved: 0, kept_as_user_wrote: ['entities: ada', 'entities: ward', 'facts: ada-lamp-s1e2', 'edges: ada-ward-s1e1', 'beats: second-s1e2', 'beats: first-s1e1', 'briefings: prepare Night Shift before'] });
    const keys = { entities: ['ada', 'ward'], facts: ['ada-lamp-s1e2'], edges: ['ada-ward-s1e1'], beats: ['first-s1e1', 'second-s1e2'], briefings: [{ mode: 'prepare', ...at('before') }] };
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
    expect((await tool('add_notes', { space_id, facts: [{ ...other.facts[0], key: 'rain-again-s1e2', about: key }] })).isError).toBe(false);
  });

  it('keeps a card and a beat that something of the user points to, and names it only when that can be seen', async () => {
    const { space_id, series } = await createSpace();
    await tool('add_notes', { space_id, ...batch(), beats: [...batch().beats, { ...batch().beats[0]!, key: 'third-s1e2', because_of: 'second-s1e2' }] });
    const id = async (table: string, key: string) => (await rowOf<{ id: string }>(table, key)).id;
    const own = async (table: string, values: object) => {
      const row = { id: randomUUID(), space_id, user_id: USER_ID, is_manual: true, ...values };
      const more = { confidence: 'confirmed', dedup_key: `manual:${row.id}`, created_at: new Date() };
      await insertRows(db, table, [table === 'space_briefings' ? row : { ...row, ...more }]);
    };
    const [ada, ward, first, second] = [
      await id('entities', 'ada'), await id('entities', 'ward'), await id('timeline_beats', 'first-s1e1'), await id('timeline_beats', 'second-s1e2'),
    ];
    const episode = (number: number) => ({ title_id: series, season: 1, episode: number });
    await own('timeline_beats', { ...episode(2), title: 'Mine', summary: 'Mine', cause_beat_id: first, linked_entity_ids: [ada] });
    await own('timeline_beats', { ...episode(8), title: 'My secret', summary: 'My secret', cause_beat_id: second, linked_entity_ids: [ward] });

    const before = await everything(space_id);
    const answer = await tool('remove_notes', { space_id, entities: ['ada', 'ward'], beats: ['first-s1e1', 'second-s1e2'] });
    expect(answer.json()).toEqual({ removed: 0, kept_as_user_wrote: ['beats: first-s1e1', 'entities: ada'], some_kept_for_hidden_notes: true });
    expect(await everything(space_id)).toEqual(before);

    // The same for a briefing and an edge.
    await db.query('delete from public.timeline_beats where is_manual');
    const { briefings: _none, ...noBriefing } = batch();
    await db.query('delete from public.space_briefings');
    await own('space_briefings', { ...episode(1), mode: 'debrief', summary: 'Mine', spotlight_entity_ids: [ada] });
    await own('edges', { from_entity_id: ward, to_entity_id: await id('entities', 'ghost'), label: 'mine', source_title_id: series, source_season: 1, source_episode: 9 });
    expect((await tool('remove_notes', { space_id, entities: ['ada', 'ward'] })).json()).toEqual({ removed: 0, kept_as_user_wrote: ['entities: ada'], some_kept_for_hidden_notes: true });

    // A hidden note of a model loses its link: said, but not which one.
    await tool('add_notes', { space_id, ...noBriefing, beats: [{ ...batch().beats[0]!, key: 'later-s1e9', known_from: 'S1E9', because_of: 'third-s1e2' }, { ...batch().beats[0]!, key: 'third-s1e2', because_of: null }] });
    expect((await tool('remove_notes', { space_id, beats: ['third-s1e2'] })).json()).toEqual({ removed: 1, hidden_notes_lost_a_link: true });
    expect((await rowOf('timeline_beats', 'later-s1e9')).cause_beat_id).toBeNull();
  });

  it('does not put a card out of sight that the user wrote something on', async () => {
    const { space_id, series } = await createSpace();
    // One note on it is all that shows this card: its own debut is in a film the user has not seen.
    const seen = { key: 'ghost-seen-s1e2', about: 'ghost', layer: 'visual_cue', content: 'A coat', ...at('S1E2'), ...sure };
    const { entities, ...rest } = batch();
    const inFilm = entities.map((card) => (card.key === 'ghost' ? { ...card, ...at('film', 'Night Shift: The Film') } : card));
    await tool('add_notes', { space_id, ...rest, entities: inFilm, facts: [seen] });
    const [ghost, ward] = [await rowOf('entities', 'ghost'), await rowOf('entities', 'ward')];
    const place = { sourceTitleId: series, sourceSeason: 1, sourceEpisode: 1 };
    await send(USER_ID, 'POST', `/api/spaces/${space_id}/edges`, { fromEntityId: ghost.id, toEntityId: ward.id, label: 'mine', confidence: 'confirmed', ...place });
    const before = await everything(space_id);
    const refused = await tool('add_notes', { space_id, facts: [{ ...seen, about: 'ada' }] });
    expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('entities "ghost": the user wrote something on this card')]);
    expect((await tool('remove_notes', { space_id, facts: ['ghost-seen-s1e2'] })).json()).toEqual({ removed: 0, kept_as_user_wrote: ['facts: ghost-seen-s1e2'] });
    expect(await everything(space_id)).toEqual(before);
  });

  it('does not show today what was sent about a card for a later episode', async () => {
    const { space_id } = await createSpace();
    const film = at('film', 'Night Shift: The Film');
    // The second one is only known from a note: its own debut is in a film the user has not seen.
    await tool('add_notes', {
      space_id,
      entities: [{ key: 'selvig', kind: 'character', name: 'Mrs. Selvig', subtitle: 'The neighbour', ...at('S1E1') }, { key: 'guest', kind: 'character', name: 'Guest', ...film }],
      facts: ['selvig', 'guest'].map((about) => ({ key: `${about}-door-s1e1`, about, layer: 'on_screen', content: 'At the door', ...at('S1E1'), ...sure })),
    });
    const before = await everything(space_id);
    const later = { key: 'selvig-boss-s1e9', about: 'selvig', layer: 'on_screen', content: 'She is Harmony Cobel', ...at('S1E9'), ...sure };
    for (const card of [
      { key: 'selvig', kind: 'character', name: 'Harmony Cobel, the boss in disguise', ...at('S1E9') },
      { key: 'selvig', kind: 'character', name: 'Mrs. Selvig', ...at('S1E9') }, // Would only lose its subtitle.
      { key: 'guest', kind: 'faction', name: 'The killer', ...film },
      { key: 'guest', kind: 'character', name: 'Guest', subtitle: 'The killer', ...film },
    ]) {
      const refused = await tool('add_notes', { space_id, entities: [card], facts: [later] });
      expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining(`entities "${card.key}": the user can see this card already`)]);
      // Not where it really belongs: that would tell that there is more.
      expect(refused.text).not.toMatch(/film|S1E/i);
    }
    expect(await everything(space_id)).toEqual(before);
    // The way that the refusal names works.
    expect((await tool('add_notes', { space_id, facts: [later] })).json()).toEqual({ saved: 1, user_can_see: 0, stored_hidden_until_watched: 1 });
  });

  it('does not let a card show the name of a later episode through a note of an earlier one', async () => {
    const { space_id } = await createSpace();
    const early = { key: 'selvig-door-s1e4', about: 'selvig', layer: 'on_screen', content: 'At the door', ...at('S1E4'), ...sure };
    const cobel = { key: 'selvig', kind: 'character', name: 'Harmony Cobel', ...at('S1E9') };
    const refused = await tool('add_notes', { space_id, entities: [cobel], facts: [early] });
    expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('entities "selvig": the fact "selvig-door-s1e4" is known before')]);

    // The same in two calls. The card stays as it was, and its answer does not tell why.
    const film = at('film', 'Night Shift: The Film');
    await tool('add_notes', { space_id, entities: [{ ...cobel, name: 'The neighbour', ...film }], facts: [early] });
    expect((await tool('add_notes', { space_id, entities: [cobel] })).json()).toMatchObject({ saved: 1 });
    expect(await rowOf('entities', 'selvig')).toMatchObject({ name: 'The neighbour' });
  });

  it('does not let a card show texts before anything about it is known', async () => {
    const { space_id } = await createSpace();
    const bo = { key: 'bo', kind: 'character', name: 'Bo', subtitle: 'Brother of Ada', ...at('S1E1') };
    const fact = { key: 'bo-brother-s1e2', about: 'bo', layer: 'on_screen', content: 'He is her brother', ...at('S1E2'), ...sure };
    const refused = await tool('add_notes', { space_id, entities: [bo], facts: [fact] });
    expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('entities "bo": its subtitle and department would show before')]);
    // Both ways out that it names.
    expect((await tool('add_notes', { space_id, entities: [{ ...bo, ...at('S1E2') }], facts: [fact] })).isError).toBe(false);
    const seen = { ...fact, key: 'bo-door-s1e1', content: 'At the door', ...at('S1E1') };
    expect((await tool('add_notes', { space_id, entities: [{ ...bo, key: 'bo-2', subtitle: 'At the door' }], facts: [{ ...fact, about: 'bo-2', key: 'bo-2-s1e2' }, { ...seen, about: 'bo-2' }] })).isError).toBe(false);
  });

  it('does not lose a hidden note to another chat', async () => {
    const { space_id } = (await tool('create_space', { name: 'Two', titles: [{ title: 'One', type: 'film' }, { title: 'Two', type: 'film' }] })).json();
    const hero = { key: 'hero', kind: 'character', name: 'Hero', ...at('before', 'One') };
    const fact = (title: string, content: string) => ({ key: 'opening-film', about: 'hero', layer: 'on_screen', content, ...at('film', title), ...sure });
    const contents = async () =>
      (await db.query<{ content: string }>('select content from public.entity_facts where space_id = $1 order by created_at', [space_id])).rows.map((row) => row.content);
    for (const [title, content] of [['One', 'A door'], ['Two', 'A window'], ['Two', 'A window, open']] as const) {
      expect((await tool('add_notes', { space_id, entities: [hero], facts: [fact(title, content)] })).text).toBe('{"saved":2,"user_can_see":1,"stored_hidden_until_watched":1}');
    }
    expect(await contents()).toEqual(['A door', 'A window, open']);
    // And back again, as two chats do that take turns.
    for (const [title, content] of [['One', 'A door'], ['Two', 'A window'], ['One', 'A door, closed'], ['Two', 'A window, open']] as const) {
      expect((await tool('add_notes', { space_id, entities: [hero], facts: [fact(title, content)] })).text).toBe('{"saved":2,"user_can_see":1,"stored_hidden_until_watched":1}');
    }
    expect(await contents()).toEqual(['A door, closed', 'A window, open']);

    // Where the note can be read, the model hears about it.
    const { space } = (await send(USER_ID, 'GET', `/api/spaces/${space_id}`)).json() as { space: SpaceDetail };
    for (const { id } of space.titles) {
      await send(USER_ID, 'PUT', `/api/spaces/${space_id}/titles/${id}/progress`, { status: 'watched' });
    }
    const refused = await tool('add_notes', { space_id, facts: [fact('One', 'A roof')] });
    expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('this key belongs to a note of "Two"')]);
    expect(await contents()).toEqual(['A door, closed', 'A window, open']);
    // And the first one got a key that a tool takes.
    const [first] = (await tool('read_graph', { space_id })).json().facts;
    expect((await tool('add_notes', { space_id, facts: [{ ...first, content: 'A red door' }] })).isError).toBe(false);
    expect(await contents()).toEqual(['A red door', 'A window, open']);
  });

  it('never makes a hidden card later than it was', async () => {
    const { space_id } = await createSpace();
    const twin = { key: 'twin', kind: 'character', name: 'The sister', subtitle: 'Runs the bar', ...at('S1E5') };
    await tool('add_notes', { space_id, entities: [twin] });
    // What it says for S1E9 would be too early in S1E5.
    await tool('add_notes', { space_id, entities: [{ ...twin, name: 'Ada herself', subtitle: 'There is no sister', ...at('S1E9') }] });
    expect(await rowOf('entities', 'twin')).toMatchObject({ debut_episode: 5, name: 'The sister', subtitle: 'Runs the bar' });
    await tool('add_notes', { space_id, entities: [{ ...twin, name: 'A woman', ...at('S1E4') }] });
    expect(await rowOf('entities', 'twin')).toMatchObject({ debut_episode: 4, name: 'A woman' });

    // Removed, but with notes on it that are still hidden: back with the first of them, whatever their order here.
    const fact = { about: 'ada', layer: 'subtext', content: 'X', ...sure };
    await tool('add_notes', { space_id, ...batch(), facts: [{ ...fact, key: 'x-s2e1', ...at('S2E1') }, { ...fact, key: 'x-s1e6', ...at('S1E6') }] });
    await tool('remove_notes', { space_id, entities: ['ada'] });
    expect(await rowOf('entities', 'ada')).toMatchObject({ debut_season: 1, debut_episode: 6 });
  });

  it('takes the cause of a beat away with null, and keeps it when nothing is said', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    const { because_of: _cause, ...second } = batch().beats[0] as Record<string, unknown>;
    const cause = async () => (await rowOf('timeline_beats', 'second-s1e2')).cause_beat_id;
    await tool('add_notes', { space_id, beats: [second] });
    expect(await cause()).toBe((await rowOf('timeline_beats', 'first-s1e1')).id);
    await tool('add_notes', { space_id, beats: [{ ...second, because_of: null }] });
    expect(await cause()).toBeNull();
  });

  it('gives the beats of one episode in the order in which they were sent', async () => {
    const { space_id } = await createSpace();
    const keys = Array.from({ length: 12 }, (_, index) => `beat-${index}-s1e1`);
    // All at one position: nothing but their creation can tell them apart.
    await tool('add_notes', { space_id, beats: keys.map((key) => ({ key, name: key, summary: 'X', story_position: 1, ...at('S1E1'), ...sure })) });
    expect((await tool('read_graph', { space_id })).json().beats.map((beat: { key: string }) => beat.key)).toEqual(keys);
    const { beats } = (await send(USER_ID, 'GET', `/api/spaces/${space_id}/timeline`)).json();
    expect(beats.map((beat: { title: string }) => beat.title)).toEqual(keys);
  });

  it('never quotes the database', async () => {
    const { space_id } = await createSpace();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const code of ['XX000', '23505']) {
      serveSupabase(db, async () => {
        throw Object.assign(new Error('Key (dedup_key)=(ghost) is the secret'), { code });
      });
      for (const [name, request] of Object.entries(REQUESTS)) {
        const answer = await tool(name, request(space_id));
        // This one asks the table, and no function that fails here.
        if (name === 'list_spaces') continue;
        expect(answer.isError, name).toBe(true);
        expect(answer.text, name).not.toMatch(/secret|ghost|dedup/);
      }
    }
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('XX000');
    expect(logged).not.toMatch(/secret|ghost|dedup/);
  });

  it('gives nothing away about a key that a hidden note has', async () => {
    const { space_id } = await createSpace();
    await tool('add_notes', { space_id, ...batch() });
    const fact = { ...batch().facts[0]!, key: 'new-s1e2' };
    // As a reference, to remove, and on its own: the same words as for a key that nobody has.
    for (const call of [
      (key: string) => tool('add_notes', { space_id, facts: [{ ...fact, about: key }] }),
      (key: string) => tool('add_notes', { space_id, edges: [{ key: 'new-s1e1', from: 'ada', to: key, label: 'is', ...at('S1E1'), ...sure }] }),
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
    expect(later.facts.map((fact: { key: string }) => fact.key)).toEqual(['ada-dead-s1e9']);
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

    // A hidden card comes out when a model sends its key for now, or a note on it for now. The person in it does not.
    const face = { tmdb_person_id: null, actor_profile_path: null, actor_name: null };
    const ghost = { key: 'ghost', kind: 'character', name: 'A shadow' };
    const seen = { key: 'ghost-seen-s1e2', about: 'ghost', layer: 'visual_cue', content: 'A coat', ...at('S1E2'), ...sure };
    const film = at('film', 'Night Shift: The Film');
    for (const call of [{ entities: [{ ...ghost, ...at('S1E1') }] }, { entities: [{ ...ghost, ...film }], facts: [seen] }]) {
      await db.query("delete from public.entities where dedup_key = 'ghost'");
      await tool('add_notes', { space_id, ...batch() });
      await db.query("update public.entities set tmdb_person_id = 88123, actor_profile_path = '/ghost.jpg', actor_name = 'Ghost actor' where dedup_key = 'ghost'");
      await tool('add_notes', { space_id, ...call });
      expect(await rowOf('entities', 'ghost')).toMatchObject({ name: 'A shadow', ...face });
      expect((await send(USER_ID, 'GET', `/api/spaces/${space_id}/graph`)).text).not.toMatch(/ghost\.jpg|Ghost actor|88123/);
    }

    // The same for an actor that a model had put there.
    await db.query("delete from public.entities where dedup_key = 'ghost'");
    await tool('add_notes', { space_id, entities: [{ ...ghost, actor: 'Secret actor', ...film }] });
    await tool('add_notes', { space_id, entities: [{ ...ghost, ...film }], facts: [seen] });
    expect((await tool('read_graph', { space_id })).text).not.toContain('Secret actor');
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
      id: randomUUID(), entity_id, space_id, user_id: USER_ID, dedup_key: `long-${index}-s1e1`, layer: 'subtext', content: 'x'.repeat(1000),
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
