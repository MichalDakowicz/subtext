import { compareNumericCoords, progressToNumericCoord, type ProgressCoord, type SpaceTitle } from '@subtext/shared';
import { z } from 'zod';
import { errorFacts } from '../../log.js';
import { createSourceHttp, SourceError } from './http.js';
import { plain, sections, sentences, stripComments, templates, type Template } from './wikitext.js';

// Texts about a title for the research, never past the point asked for (docs/pipeline/app/tech.md, "Outside
// services"). Whatever is not surely about an episode up to that point is left out, so it never reaches an AI.

export interface SourceText {
  /** (0, 0) is what one knows before watching, a film that was watched is (1, 1). */
  readonly season: number;
  readonly episode: number;
  readonly source: 'TVmaze' | 'Wikipedia';
  readonly url: string;
  readonly licence: 'CC BY-SA 4.0';
  readonly text: string;
}

export interface Sources {
  readonly texts: SourceText[];
  /** Services that did not answer: the texts may be fewer than there are. */
  readonly unavailable: SourceError['source'][];
  /** Episodes up to the marker with no text because it is not sure which episode a number means there. */
  readonly doubtful: { readonly season: number; readonly episode: number }[];
}

export type SourceTitle = Pick<
  SpaceTitle,
  'mediaType' | 'title' | 'releaseYear' | 'tvmazeId' | 'wikipediaSlug' | 'totalSeasons' | 'episodeCounts'
>;

type Http = ReturnType<typeof createSourceHttp>;

const BATCH = 10;
/** Characters of one page. The longest real pages of films, series and episode lists have about 500,000. */
const MAX_PAGE = 600_000;
/** A season that is longer by this has a double episode or two split up. Longer still, and seasons are counted another way. */
const SPLIT_SLACK = 2;
/** For one load, waits included: without an address in the User-Agent, Wikipedia takes 10 calls a minute. */
const LOAD_MS = 3 * 60_000;

/** One load: its time limit and the services that failed it. */
interface Load {
  readonly http: Http;
  readonly deadline: number;
  readonly unavailable: Set<SourceError['source']>;
}

/** Notes a service that failed. Anything else is a fault of ours and goes on. */
function note(load: Load, error: unknown): void {
  if (!(error instanceof SourceError)) {
    throw error;
  }
  console.error(JSON.stringify({ level: 'error', message: 'research source', ...errorFacts(error) }));
  load.unavailable.add(error.source);
}

const EpisodesSchema = z.array(
  z.object({
    url: z.string(),
    name: z.string(),
    season: z.number().int(),
    number: z.number().int().nullable(),
    airdate: z.string().nullish(),
    airstamp: z.string().nullish(),
    summary: z.string().nullish(),
  }),
);
const SearchSchema = z.array(
  z.object({ show: z.object({ id: z.number().int().positive(), name: z.string(), premiered: z.string().nullish() }) }),
);
const PagesSchema = z.object({
  query: z
    .object({
      normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
      redirects: z.array(z.object({ from: z.string(), to: z.string(), tofragment: z.string().optional() })).optional(),
      pages: z.array(
        z.object({
          title: z.string(),
          revisions: z.array(z.object({ slots: z.object({ main: z.object({ content: z.string() }) }) })).optional(),
        }),
      ),
    })
    .optional(),
});

type Episode = z.infer<typeof EpisodesSchema>[number] & { number: number };

function parse<T extends z.ZodType>(source: SourceError['source'], schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new SourceError(source, 'unexpected answer');
  }
  return parsed.data;
}

/** For comparing names: without case, accents and punctuation. "Part 1" and "(1)" stay, they are other episodes. */
const same = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase();

// ---- TVmaze

async function findShow({ http, deadline }: Load, title: SourceTitle): Promise<number | null> {
  if (title.tvmazeId) {
    return title.tvmazeId;
  }
  // Without the year, two series of one name cannot be told apart.
  if (!title.releaseYear) {
    return null;
  }
  const found = parse('TVmaze', SearchSchema, await http.tvmaze(deadline, '/search/shows', { q: title.title })).filter(
    ({ show }) => same(show.name) === same(title.title) && Number(show.premiered?.slice(0, 4)) === title.releaseYear,
  );
  return found.length === 1 ? found[0]!.show.id : null;
}

