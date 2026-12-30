import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSources, type SourceText, type SourceTitle } from './index.js';
import { plain, sections, sentences, templates } from './wikitext.js';

interface Episode {
  name: string;
  season: number;
  number: number;
  url: string;
  airdate: string;
  airstamp: string | null;
  summary: string | null;
}
interface Answers {
  search: Record<string, unknown[]>;
  episodes: Record<string, Episode[]>;
  wikipedia: Record<string, string>;
}

const saved = JSON.parse(readFileSync(new URL('./fixtures/answers.json', import.meta.url), 'utf8')) as Answers;

let answers: Answers;
let asked: URL[];

/** The two services as they answered, or whatever a test made of them. */
function serve(url: URL): Response {
  asked.push(url);
  if (url.host === 'api.tvmaze.com') {
    if (url.pathname === '/search/shows') {
      return Response.json(answers.search[url.searchParams.get('q')!] ?? []);
    }
    const episodes = answers.episodes[url.pathname.split('/')[2]!];
    return episodes ? Response.json(episodes) : new Response(null, { status: 404 });
  }
  const pages = url.searchParams
    .get('titles')!
    .split('|')
    .map((title) => {
      const content = answers.wikipedia[title];
      return content === undefined ? { title, missing: true } : { title, revisions: [{ slots: { main: { content } } }] };
    });
  return Response.json({ query: { pages } });
}

beforeEach(() => {
  answers = structuredClone(saved);
  asked = [];
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => serve(url)));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const load = (title: SourceTitle, status: 'not_started' | 'in_progress' | 'watched', season = 0, episode = 0) =>
  createSources({ publicHost: 'app.example.com' }).loadSources(title, { status, season, episode });

const title = (mediaType: 'tv' | 'movie', name: string, releaseYear: number, counts: number[] = []): SourceTitle => ({
  mediaType,
  title: name,
  releaseYear,
  tvmazeId: null,
  wikipediaSlug: null,
  totalSeasons: counts.length,
  episodeCounts: Object.fromEntries(counts.map((count, index) => [String(index + 1), count])),
});

const BREAKING_BAD = title('tv', 'Breaking Bad', 2008, [7, 3]);
const CHERNOBYL = title('tv', 'Chernobyl', 2019, [5]);
const SHERLOCK = title('tv', 'Sherlock', 2010, [3, 3, 3, 3]);
const OFFICE = title('tv', 'The Office', 2005, [6, 22, 23, 14]);
const DUNE = title('movie', 'Dune', 2021);

const at = (texts: SourceText[], source?: SourceText['source']) =>
  [...new Set(texts.filter((text) => !source || text.source === source).map((text) => `${text.season}x${text.episode}`))];

const CHERNOBYL_PAGE = 'Chernobyl (miniseries)';
const edit = (page: string, from: RegExp, to: string | ((found: string, ...groups: string[]) => string)) => {
  expect(answers.wikipedia[page]).toMatch(new RegExp(from.source, from.flags.replace('g', '')));
  answers.wikipedia[page] = answers.wikipedia[page]!.replace(from, to as string);
};

const MARKUP = /\{\{|\}\}|\[\[|\]\]|<|>|\||''|&\w+;/;

