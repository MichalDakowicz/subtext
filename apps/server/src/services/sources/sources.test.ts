import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSources, type SourceText, type SourceTitle } from './index.js';

interface Episode {
  name: string;
  season: number;
  number: number;
  url: string;
  airdate: string;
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

  // Bug: Wikipedia counts otherwise, and the row with this number tells another episode.
  it('takes no row whose number and name do not both fit', async () => {
    const page = 'Chernobyl (miniseries)';
    answers.wikipedia[page] = answers.wikipedia[page]!.replace(/(EpisodeNumber2?\s*=\s*)(\d)/g, (_, key, n) => `${key}${+n + 1}`);
    const { texts } = await load(CHERNOBYL, 'in_progress', 1, 3);
    expect(at(texts, 'Wikipedia')).toEqual([]);
    expect(at(texts, 'TVmaze')).toEqual(['1x1', '1x2', '1x3']);
  });

  // Bug: TVmaze has two episodes as one, so its number 3 is what the user counts as 4.
  it('gives nothing for a season that TVmaze counts shorter than the title', async () => {
    const { texts } = await load({ ...BREAKING_BAD, episodeCounts: { '1': 7, '2': 4 } }, 'in_progress', 2, 2);
    expect(at(texts)).toEqual(['1x1', '1x2', '1x3', '1x4', '1x5', '1x6', '1x7']);
  });

  it('gives nothing from where TVmaze has seasons put together', async () => {
    const { texts } = await load({ ...BREAKING_BAD, episodeCounts: { '1': 3, '2': 7 } }, 'in_progress', 2, 2);
    expect(texts).toEqual([]);
  });

  it('drops the sentences that point past the episode', async () => {
    const page = 'Chernobyl (miniseries)';
    answers.wikipedia[page] = answers.wikipedia[page]!.replace(
      /(ShortSummary\s*=\s*)/,
      '$1Stays in. He lies (in a later episode he says why). This pays off in "Vichnaya Pamyat". It returns in season 2. ',
    );
    const { texts } = await load(CHERNOBYL, 'in_progress', 1, 1);
    const row = texts.find((text) => text.source === 'Wikipedia')!;
    expect(row.text).toMatch(/^Stays in\./);
    expect(row.text).not.toMatch(/later episode|Vichnaya|season 2/);
  });

  it('gives no episode that has not aired', async () => {
    answers.episodes['30770']![1]!.airdate = '2999-01-01';
    expect(at((await load(CHERNOBYL, 'watched', 9999, 9999)).texts)).not.toContain('1x2');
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

describe('before watching', () => {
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
    const { texts } = await load(DUNE, 'watched', 1, 1);
    expect(texts).toMatchObject([{ season: 1, episode: 1, url: 'https://en.wikipedia.org/wiki/Dune_(2021_film)' }]);
    const { text } = texts[0]!;
    expect(text).toMatch(/Plot\nIn the distant future/);
    expect(text).toMatch(/Development[\s\S]*Critical response/);
    expect(text).not.toMatch(/two-part|two-film|Part Two|Part Three|Sisterhood|sequel|Accolades|Box office|Jean Gilpin/i);
    expect(text).not.toMatch(MARKUP);
  });
});

describe('outside services', () => {
  const failing = (host: string, answer: () => Response) =>
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => (url.host === host ? answer() : serve(url))));
  const slow = () => {
    throw new DOMException('timed out', 'TimeoutError');
  };

  it.each([
    ['is slow', slow],
    ['answers with an error', () => new Response('no', { status: 500 })],
    ['sends too much', () => new Response('x'.repeat(4_000_001))],
  ])('keeps what TVmaze gave when Wikipedia %s', async (_case, answer) => {
    failing('en.wikipedia.org', answer);
    const { texts, unavailable } = await load(CHERNOBYL, 'watched', 9999, 9999);
    expect(unavailable).toEqual(['Wikipedia']);
    expect(at(texts, 'TVmaze')).toHaveLength(5);
  });

  // Bug: without the episode list, rows are matched by number alone.
  it('gives no episodes at all when TVmaze is down', async () => {
    failing('api.tvmaze.com', slow);
    expect(await load(CHERNOBYL, 'watched', 9999, 9999)).toEqual({ texts: [], unavailable: ['TVmaze'] });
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

  // Bug: a page name from the user asks for further pages, or goes to another address.
  it('asks only the two services, whatever is stored on the title', async () => {
    await load({ ...DUNE, wikipediaSlug: 'https://evil.example/?x=1&y' }, 'watched', 1, 1);
    await load({ ...DUNE, wikipediaSlug: 'Dune|Other page' }, 'watched', 1, 1);
    expect(asked.map((url) => url.origin + url.pathname)).toEqual(['https://en.wikipedia.org/w/api.php']);
    expect(asked[0]!.searchParams.get('titles')).toBe('https://evil.example/?x=1&y');
  });
});