interface Cut {
  readonly episodes: Episode[];
  /** Seasons longer than the title says: only what Wikipedia calls the same by number and name is used. */
  readonly unsure: ReadonlySet<number>;
  /** Up to the marker, but in a season whose numbers cannot be used at all. */
  readonly withheld: Episode[];
  /** Names of the episodes after the cut. Only to keep them out of the texts, never handed on. */
  readonly later: ReadonlySet<string>;
  /** "season number" of the episodes that end their season. */
  readonly endings: ReadonlySet<string>;
}

const NOTHING: Cut = { episodes: [], unsure: new Set(), withheld: [], later: new Set(), endings: new Set() };

const key = (season: number, number: number) => `${season} ${number}`;

/** By the moment it was broadcast. Without one, only a day that is over. */
const aired = ({ airstamp, airdate }: z.infer<typeof EpisodesSchema>[number]) =>
  airstamp ? Date.parse(airstamp) <= Date.now() : !!airdate && airdate < new Date().toISOString().slice(0, 10);

/** The regular episodes up to the marker that have aired. Cut here, so that nothing later goes on. */
async function episodesUpTo(load: Load, title: SourceTitle, upTo: Marker): Promise<Cut> {
  const show = await findShow(load, title);
  if (show === null) {
    return NOTHING;
  }
  const body = await load.http.tvmaze(load.deadline, `/shows/${show}/episodes`);
  if (body === null) {
    return NOTHING;
  }
  const all = parse('TVmaze', EpisodesSchema, body).filter(
    (episode): episode is Episode => episode.number !== null && episode.season > 0 && episode.number > 0,
  );

  const inSeason = (season: number) => all.filter((episode) => episode.season === season);
  const known = new Map(
    Object.entries(title.episodeCounts)
      .filter(([, count]) => count > 0)
      .map(([season, count]) => [Number(season), count]),
  );
  const lastKnown = Math.max(title.totalSeasons, ...known.keys());
  const limit = progressToNumericCoord(upTo, title.mediaType);

  // TVmaze counts otherwise than the title does: a number could then mean another episode. Announced episodes
  // do not make a season longer, but a season that lacks some is shorter than the title says.
  const unsure = new Set<number>();
  const unusable = new Set<number>();
  /** From here on, seasons themselves are counted another way. */
  let restructured = Infinity;
  if (upTo.status === 'in_progress') {
    for (const [season, count] of known) {
      const listed = inSeason(season);
      const surplus = listed.filter(aired).length - count;
      if (season > upTo.season) {
        continue;
      }
      if (surplus > SPLIT_SLACK) {
        restructured = Math.min(restructured, season);
      } else if (season === upTo.season && listed.length < count) {
        unusable.add(season);
      } else if (surplus > 0) {
        unsure.add(season);
      }
    }
  }

  const reached = all.filter(
    (episode) =>
      compareNumericCoords([episode.season, episode.number], limit) <= 0 &&
      // A series that got new episodes since the title was saved: "watched" does not mean those.
      (lastKnown === 0 || episode.season <= lastKnown) &&
      (upTo.status !== 'watched' || !known.has(episode.season) || episode.number <= known.get(episode.season)!) &&
      aired(episode),
  );
  const usable = (episode: Episode) => episode.season < restructured && !unusable.has(episode.season);
  const episodes = reached.filter(usable);
  const names = new Set(episodes.map((episode) => same(episode.name)));
  return {
    episodes,
    unsure,
    withheld: reached.filter((episode) => !usable(episode)),
    later: new Set(all.map((episode) => same(episode.name)).filter((name) => !names.has(name))),
    endings: new Set(
      all
        .filter((episode) => episode.number === Math.max(...inSeason(episode.season).map((other) => other.number)))
        .map((episode) => key(episode.season, episode.number)),
    ),
  };
}

// A summary of one episode sometimes says what only a later one shows.
const LOOKS_AHEAD =
  /\b(later|future|subsequent|next|upcoming) (episodes?|seasons?)\b|\b(later|eventually) (\w+ )?(revealed|shown|evidenced|established|confirmed|seen)\b|\b(revealed|shown|seen|confirmed) later\b|\bwill (later|eventually)\b|\b(seasons?|episodes?) later\b/i;