describe('a series, at every point of it', () => {
  // Bugs: a later season's page, a row or an episode page slipping in; shifted numbers; markup left in the text.
  it.each([
    ['episode pages', BREAKING_BAD, '169', 1],
    ['only a season table', CHERNOBYL, '30770', 1],
    ['specials in between', SHERLOCK, '335', 1],
  ])('holds nothing of a later episode (%s)', async (_layout, series, show, sources) => {
    const all = await load(series, 'watched', 9999, 9999);
    const episodes = saved.episodes[show]!;
    // Summaries in the fixture go up to these, so that the check below has something to find.
    expect(at(all.texts, 'Wikipedia').length).toBeGreaterThanOrEqual(sources * 3);

    for (const [index, point] of episodes.entries()) {
      const { texts } = await load(series, 'in_progress', point.season, point.number);
      const allowed = episodes.slice(0, index + 1).map((episode) => `${episode.season}x${episode.number}`);
      expect(at(texts, 'TVmaze')).toEqual(allowed);
      expect(allowed).toEqual(expect.arrayContaining(at(texts, 'Wikipedia')));

      const result = texts.map((text) => `${text.url} ${text.text}`).join('\n');
      for (const later of all.texts.filter((text) => !allowed.includes(`${text.season}x${text.episode}`))) {
        expect(result).not.toContain(later.text.slice(0, 60));
        if (later.source === 'TVmaze') {
          expect(result).not.toContain(later.url);
        }
      }
      expect(texts.filter((text) => MARKUP.test(text.text))).toEqual([]);
    }
  });

  it('takes the plot of an episode page and nothing else of it', async () => {
    const { texts } = await load(BREAKING_BAD, 'in_progress', 1, 1);
    const page = texts.find((text) => text.source === 'Wikipedia')!;
    expect(page.url).toBe('https://en.wikipedia.org/wiki/Pilot_(Breaking_Bad)');
    expect(page.text).toMatch(/collapses at the car wash/);
    expect(page.text).not.toMatch(/Lead of the episode|Vince Gilligan/);
  });

  // Bug: a double episode is one row in Wikipedia and two in TVmaze, so part two comes with part one.
  it('leaves out a row that tells more than the marker reaches, or is named otherwise', async () => {
    const { texts } = await load(OFFICE, 'in_progress', 4, 1);
    expect(at(texts, 'Wikipedia').filter((point) => point.startsWith('4x'))).toEqual([]);
    expect(texts.map((text) => text.text).join()).not.toMatch(/Dinner Party|Deposition/);
  });

  // Bug: a row that tells episodes 1 and 2 has the name of the first.
  it('holds a row of two episodes back until both are reached', async () => {
    const page = 'Chernobyl (miniseries)';
    answers.wikipedia[page] = answers.wikipedia[page]!.replace(/\|\s*EpisodeNumber2?\s*=\s*1\b/, '|EpisodeNumber2_1=1\n|EpisodeNumber2_2=2\n');
    expect(at((await load(CHERNOBYL, 'in_progress', 1, 1)).texts, 'Wikipedia')).toEqual([]);
    expect(at((await load(CHERNOBYL, 'in_progress', 1, 2)).texts, 'Wikipedia')).toContain('1x2');
  });

  // Bug: Wikipedia counts otherwise (Firefly), and the text with this number tells a later episode.
  it('takes neither text where Wikipedia has another name for the number', async () => {
    edit(CHERNOBYL_PAGE, /(EpisodeNumber2?\s*=\s*)([23])\b/g, (_, key: string, n: string) => `${key}${5 - +n}`);
    const { texts } = await load(CHERNOBYL, 'in_progress', 1, 3);
    expect(at(texts, 'TVmaze')).toEqual(['1x1']);
    expect(at(texts, 'Wikipedia')).toEqual(['1x1']);
  });

  it('keeps the parts of a double episode that share the name of the row', async () => {
    answers.episodes['30770']![0]!.name = 'Start, Part 1';
    answers.episodes['30770']![1]!.name = 'Start (2)';
    edit(CHERNOBYL_PAGE, /\|\s*EpisodeNumber2?\s*=\s*[12]\b/g, '|EpisodeNumber2_1=1\n|EpisodeNumber2_2=2');
    edit(CHERNOBYL_PAGE, /(\|\s*Title\s*=\s*).*(1:23:45|Please Remain Calm).*/g, '$1Start');
    expect(at((await load(CHERNOBYL, 'in_progress', 1, 2)).texts, 'TVmaze')).toEqual(['1x1', '1x2']);
  });

  // Bug: a shorter season has two episodes as one, so its number means a later one.
  it('gives nothing for a marker season that TVmaze counts shorter than the title, and says which', async () => {
    const { texts, doubtful } = await load({ ...BREAKING_BAD, episodeCounts: { '1': 7, '2': 4 } }, 'in_progress', 2, 2);
    expect(at(texts)).toEqual(['1x1', '1x2', '1x3', '1x4', '1x5', '1x6', '1x7']);
    expect(doubtful).toEqual([{ season: 2, episode: 1 }, { season: 2, episode: 2 }]);
  });

  // Bug: a split double episode (Lost, Friends) either shifts numbers or, if all is dropped, leaves nothing.
  it('keeps of a season that is longer by one only what Wikipedia calls the same, and judges the next on its own', async () => {
    const title = { ...BREAKING_BAD, episodeCounts: { '1': 6, '2': 3 } };
    answers.wikipedia['Breaking Bad season 1'] = answers.wikipedia['Breaking Bad season 1']!.replace("Cat's in the Bag...", 'Another name');
    const { texts, doubtful } = await load(title, 'in_progress', 2, 2);
    expect(at(texts, 'TVmaze')).toEqual(['1x1', '1x3', '1x4', '2x1', '2x2']);
    expect(doubtful).toContainEqual({ season: 1, episode: 5 });
  });

  // Bug: "watched" lets in what aired after the title was saved.
  it('stops at the known seasons and episodes when watched', async () => {
    expect(at((await load({ ...BREAKING_BAD, totalSeasons: 1, episodeCounts: { '1': 7 } }, 'watched', 9999, 9999)).texts)).toHaveLength(7);
    expect(at((await load({ ...BREAKING_BAD, episodeCounts: { '1': 2 }, totalSeasons: 1 }, 'watched', 9999, 9999)).texts)).toEqual(['1x1', '1x2']);
  });

  it.each([
    ['of another season', /\|\s*season\s*=\s*1\b/, '| season = 2'],
    ['of another number', /\|\s*episode\s*=\s*1\b/, '| episode = 2'],
  ])('does not read an episode page %s', async (_case, from, to) => {
    edit('Pilot (Breaking Bad)', from, to);
    const { texts } = await load(BREAKING_BAD, 'in_progress', 1, 1);
    expect(at(texts, 'Wikipedia')).toEqual(['1x1']);
    expect(texts.map((text) => text.url)).not.toContain('https://en.wikipedia.org/wiki/Pilot_(Breaking_Bad)');
  });

  // Bug: one row could tell both episodes of that name.
  it('takes no row for two episodes of one name', async () => {
    answers.episodes['30770']![1]!.name = answers.episodes['30770']![0]!.name;
    expect(at((await load(CHERNOBYL, 'in_progress', 1, 2)).texts, 'Wikipedia')).toEqual([]);
  });

  it('gives nothing from where TVmaze has seasons put together', async () => {
    const { texts } = await load({ ...BREAKING_BAD, episodeCounts: { '1': 3, '2': 7 } }, 'in_progress', 2, 2);
    expect(texts).toEqual([]);
  });

  it('drops the sentences that point past the episode, and what a reader does not see', async () => {
    const ahead = [
      'He lies (in a later episode he says why).',
      'This pays off in "Vichnaya Pamyat".',
      'It returns in season 2.',
      'He goes in the fourth season.',
      'So does the third-season finale.',
      'In season four he is gone.',
      'In episode 7 he dies.',
      'The seventh episode tells it.',
      'It comes back in the finale.',
      'The second series shows why.',
      'That is S2E1.',
      'See episodes 1 and 8.',
    ];
    const unseen = '<span style="display:none">Unseen one.</span>{{hidden|Unseen two.}}<!-- Unseen three. -->';
    edit(CHERNOBYL_PAGE, /(ShortSummary\s*=\s*)/, `$1Stays in, in the first season. ${unseen} ${ahead.join(' ')} `);
    const { texts } = await load(CHERNOBYL, 'in_progress', 1, 1);
    const { text } = texts.find((source) => source.source === 'Wikipedia')!;
    expect(text).toMatch(/^Stays in, in the first season\./);
    expect(ahead.filter((sentence) => text.includes(sentence.slice(0, 12)))).toEqual([]);
    expect(text).not.toMatch(/Unseen/);
  });

  // Bug: by the day alone, an episode that airs tonight counts as aired.
  it('gives no episode before the moment it airs', async () => {
    Object.assign(answers.episodes['30770']![1]!, { airdate: '2019-05-13', airstamp: new Date(Date.now() + 60_000).toISOString() });
    expect(at((await load(CHERNOBYL, 'watched', 9999, 9999)).texts, 'TVmaze')).not.toContain('1x2');
  });

  // Bug: a remake or a namesake is taken and its plot lands in the space.
  it.each([
    ['another year', 1954, undefined],
    ['two of one name and year', 2010, { show: { id: 999, name: 'Sherlock', premiered: '2010-03-03' } }],
  ])('gives nothing rather than guess the series (%s)', async (_case, year, namesake) => {
    if (namesake) {
      answers.search.Sherlock!.push(namesake);
    }
    expect((await load({ ...SHERLOCK, releaseYear: year }, 'watched', 9999, 9999)).texts).toEqual([]);
  });
});

