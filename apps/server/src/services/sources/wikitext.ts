// Just enough wikitext: templates with their parameters, sections, and plain text out of it.

export interface Template {
  /** Lower case, with spaces. */
  readonly name: string;
  readonly params: ReadonlyMap<string, string>;
  readonly start: number;
}

/** No real page nests this deep. A deeper one would cost time that grows with its square, so it says nothing. */
const MAX_DEPTH = 40;

/** Start and end of every `{{…}}`, inner ones too. One that never closes is left out. */
function braces(text: string): [start: number, end: number][] {
  const open: number[] = [];
  const found: [number, number][] = [];
  for (const match of text.matchAll(/\{\{|\}\}/g)) {
    if (match[0] === '{{') {
      if (open.push(match.index) > MAX_DEPTH) {
        return [];
      }
    } else if (open.length > 0) {
      found.push([open.pop()!, match.index + 2]);
    }
  }
  return found;
}

/** Parts between the pipes that belong to this template, not to a link or a template inside it. */
function splitParts(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (const match of body.matchAll(/\{\{|\}\}|\[\[|\]\]|\|/g)) {
    if (match[0] === '{{' || match[0] === '[[') {
      depth++;
    } else if (match[0] !== '|') {
      depth--;
    } else if (depth === 0) {
      parts.push(body.slice(from, match.index));
      from = match.index + 1;
    }
  }
  parts.push(body.slice(from));
  return parts;
}

function parseTemplate(text: string, start: number, end: number): Template {
  const [name, ...rest] = splitParts(text.slice(start + 2, end - 2));
  const params = new Map<string, string>();
  let position = 0;
  for (const part of rest) {
    const equals = part.indexOf('=');
    const key = part.slice(0, Math.max(0, equals)).trim();
    if (/^[\w ]+$/.test(key)) {
      params.set(key.toLowerCase(), part.slice(equals + 1).trim());
    } else {
      params.set(String(++position), part.trim());
    }
  }
  return { name: name!.replaceAll('_', ' ').trim().toLowerCase(), params, start };
}

export const stripComments = (text: string) => text.replace(/<!--[\s\S]*?(-->|$)/g, '');

export function templates(text: string): Template[] {
  return braces(text)
    .map(([start, end]) => parseTemplate(text, start, end))
    .sort((a, b) => a.start - b.start);
}

export interface Section {
  /** 0 for the lead. */
  readonly level: number;
  readonly heading: string;
  readonly body: string;
  readonly start: number;
}

/** The level and the words of a `== heading ==` line, or null. By hand: a pattern for it backtracks. */
function heading(line: string): { level: number; words: string } | null {
  const trimmed = line.trimEnd();
  let open = 0;
  while (open < 6 && trimmed[open] === '=') open++;
  let close = 0;
  while (close < 6 && trimmed[trimmed.length - 1 - close] === '=') close++;
  const level = Math.min(open, close);
  return level >= 2 && trimmed.length > 2 * level ? { level, words: trimmed.slice(level, -level).trim() } : null;
}

export function sections(text: string): Section[] {
  const headings = [...text.matchAll(/^==.*$/gm)].flatMap((match) => {
    const found = heading(match[0]);
    return found ? [{ ...found, start: match.index, end: match.index + match[0].length }] : [];
  });
  const lead = { level: 0, heading: '', body: text.slice(0, headings[0]?.start ?? text.length), start: 0 };
  return [
    lead,
    ...headings.map(({ level, words, start, end }, index) => ({
      level,
      heading: plain(words),
      body: text.slice(end, headings[index + 1]?.start ?? text.length),
      start,
    })),
  ];
}

/** What a template says inside a sentence. Every other one (notes, boxes, citations, hidden text) says nothing. */
function inline({ name, params }: Template): string {
  if (['nowrap', 'nobr', 'small', 'abbr', 'linktext', 'korean', 'nihongo'].includes(name)) {
    return params.get('1') ?? '';
  }
  if (['lang', 'transl', 'sort', 'w', 'visible anchor'].includes(name)) {
    return params.get('2') ?? params.get('1') ?? '';
  }
  if (name === 'convert' || name === 'cvt') {
    return `${params.get('1') ?? ''} ${params.get('2') ?? ''}`;
  }
  if (['spaced ndash', 'snd', 'spnd', 'ndash', 'mdash', 'spaced en dash', 'en dash', 'dash'].includes(name)) {
    return ' – ';
  }
  return name === "'" || name === "'s" ? name : '';
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '‹',
  gt: '›',
  quot: '"',
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};