const FINALE = /\b(finale|(final|last) (episode|season))\b/i;

const ORDINALS = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(' ');
const CARDINALS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const WORD = `(?:\\d{1,3}(?:st|nd|rd|th)?|${[...ORDINALS, ...CARDINALS].join('|')})\\b`;
/** "4", "seven and eight", "2, 3 and 4". */
const LIST = `${WORD}(?:(?:, ?| and | to | or | ?[-–&] ?)${WORD}){0,20}`;

/** "season 4", "seasons two and three", "the fourth season", "the second series". */
const mentions = (before: string, after: string) =>
  new RegExp(`\\b${before}[ -](${LIST})|\\b(${LIST})(?: and final)?[ -]${after}\\b`, 'gi');
const SEASONS = mentions('(?:seasons?|series)', '(?:seasons?|series)');
const EPISODES = mentions('episodes?', 'episodes?');
const SHORT = /\bS(\d{1,2}) ?E(\d{1,3})\b/gi;

function numbered(sentence: string, pattern: RegExp): number[] {
  return [...sentence.matchAll(pattern)].flatMap((match) =>
    ((match[1] ?? match[2])!.toLowerCase().match(/\d+|[a-z]+/g) ?? []).map(
      (word) => parseInt(word, 10) || ORDINALS.indexOf(word) + 1 || CARDINALS.indexOf(word) + 1,
    ),
  );
}