describe('a table that cannot be read', () => {
  // Bug: Money Heist is headed "Part 1", so nothing checks the numbers and another cut goes through.
  it('counts as unchecked, not as no table', async () => {
    edit(CHERNOBYL_PAGE, /\|\s*EpisodeNumber2?\s*=[^\n]*/g, '');
    const { texts, doubtful } = await load(CHERNOBYL, 'in_progress', 1, 2);
    expect(texts).toEqual([]);
    expect(doubtful).toHaveLength(2);
  });

  it('matches the second name of an episode, as of a translated series', async () => {
    answers.episodes['30770']![0]!.name = 'Geheimnisse';
    edit(CHERNOBYL_PAGE, /\|\s*Title\s*=.*1:23:45.*/, "| Title = Secrets\n| AltTitle = {{lang|de|Geheimnisse}}");
    expect(at((await load(CHERNOBYL, 'in_progress', 1, 1)).texts)).toEqual(['1x1']);
  });
});

describe('before watching', () => {
  // Bug: a stored name of the book or of a namesake is read in place of the film.
  it.each([
    ['the novel', 'Dune_(novel)'],
    ['a pasted address', 'https://en.m.wikipedia.org/wiki/Dune_(2021_film)#Plot'],
    ['a foreign address', 'https://evil.example/wiki/Dune'],
  ])('reads the film page when the stored name is %s', async (_case, wikipediaSlug) => {
    answers.wikipedia['Dune (novel)'] = "'''Dune''' is a novel. It follows the whole saga.";
    const { texts } = await load({ ...DUNE, wikipediaSlug }, 'not_started');
    expect(texts[0]!.url).toBe('https://en.wikipedia.org/wiki/Dune_(2021_film)');
  });

  it('gives nothing for a page of another year', async () => {
    expect((await load({ ...DUNE, releaseYear: 1984 }, 'not_started')).texts).toEqual([]);
  });


  // Bug: the lead tells how it ends.
  it('keeps of a lead only what the premise needs', async () => {
    answers.wikipedia['Breaking Bad'] = `{{Infobox television\n| first_aired = {{Start date|2008|1|20}}\n}}
'''Breaking Bad''' is an American drama. The series follows Walter White, a teacher.<ref>x</ref> The series follows him until his death in season 5. It follows how he becomes a killer. Jesse survives.
== Plot ==
He dies.`;
    const { texts } = await load(BREAKING_BAD, 'not_started');
    expect(texts).toMatchObject([{ season: 0, episode: 0, source: 'Wikipedia', licence: 'CC BY-SA 4.0' }]);
    expect(texts[0]!.text).toBe('Breaking Bad is an American drama. The series follows Walter White, a teacher.');
    expect(asked.map((url) => url.host)).not.toContain('api.tvmaze.com');
  });

  it('says nothing of sequels, prizes or the plot of a film', async () => {
    const [{ text }] = (await load(DUNE, 'not_started')).texts as [SourceText];
    expect(text).toMatch(/the film follows Paul Atreides/);
    expect(text).not.toMatch(/Part Two|sequel|Award|Sardaukar/);
  });
});