/** Replaces from the inside out. Null when that takes more rounds than any real page nests. */
function peel(text: string, pattern: RegExp, replace: (whole: string, inner: string) => string): string | null {
  for (let round = 0; round <= MAX_DEPTH; round++) {
    const next = text.replace(pattern, replace);
    if (next === text) {
      return text;
    }
    text = next;
  }
  return null;
}

/** Without elements that a reader does not see. One that never closes takes all that follows with it. */
function withoutHidden(text: string): string {
  let kept = '';
  let from = 0;
  for (const tag of text.matchAll(/<(\w+)\b[^<>]*>/g)) {
    if (tag.index < from || !/display\s*:\s*none/i.test(tag[0])) {
      continue;
    }
    kept += text.slice(from, tag.index);
    const close = new RegExp(`</${tag[1]}\\s*>`, 'gi');
    close.lastIndex = tag.index + tag[0].length;
    from = close.exec(text) ? close.lastIndex : text.length;
  }
  return kept + text.slice(from);
}

/** Text without markup, references or anything a reader of the page would not see. */
export function plain(wikitext: string): string {
  const visible = withoutHidden(
    stripComments(wikitext)
      .replace(/<ref[^<>]*\/>/gi, '')
      .replace(/<(ref|gallery|timeline|math|score|syntaxhighlight)\b[\s\S]*?(<\/\1\s*>|$)/gi, ''),
  );
  // Innermost templates first, so that the outer one sees their words.
  const untemplated = peel(visible, /\{\{((?:(?!\{\{|\}\})[\s\S])*)\}\}/g, (whole) =>
    inline(parseTemplate(whole, 0, whole.length)),
  );
  // What is left of a template or table that never closes is cut with all that follows it.
  const untabled =
    untemplated === null ? null : peel(untemplated.replace(/\{\{[\s\S]*$/, ''), /\{\|(?:(?!\{\|)[\s\S])*?\n[ \t]*\|\}/g, () => '');
  const unlinked =
    untabled === null
      ? null
      : peel(untabled.replace(/^[ \t]*\{\|[\s\S]*$/m, ''), /\[\[((?:(?!\[\[|\]\])[\s\S])*)\]\]/g, (_, link) =>
          /^\s*(file|image|category)\s*:/i.test(link) ? '' : link.slice(link.lastIndexOf('|') + 1),
        );
  return (unlinked ?? '')
    .replace(/\[(?:https?:)?\/\/[^\s[\]]*(?:[ \t]+(?![ \t])([^[\]]*))?\]/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/'{2,}|__[A-Z]+__/g, '')
    .replace(/&(#x?[\da-f]+|\w+);/gi, (whole, code: string) => {
      if (code[0] !== '#') {
        return ENTITIES[code.toLowerCase()] ?? whole;
      }
      const point = Number(code[1]?.toLowerCase() === 'x' ? `0${code.slice(1)}` : code.slice(1));
      return point > 31 && point <= 0x10ffff && point !== 60 && point !== 62 ? String.fromCodePoint(point) : ' ';
    })
    .replace(/[<>]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/^ ?[=*#:;]+ ?|(?<![ =]) ?=+ ?$/gm, '')
    .replace(/\(\s*(?:[;,]\s*)?\)/g, '')
    .replace(/ ([,.;:])/g, '$1')
    .replace(/ ?\n\s*/g, '\n')
    .trim();
}

export function sentences(text: string): string[] {
  return text
    .split(/\n|(?<!\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Lt|Sgt|Col|Gen|vs|[A-Z])\.)(?<=[.!?]["”']?)\s+(?=["“'(]?[A-Z0-9])/)
    .filter(Boolean);
}
