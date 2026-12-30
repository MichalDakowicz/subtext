import { z } from 'zod';

// One JSON Schema that the strict mode of all three providers takes (their pages on structured output, 2026-12-29):
// every property required, no additional ones, no `oneOf`, no limits on numbers, texts and lists. What they do not take
// goes into the description, and Zod checks it afterwards.

type Node = Record<string, unknown> & {
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, Node>;
  required?: string[];
  items?: Node;
  anyOf?: Node[];
  oneOf?: Node[];
};

const UNSUPPORTED = ['$ref', 'allOf', 'not', 'prefixItems', 'patternProperties', 'propertyNames'];

/**
 * A field for the numbers of the sources behind an entry, for the schema of a question with web search.
 * They are the `number` of the sources that come back. Others are taken out.
 */
export const SourceNumbersSchema = z.array(z.number().int()).meta({
  description: 'The numbers n of the [source n] marks that stand with this in the material. Empty when there are none.',
  sourceNumbers: true,
});

const isNull = (node: Node) => node.type === 'null';
/** Zod writes simple unions as a list: `["string", "null"]`. */
const typesOf = (node: Node) => [node.type ?? []].flat();

function takesNull(node: Node): boolean {
  return typesOf(node).includes('null') || (node.anyOf ?? []).some(takesNull);
}

function nullable(node: Node): Node {
  if (takesNull(node)) {
    return node;
  }
  if (node.anyOf) {
    return { ...node, anyOf: [...node.anyOf, { type: 'null' }] };
  }
  // The short form is the only one that is documented for all three, but it does not go with an enum or a structure.
  return node.enum || node.properties || node.items
    ? { anyOf: [node, { type: 'null' }] }
    : { ...node, type: [...typesOf(node), 'null'] };
}

function strict(node: Node): Node {
  const { type, properties, required = [], items, anyOf, oneOf, enum: values, const: only, ...others } = node;
  const { description, additionalProperties, sourceNumbers: _own, $schema: _dialect, ...limits } = others;
  const unsupported = UNSUPPORTED.filter((keyword) => keyword in limits);
  if (unsupported.length > 0 || (additionalProperties ?? false) !== false) {
    throw new Error(`An AI schema cannot have ${unsupported.join(', ') || 'keys that are not listed, like z.record'}`);
  }
  const notes = Object.entries(limits)
    // The bounds of every z.int().
    .filter(([, value]) => Math.abs(Number(value)) !== Number.MAX_SAFE_INTEGER)
    .map(([keyword, value]) => `${keyword}: ${JSON.stringify(value)}`);
  const text = [description, notes.length > 0 ? `(${notes.join(', ')})` : ''].filter(Boolean).join(' ');
  const about = text ? { description: text } : {};

  const branches = anyOf ?? oneOf;
  if (branches) {
    const real = branches.filter((branch) => !isNull(branch)).map(strict);
    const union = real.length === 1 ? real[0]! : { anyOf: real };
    return { ...(real.length < branches.length ? nullable(union) : union), ...about };
  }
  if (!type) {
    throw new Error('An AI schema needs a type everywhere, so no z.unknown or z.any');
  }
  return {
    type,
    ...about,
    ...(only !== undefined ? { enum: [only] } : values ? { enum: values } : {}),
    ...(items ? { items: strict(items) } : {}),
    ...(type === 'object'
      ? {
          properties: Object.fromEntries(
            Object.entries(properties ?? {}).map(([name, property]) => [
              name,
              required.includes(name) ? strict(property) : nullable(strict(property)),
            ]),
          ),
          required: Object.keys(properties ?? {}),
          additionalProperties: false,
        }
      : {}),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether this is the branch of a union the value was written for. Zod decides if it is right. */
function fits(value: unknown, node: Node): boolean {
  const branches = node.anyOf ?? node.oneOf;
  if (branches) return branches.some((branch) => fits(value, branch));
  if (node.const !== undefined) return value === node.const;
  if (node.enum) return node.enum.includes(value);
  const types = typesOf(node);
  if (value === null) return types.includes('null');
  if (Array.isArray(value)) return types.includes('array');
  if (typeof value === 'number') return types.includes('number') || types.includes('integer');
  if (!isRecord(value)) return types.includes(typeof value);
  const properties = node.properties ?? {};
  return (
    types.includes('object') &&
    Object.keys(value).every((name) => name in properties) &&
    Object.entries(properties).every(
      ([name, property]) => fits(value[name], property) || (value[name] === null && !node.required?.includes(name)),
    )
  );
}

/** Without our own source marks: a model sometimes leaves them in a text. A mark that a page had in it stays. */
const withoutMarks = (text: string, codes: readonly number[]) =>
  codes.reduce((rest, code) => rest.replace(new RegExp(`\\s*[[(][^[\\]()]*\\b${code}\\b[^[\\]()]*[\\])]`, 'g'), ''), text);

/** Takes out what only the strict form put in: null for a field that was left out. And turns codes of sources into their numbers. */
function restore(value: unknown, node: Node, codes: readonly number[]): unknown {
  const branches = node.anyOf ?? node.oneOf;
  if (branches) {
    const branch = branches.find((candidate) => fits(value, candidate));
    return branch ? restore(value, branch, codes) : value;
  }
  if (Array.isArray(value) && node.items) {
    return node.sourceNumbers
      ? value.flatMap((code) => (codes.includes(code) ? codes.indexOf(code) + 1 : []))
      : value.map((item) => restore(item, node.items!, codes));
  }
  if (isRecord(value) && node.properties) {
    return Object.fromEntries(
      Object.entries(value).flatMap(([name, field]) => {
        const property = node.properties![name];
        if (!property) return [[name, field]];
        const leftOut = field === null && !node.required?.includes(name) && !fits(null, property);
        return leftOut ? [] : [[name, restore(field, property, codes)]];
      }),
    );
  }
  return typeof value === 'string' ? withoutMarks(value, codes) : value;
}

/** Throws for a schema that a provider would refuse. That is a mistake in our code, so a test of the caller finds it. */
export function compileSchema<T extends z.ZodType>(schema: T) {
  // `input`: what Zod takes, so a field with a default may be missing.
  const node = z.toJSONSchema(schema, { io: 'input', cycles: 'throw' }) as Node;
  const json = strict(node);
  if (json.type !== 'object') {
    throw new Error('An AI schema has to be an object at the top');
  }
  return {
    json,
    /** How many optional, nullable and union fields it has. Some models have a limit. */
    unions: JSON.stringify(json).match(/"anyOf":|"type":\[/g)?.length ?? 0,
    /** Only the checked data, or where the first mistake is. `codes`: what stands in the text for source 1, 2 and so on. */
    read(text: string, codes: readonly number[]): { data: z.output<T> } | { mistake: string } {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return { mistake: 'no JSON' };
      }
      const parsed = schema.safeParse(restore(value, node, codes));
      if (parsed.success) {
        return { data: parsed.data };
      }
      const [issue] = parsed.error.issues;
      return { mistake: `${issue?.code} at ${issue?.path.join('.')}` };
    },
  };
}
