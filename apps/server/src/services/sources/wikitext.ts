// Just enough wikitext: templates with their parameters, sections, and plain text out of it.

export interface Template {
  /** Lower case, with spaces. */
  readonly name: string;
  readonly params: ReadonlyMap<string, string>;
  readonly start: number;
}

/** Start and end of every `{{…}}`, inner ones too. One that never closes is left out. */
function braces(text: string): [start: number, end: number][] {
  const open: number[] = [];
  const found: [number, number][] = [];
  for (const match of text.matchAll(/\{\{|\}\}/g)) {
    if (match[0] === '{{') {
      open.push(match.index);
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
    const equals = /^\s*([\w ]+?)\s*=/.exec(part);
    if (equals) {
      params.set(equals[1]!.toLowerCase(), part.slice(equals[0].length).trim());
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

export function sections(text: string): Section[] {
  const headings = [...text.matchAll(/^(={2,6})[ \t]*(.+?)[ \t]*\1[ \t]*$/gm)];
  const lead = { level: 0, heading: '', body: text.slice(0, headings[0]?.index ?? text.length), start: 0 };
  return [
    lead,
    ...headings.map((match, index) => ({
      level: match[1]!.length,
      heading: plain(match[2]!),
      body: text.slice(match.index + match[0].length, headings[index + 1]?.index ?? text.length),
      start: match.index,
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

/** Text without markup, references or anything a reader of the page would not see. */
export function plain(wikitext: string): string {
  let text = stripComments(wikitext)
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<(ref|gallery|timeline|math|score|syntaxhighlight)\b[\s\S]*?(<\/\1\s*>|$)/gi, '')
    .replace(/<(\w+)\b[^>]*display\s*:\s*none[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  // Innermost templates first, so that the outer one sees their words.
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(/\{\{((?:(?!\{\{|\}\})[\s\S])*)\}\}/g, (whole) => inline(parseTemplate(whole, 0, whole.length)));
  }
  // What is left of a template or table that never closes is cut with all that follows it.
  text = text.replace(/\{\{[\s\S]*$/, '');
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(/\{\|(?:(?!\{\|)[\s\S])*?\n[ \t]*\|\}/g, '');
  }
  text = text.replace(/^[ \t]*\{\|[\s\S]*$/m, '');
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(/\[\[((?:(?!\[\[|\]\])[\s\S])*)\]\]/g, (_, link: string) =>
      /^\s*(file|image|category)\s*:/i.test(link) ? '' : link.slice(link.lastIndexOf('|') + 1),
    );
  }
  return text
    .replace(/\[(?:https?:)?\/\/[^\s\]]*[ \t]*([^\]]*)\]/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/'{2,}|__[A-Z]+__/g, '')
    .replace(/&(#x?[\da-f]+|\w+);/gi, (whole, code: string) => {
      if (code[0] !== '#') {
        return ENTITIES[code.toLowerCase()] ?? whole;
      }
      const point = Number(code[1]?.toLowerCase() === 'x' ? `0${code.slice(1)}` : code.slice(1));
      return point > 31 && point <= 0x10ffff && point !== 60 && point !== 62 ? String.fromCodePoint(point) : ' ';
    })
    .replace(/^[ \t]*[=*#:;]+[ \t]*|[ \t]*=+[ \t]*$/gm, '')
    .replace(/\(\s*[;,]?\s*\)/g, '')
    .replace(/[<>]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ([,.;:])/g, '$1')
    .replace(/ ?\n\s*/g, '\n')
    .trim();
}

export function sentences(text: string): string[] {
  return text
    .split(/\n|(?<!\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Lt|Sgt|Col|Gen|vs|[A-Z])\.)(?<=[.!?]["”']?)\s+(?=["“'(]?[A-Z0-9])/)
    .filter(Boolean);
}