describe('a film that was watched', () => {
  // Bug: the sequel section, or a sentence about what came after, gives away that and how it goes on.
  it('has plot, production and reception, and nothing of what came after', async () => {
    edit('Dune (2021 film)', /== Production ==\n/, '== Production ==\nIn 2024 it was shown again.\n');
    const { texts } = await load(DUNE, 'watched', 1, 1);
    expect(texts).toMatchObject([{ season: 1, episode: 1, url: 'https://en.wikipedia.org/wiki/Dune_(2021_film)' }]);
    const { text } = texts[0]!;
    expect(text).not.toMatch(/shown again/);
    expect(text).toMatch(/Plot\nIn the distant future/);
    expect(text).toMatch(/Development[\s\S]*Critical response/);
    expect(text).not.toMatch(/two-part|two-film|Part Two|Part Three|Sisterhood|sequel|Accolades|Box office|Jean Gilpin/i);
    expect(text).not.toMatch(MARKUP);
  });
});

describe('outside services', () => {
  const failing = (host: string, answer: (url: URL) => Response) =>
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => (url.host === host ? answer(url) : serve(url))));
  const slow = () => {
    throw new DOMException('timed out', 'TimeoutError');
  };

  // Bug: the season table did not come, and TVmaze numbers that nobody checked go on (Firefly).
  it.each([
    ['is slow', slow],
    ['answers with an error', () => new Response('no', { status: 500 })],
    ['sends too much', () => new Response('x'.repeat(4_000_001))],
  ])('gives no episode that could not be checked when Wikipedia %s', async (_case, answer) => {
    failing('en.wikipedia.org', answer);
    expect(await load(CHERNOBYL, 'watched', 9999, 9999)).toMatchObject({ texts: [], unavailable: ['Wikipedia'] });
    // Answered, and there is no page: TVmaze counts alone.
    answers.wikipedia = {};
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => serve(url)));
    expect(at((await load(CHERNOBYL, 'watched', 9999, 9999)).texts)).toHaveLength(5);
  });

  // Bug: the show page came, the season pages did not, and TVmaze goes on unchecked.
  it('drops TVmaze when the call for the season tables fails', async () => {
    let calls = 0;
    failing('en.wikipedia.org', (url) => (++calls > 1 ? new Response(null, { status: 500 }) : serve(url)));
    const { texts, doubtful } = await load(BREAKING_BAD, 'in_progress', 1, 4);
    expect(texts).toEqual([]);
    expect(doubtful).toHaveLength(4);
  });

  // Bug: a slow series keeps a load, and everyone behind it in the queue, without end.
  it('asks nothing more after three minutes', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    failing('en.wikipedia.org', (url) => {
      now += 100_000;
      return serve(url);
    });
    const { unavailable } = await load(BREAKING_BAD, 'in_progress', 1, 4);
    expect(unavailable).toEqual(['Wikipedia']);
    expect(asked.filter((url) => url.host === 'en.wikipedia.org')).toHaveLength(2);
  });

  // Bug: a redirect leads the server to another address.
  it('follows no redirect', async () => {
    await load(CHERNOBYL, 'in_progress', 1, 1);
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect(init).toMatchObject({ redirect: 'manual' });
    }
    failing('en.wikipedia.org', () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }));
    expect((await load(DUNE, 'not_started')).unavailable).toEqual(['Wikipedia']);
  });

  // Bug: without the episode list, rows are matched by number alone.
  it('gives no episodes at all when TVmaze is down', async () => {
    failing('api.tvmaze.com', slow);
    expect(await load(CHERNOBYL, 'watched', 9999, 9999)).toEqual({ texts: [], unavailable: ['TVmaze'], doubtful: [] });
  });

  it('waits and asks again when told to slow down', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) =>
        calls++ === 0 ? new Response(null, { status: 429, headers: { 'retry-after': '0' } }) : serve(url),
      ),
    );
    expect((await load(DUNE, 'not_started')).texts).toHaveLength(1);
  });

  // Bug: one refused call throws away the pages that had come.
  it('keeps what Wikipedia gave before it failed', async () => {
    let calls = 0;
    failing('en.wikipedia.org', (url) => (++calls > 2 ? new Response(null, { status: 500 }) : serve(url)));
    const { texts, unavailable } = await load(BREAKING_BAD, 'in_progress', 1, 4);
    expect(unavailable).toEqual(['Wikipedia']);
    expect(at(texts, 'Wikipedia')).toEqual(['1x1', '1x2', '1x3', '1x4']);
  });

  // Bug: a hanging service holds every load in the queue, one time limit after the other.
  it('gives up on a call that hangs and then leaves the service alone', async () => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => real(ms / 1000));
    const hang = vi.fn(
      (_url: URL, init: RequestInit) =>
        new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    vi.stubGlobal('fetch', hang);
    const sources = createSources({ publicHost: '' });
    const none = { status: 'not_started', season: 0, episode: 0 } as const;
    expect((await sources.loadSources(DUNE, none)).unavailable).toEqual(['Wikipedia']);
    expect((await sources.loadSources(CHERNOBYL, none)).unavailable).toEqual(['Wikipedia']);
    expect(hang).toHaveBeenCalledTimes(1);
  });

  // Bug: templates inside templates cost time that grows with the square, and the server stands still.
  it('gives nothing for a page nested too deep, at once', async () => {
    answers.wikipedia['Dune (2021 film)'] += `\n== Reception ==\n${'{{a|'.repeat(40_000)}${'}}'.repeat(40_000)}`;
    const started = performance.now();
    expect((await load(DUNE, 'watched', 1, 1)).texts).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  // Bug: a pattern that backtracks, or a loop inside a loop, and the server stands still for every user.
  it('stays quick on long runs and repeated pieces, wherever a text is read', async () => {
    const pieces = [
      ...'[]{}()<>|=\'"!-/\\*#:;.,&_ \t\nas1',
      '[//', '[[', ']]', '{{', '}}', '{{a|', '{|', '|}', '<ref ', '<ref>', '<a ', '<!--', '<i style="display:none">', '</ref ',
      '== ', '== =', '= ', '__A', '&#', '( ', '" ', '. A', 'part ', '(1', 'season ', 'episodes 1, ', 'one and ', 'S1E',
      '{{Episode list}}', '== Season 1 ==\n', '{{a|b=', '[[a|', '2000 ', "''", '“',
    ];
    const openers = ['', '[//', '<', '== ', '{{', '[[', '{| ', '&', '"', 'episode ', '('];
    const slow: string[] = [];
    for (const piece of pieces) {
      for (const opener of openers) {
        const text = opener + piece.repeat(Math.ceil(300_000 / piece.length));
        const started = performance.now();
        plain(text);
        sections(text);
        templates(text);
        sentences(text);
        const took = performance.now() - started;
        if (took > 1500) {
          slow.push(`${JSON.stringify(opener)} ${JSON.stringify(piece)} ${Math.round(took)} ms`);
        }
      }
    }
    expect(slow).toEqual([]);
  }, 120_000);

  // The same through the module: its own patterns for premises, films, rows and summaries.
  it('stays quick on a whole load of such pages', async () => {
    const long = ['a', ' ', 'part ', '(1', 'season ', 'episodes 1, ', 'one and ', '2000 ', '" ', '. A', 'the following '].map(
      (piece) => piece.repeat(Math.ceil(50_000 / piece.length)),
    );
    const blob = long.join('\n');
    answers.wikipedia['Dune (2021 film)'] =
      `{{Infobox film\n| released = 2021\n}}\n${blob}\n== Production ==\n${blob}`.slice(0, 600_000);
    answers.wikipedia['Chernobyl (miniseries)'] =
      `{{Infobox television\n| first_aired = 2019\n}}\n${'== Season 1 ==\n{{Episode list|EpisodeNumber2=9|Title=a}}\n'.repeat(9000)}` +
      `{{Episode list|EpisodeNumber2=1|Title=1:23:45|ShortSummary=${blob.replaceAll('|', '')}}}`.slice(0, 60_000);
    answers.episodes['30770']![0]!.summary = blob;
    const started = performance.now();
    await load(DUNE, 'not_started');
    await load(DUNE, 'watched', 1, 1);
    await load(CHERNOBYL, 'watched', 9999, 9999);
    expect(performance.now() - started).toBeLessThan(6000);
  }, 60_000);

  it('reads no page longer than any real one', async () => {
    answers.wikipedia['Dune (2021 film)'] += ' '.repeat(600_000);
    expect(await load(DUNE, 'not_started')).toMatchObject({ texts: [], unavailable: ['Wikipedia'] });
  });

  // Bug: a page name from the user asks for further pages, or goes to another address.
  it('asks only the two services, whatever is stored on the title', async () => {
    await load({ ...DUNE, wikipediaSlug: 'https://evil.example/?x=1&y' }, 'watched', 1, 1);
    await load({ ...DUNE, wikipediaSlug: 'Dune|Other page' }, 'watched', 1, 1);
    expect(new Set(asked.map((url) => url.origin + url.pathname))).toEqual(new Set(['https://en.wikipedia.org/w/api.php']));
    expect(asked.map((url) => url.searchParams.get('titles')).join()).not.toMatch(/evil|Other page/);
  });
});