/** Without the sentences that point past this episode: in words, by a number or by a later episode's name. */
function withoutLookingAhead({ text, season, episode }: SourceText, { later, endings }: Cut): string {
  const ahead = (sentence: string) =>
    LOOKS_AHEAD.test(sentence) ||
    (FINALE.test(sentence) && !endings.has(key(season, episode))) ||
    numbered(sentence, SEASONS).some((number) => number > season) ||
    numbered(sentence, EPISODES).some((number) => number > episode) ||
    [...sentence.matchAll(SHORT)].some((match) => Number(match[1]) > season || Number(match[2]) > episode) ||
    [...sentence.matchAll(/["“]([^"“”]{2,100}?)[,.]?["”]/g)].some((match) => later.has(same(match[1]!)));
  return text
    .split('\n')
    .map((paragraph) => sentences(paragraph).filter((sentence) => !ahead(sentence)).join(' '))
    .filter(Boolean)
    .join('\n');
}

// ---- Wikipedia

interface Page {
  readonly title: string;
  readonly text: string;
  /** Asked for a section of a page, which is not a page about the thing. */
  readonly section: boolean;
}

/** By the name that was asked for. Names without a page, or whose call failed, are not in it. */
async function loadPages(load: Load, names: readonly string[]): Promise<Map<string, Page>> {
  const wanted = [...new Set(names)].filter((name) => name && name.length <= 250 && !/[|#<>[\]{}]/.test(name));
  const found = new Map<string, Page>();
  for (let from = 0; from < wanted.length; from += BATCH) {
    const batch = wanted.slice(from, from + BATCH);
    let query;
    try {
      ({ query } = parse('Wikipedia', PagesSchema, await load.http.wikipedia(load.deadline, batch)));
    } catch (error) {
      // What the calls before brought is still good.
      note(load, error);
      break;
    }
    for (const name of batch) {
      const normalized = query?.normalized?.find((entry) => entry.from === name)?.to ?? name;
      const redirect = query?.redirects?.find((entry) => entry.from === normalized);
      const page = query?.pages.find((entry) => entry.title === (redirect?.to ?? normalized));
      const content = page?.revisions?.[0]?.slots.main.content;
      if (page && content && content.length > MAX_PAGE) {
        note(load, new SourceError('Wikipedia', 'page too large'));
      } else if (page && content) {
        found.set(name, { title: page.title, text: stripComments(content), section: !!redirect?.tofragment });
      }
    }
  }
  return found;
}

const address = (page: string) =>
  `https://en.wikipedia.org/wiki/${encodeURIComponent(page.replaceAll(' ', '_')).replaceAll('%2F', '/').replaceAll('%3A', ':')}`;

const infobox = (text: string, kind: 'film' | 'television' | 'television episode') =>
  templates(text).find((template) => template.name === `infobox ${kind}`);

/** The page name in what is stored, which may be a pasted address. Empty when there is none to take. */
function pageName(slug: string): string {
  const pasted = /^https?:\/\/(?:en\.)?(?:m\.)?wikipedia\.org\/wiki\/([^?#]+)/i.exec(slug.trim())?.[1];
  if (!pasted) {
    return /^\s*https?:/i.test(slug) ? '' : slug.replaceAll('_', ' ').trim();
  }
  try {
    return decodeURIComponent(pasted).replaceAll('_', ' ');
  } catch {
    return '';
  }
}

/** The page of the film or series itself, the stored one first: its box has to say the kind and the year. */
async function findPage(load: Load, title: SourceTitle): Promise<Page | null> {
  const { wikipediaSlug: slug, title: name, releaseYear: year, mediaType } = title;
  const kind = mediaType === 'movie' ? 'film' : 'television';
  const fits = (page: Page | undefined, dated: boolean) => {
    const box = page && !page.section && infobox(page.text, kind);
    const date = box && (box.params.get('released') ?? box.params.get('first_aired') ?? '');
    return !!box && (!dated || String(date).includes(String(year)));
  };

  const stored = slug ? pageName(slug) : '';
  if (stored) {
    const page = (await loadPages(load, [stored])).get(stored);
    if (fits(page, !!year)) {
      return page!;
    }
  }
  if (!year) {
    return null;
  }
  const names =
    mediaType === 'movie'
      ? [`${name} (${year} film)`, `${name} (film)`, name]
      : [`${name} (${year} TV series)`, `${name} (TV series)`, `${name} (miniseries)`, name];
  const pages = await loadPages(load, names);
  return names.map((candidate) => pages.get(candidate)).find((page) => fits(page, true)) ?? null;
}

// What a lead says about how things go on or how they were received.
const BEYOND_PREMISE =
  /\b(seasons?|episodes?|finale|final|finally|later|eventual(ly)?|ultimate(ly)?|end(s|ed|ing)?|until|dea(d|th)s?|die[sd]?|dying|kill(s|ed|ing|er)?|murder(s|ed)?|reveal(s|ed|ing)?|twist|becom(es?|ing)|became|sequels?|prequels?|spin-?offs?|franchise|renew(ed|al)?|cancel(l?ed)?|conclud\w+|award\w*|nominat\w+|acclaim\w*|critics?|gross(ed|ing)?|ratings?|legacy)\b/i;
const PREMISE =
  /\b(follows?|following the|cent(er|re)s? (on|around)|revolv(es?|ing) around|tells the story|story of|set in|takes place|chronicles|depicts|focus(es)? on|premise)\b/i;

/** The first sentence says what it is, the others are kept only when they say what it is about. */
function premise(lead: string): string {
  return sentences(plain(lead))
    .filter((sentence, index) => (index === 0 || PREMISE.test(sentence)) && !BEYOND_PREMISE.test(sentence))
    .join(' ');
}

const FILM_SECTION = /^(plot|synopsis|themes?\b|.*\banalysis|production|reception|critical (response|reception))/i;
const AFTER_THE_FILM = /sequel|prequel|future|legacy|franchise|home (media|video)|re-?release|related|spin-?off|popular culture|merchandis|video game|television series|box office|accolades|awards|top ten|lists/i;
const NAMES_WHAT_CAME_AFTER = /\b(sequels?|prequels?|follow-?up|spin-?offs?|successor|instal?lments?|franchise|trilogy|(two|three|multi)[- ](part|film|picture)|(second|third|next) (film|movie|part|chapter)|part (two|three|ii|iii|2|3))\b/i;

/** Plot, themes, production and reception of a film that was watched, without what came after it. */
function filmText(wikitext: string, year: number | null): string {
  const parts: string[] = [];
  /** Level of the heading under which everything is taken, or left out. */
  let taken = 0;
  let skipped = 0;
  for (const { level, heading, body } of sections(wikitext).slice(1)) {
    if (skipped && level > skipped) {
      continue;
    }
    skipped = 0;
    if (level <= taken) {
      taken = 0;
    }
    if (AFTER_THE_FILM.test(heading)) {
      skipped = level;
      continue;
    }
    if (!taken && FILM_SECTION.test(heading)) {
      taken = level;
    }
    if (!taken) {
      continue;
    }
    const isPlot = /^(plot|synopsis)/i.test(heading);
    const text = isPlot
      ? plain(body)
      : sentences(plain(body))
          .filter(
            (sentence) =>
              !NAMES_WHAT_CAME_AFTER.test(sentence) &&
              !(year && [...sentence.matchAll(/\b(19|20)\d\d\b/g)].some((match) => Number(match[0]) > year + 1)),
          )
          .join(' ');
    if (text) {
      parts.push(`${heading}\n${text}`);
    }
  }
  return parts.join('\n\n');
}

interface Row {
  /** Numbers in the season. Several when one row or page tells several episodes. */
  readonly numbers: number[];
  readonly titles: string[];
  /** The titles without "Part 1" or "(1)", for a row of several episodes. */
  readonly stems: string[];
  readonly links: string[];
  readonly season: number;
  readonly summary: string;
  readonly page: string;
}

const stem = (name: string) => same(name.slice(0, 300).replace(/[,:]? ?(\(\d\)|\(?part \w+\)?)$/i, ''));

const numbersIn = (value: string) => (value.match(/\d+/g) ?? []).map(Number);

/** The rows of the episode lists of a page, each with its season. `unclear` when one of them cannot be placed. */
function rowsOf(page: Page, oneSeason: boolean): { rows: Row[]; unclear: boolean } {
  const ofPage = / (?:season|series) (\d+)$/i.exec(page.title);
  const headings = sections(page.text).flatMap(({ heading, start }) => {
    const match = /\b(?:season|series) (\d+)\b/i.exec(heading);
    return match ? [{ start, season: Number(match[1]) }] : [];
  });
  const rows: Row[] = [];
  let unclear = false;
  let next = 0;
  let above: number | null = null;
  // Both lists are in the order of the page, so one walk through each is enough.
  for (const template of templates(page.text)) {
    if (!/^episode list(\/sublist)?$/.test(template.name)) {
      continue;
    }
    while (next < headings.length && headings[next]!.start < template.start) {
      above = headings[next++]!.season;
    }
    const row = toRow(template, page, ofPage ? Number(ofPage[1]) : (above ?? (oneSeason ? 1 : null)));
    if (row) {
      rows.push(row);
    } else {
      unclear = true;
    }
  }
  return { rows, unclear };
}

function toRow({ params }: Template, page: Page, season: number | null): Row | null {
  const all = (name: string) =>
    [...params].filter(([key]) => new RegExp(`^${name}(_\\d+)?$`).test(key)).map(([, value]) => value);
  let numbers = all('episodenumber2').flatMap((value) => numbersIn(plain(value)));
  // Without a number in the season, the overall one is the same, but only in season 1.
  if (numbers.length === 0 && season === 1) {
    numbers = all('episodenumber').flatMap((value) => numbersIn(plain(value)));
  }
  // The second name is often the one in the language of the series, which is how TVmaze calls it.
  const raw = [...all('title'), ...all('rtitle'), ...all('alttitle')];
  if (season === null || numbers.length === 0) {
    return null;
  }
  return {
    season,
    numbers,
    titles: raw.map((value) => same(plain(value).replace(/^"|"$/g, ''))).filter(Boolean),
    stems: raw.map((value) => stem(plain(value).replace(/^"|"$/g, ''))).filter(Boolean),
    links: raw.flatMap((value) => /\[\[([^[\]|#]+)(?:\|[^[\]]*)?\]\]/.exec(value)?.[1]?.trim() ?? []),
    summary: plain(params.get('shortsummary') ?? ''),
    page: page.title,
  };
}

/** Only an episode's own page whose box agrees on season and number, and of it only what happens in it. */
function episodePlot(page: Page, episode: Episode, row: Row): string {
  const box = !page.section && infobox(page.text, 'television episode');
  if (!box) {
    return '';
  }
  const season = numbersIn(plain(box.params.get('season') ?? ''));
  const numbers = numbersIn(plain(box.params.get('episode') ?? ''));
  // A page that also tells a later episode is not read.
  if (season[0] !== episode.season || !numbers.includes(episode.number) || Math.max(...numbers) > Math.max(...row.numbers)) {
    return '';
  }
  const all = sections(page.text);
  const at = all.findIndex((section) => /^(plot|synopsis|plot summary|summary)$/i.test(section.heading));
  if (at < 0) {
    return '';
  }
  const rest = all.slice(at + 1);
  const end = rest.findIndex((section) => section.level <= all[at]!.level);
  return [all[at]!, ...rest.slice(0, end < 0 ? rest.length : end)]
    .map((section) => plain(section.body))
    .filter(Boolean)
    .join('\n');
}

interface FromWikipedia {
  readonly texts: SourceText[];
  /** "season number" of the episodes whose TVmaze number is not to be trusted. */
  readonly conflicts: ReadonlySet<string>;
}

async function wikipediaEpisodes(load: Load, title: SourceTitle, { episodes, unsure }: Cut): Promise<FromWikipedia> {
  const all = (which: (episode: Episode) => boolean) =>
    new Set(episodes.filter(which).map((episode) => key(episode.season, episode.number)));
  // Without a page or a table, TVmaze counts alone, but not where its season is longer than it should be.
  const none = { texts: [], conflicts: all((episode) => unsure.has(episode.season)) };
  if (episodes.length === 0) {
    return none;
  }
  const show = await findPage(load, title);
  /** A call failed, so a season without rows may have a table that did not come. */
  const failed = () => load.unavailable.has('Wikipedia');
  if (!show) {
    return failed() ? { texts: [], conflicts: all(() => true) } : none;
  }
  const name = show.title.replace(/ \([^)]*\)$/, '');
  // Only the pages of seasons that have an episode up to the marker are asked for.
  const seasons = [...new Set(episodes.map((episode) => episode.season))];
  const pages = await loadPages(load, [
    ...seasons.flatMap((season) => [
      `${show.title} season ${season}`,
      `${show.title} series ${season}`,
      `${name} season ${season}`,
    ]),
    `List of ${name} episodes`,
  ]);
  const oneSeason = title.totalSeasons === 1;
  const unique = new Map([show, ...pages.values()].map((page) => [page.title, page]));
  const read = [...unique.values()]
    // A season page first: it has the longer summaries.
    .sort((a, b) => Number(/ (season|series) \d+$/i.test(b.title)) - Number(/ (season|series) \d+$/i.test(a.title)))
    .map((page) => rowsOf(page, oneSeason));
  const rows = read.flatMap((page) => page.rows);
  /** A table did not come, or cannot be read: a season without rows may then have one that says otherwise. */
  const incomplete = failed() || read.some((page) => page.unclear);

  const released = all(() => true);
  // Decided before the episode pages are asked for: when only those fail, the names were already checked.
  const unchecked = new Set(incomplete ? seasons.filter((season) => !rows.some((row) => row.season === season)) : []);
  const conflicts = all((episode) => {
    const named = rows.filter(
      (row) => row.season === episode.season && row.numbers.includes(episode.number) && row.titles.length > 0,
    );
    const agrees = named.some(
      (row) =>
        row.titles.includes(same(episode.name)) || (row.numbers.length > 1 && row.stems.includes(stem(episode.name))),
    );
    return unchecked.has(episode.season) || (!agrees && (named.length > 0 || unsure.has(episode.season)));
  });
  const titleCount = new Map<string, number>();
  for (const episode of episodes) {
    const key = `${episode.season} ${same(episode.name)}`;
    titleCount.set(key, (titleCount.get(key) ?? 0) + 1);
  }
  const matched = episodes.flatMap((episode) => {
    // Two episodes of one name: a row could tell both.
    if (titleCount.get(`${episode.season} ${same(episode.name)}`)! > 1) {
      return [];
    }
    const fitting = rows.filter(
      (row) =>
        row.season === episode.season &&
        row.numbers.includes(episode.number) &&
        row.titles.includes(same(episode.name)) &&
        row.numbers.every((number) => released.has(key(row.season, number))),
    );
    return fitting.length > 0 ? [{ episode, fitting }] : [];
  });

  const linked = await loadPages(
    load,
    matched.flatMap(({ fitting }) => fitting.flatMap((row) => row.links)),
  );

  const texts = new Map<string, SourceText>();
  for (const { episode, fitting } of matched) {
    let found: { text: string; page: string; row: Row } | null = null;
    for (const row of fitting) {
      for (const link of row.links) {
        const page = linked.get(link);
        const text = page ? episodePlot(page, episode, row) : '';
        if (text) {
          found ??= { text, page: page!.title, row };
        }
      }
    }
    const withSummary = fitting.find((row) => row.summary);
    if (!found && withSummary) {
      found = { text: withSummary.summary, page: withSummary.page, row: withSummary };
    }
    if (found) {
      // A text about two episodes belongs to the later one.
      const number = Math.max(...found.row.numbers);
      texts.set(key(episode.season, number), {
        season: episode.season,
        episode: number,
        source: 'Wikipedia',
        url: address(found.page),
        licence: 'CC BY-SA 4.0',
        text: found.text,
      });
    }
  }
  return { texts: [...texts.values()], conflicts };
}

// ----

type Marker = Pick<ProgressCoord, 'status' | 'season' | 'episode'>;

export function createSources({ publicHost }: { publicHost: string }) {
  const http = createSourceHttp(publicHost);

  return {
    /** `upTo` is the marker of the title. Specials are not read: nothing says when they are seen. */
    async loadSources(title: SourceTitle, upTo: Marker): Promise<Sources> {
      const load: Load = { http, deadline: Date.now() + LOAD_MS, unavailable: new Set() };
      const attempt = async <T>(run: () => Promise<T>, otherwise: T): Promise<T> => {
        try {
          return await run();
        } catch (error) {
          note(load, error);
          return otherwise;
        }
      };

      /** One text of the page of the title itself. `point` is its season and its episode: (0, 0) or (1, 1). */
      const ofPage = async (point: 0 | 1, read: (page: Page) => string): Promise<SourceText[]> => {
        const page = await findPage(load, title);
        const text = page ? read(page) : '';
        return text
          ? [{ season: point, episode: point, source: 'Wikipedia', url: address(page!.title), licence: 'CC BY-SA 4.0', text }]
          : [];
      };

      let texts: SourceText[] = [];
      let doubtful: Sources['doubtful'] = [];
      if (upTo.status === 'not_started') {
        texts = await ofPage(0, (page) => premise(sections(page.text)[0]!.body));
      } else if (title.mediaType === 'movie') {
        if (upTo.status === 'watched') {
          texts = await ofPage(1, (page) => filmText(page.text, title.releaseYear));
        }
      } else {
        const cut = await attempt(() => episodesUpTo(load, title, upTo), NOTHING);
        const fromTvmaze = cut.episodes.flatMap((episode) => {
          const text = plain((episode.summary ?? '').replace(/<\/p>/gi, '\n'));
          return text
            ? [{ season: episode.season, episode: episode.number, source: 'TVmaze', url: episode.url, licence: 'CC BY-SA 4.0', text } as const]
            : [];
        });
        // Without the list of TVmaze nothing says which episode a row of Wikipedia is.
        const { texts: rows, conflicts } = await wikipediaEpisodes(load, title, cut);
        texts = [...fromTvmaze.filter((source) => !conflicts.has(key(source.season, source.episode))), ...rows]
          .map((source) => ({ ...source, text: withoutLookingAhead(source, cut) }))
          .filter((source) => source.text)
          .sort((a, b) => a.season - b.season || a.episode - b.episode);
        const told = new Set(texts.map((source) => key(source.season, source.episode)));
        doubtful = [...cut.episodes.filter((episode) => conflicts.has(key(episode.season, episode.number))), ...cut.withheld]
          .filter((episode) => !told.has(key(episode.season, episode.number)))
          .map(({ season, number }) => ({ season, episode: number }));
      }
      return { texts, unavailable: [...load.unavailable], doubtful };
    },
  };
}
