import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ConfidenceSchema,
  EntityKindSchema,
  EntityLaneSchema,
  FactLayerSchema,
  MediaTypeSchema,
  ProgressStatusSchema,
  ProviderIdSchema,
  SpaceModeSchema,
} from '@subtext/shared';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = fileURLToPath(
  new URL('../../../../supabase/migrations/0001_init.sql', import.meta.url),
);

const REQUIRED_TABLES = [
  'spaces',
  'space_titles',
  'viewing_progress',
  'entities',
  'entity_facts',
  'edges',
  'timeline_beats',
  'space_briefings',
  'user_secrets',
  'mcp_tokens',
  'research_runs',
] as const;

type TableName = (typeof REQUIRED_TABLES)[number];

const AUTHENTICATED_APP_TABLES: readonly TableName[] = [
  'spaces',
  'space_titles',
  'viewing_progress',
  'entities',
  'entity_facts',
  'edges',
  'timeline_beats',
  'space_briefings',
  'research_runs',
];

const SPACE_SCOPED_CHILD_TABLES: readonly TableName[] = [
  'space_titles',
  'viewing_progress',
  'entities',
  'entity_facts',
  'edges',
  'timeline_beats',
  'space_briefings',
  'research_runs',
];

const SERVER_ONLY_VAULT_TABLES: readonly TableName[] = ['user_secrets', 'mcp_tokens'];

const DEDUP_KEY_TABLES: readonly TableName[] = [
  'entities',
  'entity_facts',
  'edges',
  'timeline_beats',
];

const UPDATED_AT_TABLES: readonly TableName[] = [
  'spaces',
  'space_titles',
  'viewing_progress',
  'entities',
  'space_briefings',
  'user_secrets',
];

interface ParsedTable {
  readonly name: string;
  readonly rawBody: string;
  readonly items: readonly string[];
  readonly columns: ReadonlyMap<string, string>;
  readonly constraints: readonly string[];
}

interface ParsedPolicy {
  readonly name: string;
  readonly table: string;
  readonly command: 'select' | 'insert' | 'update' | 'delete' | 'all';
  readonly roles: readonly string[];
  readonly usingExpr: string | null;
  readonly withCheckExpr: string | null;
}

/**
 * Strips SQL `--` line comments and `/* ... *\/` block comments while preserving
 * single-quoted string literals and `$$...$$` dollar-quoted function bodies so
 * comments can never spoof security or schema assertions.
 */
function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;

  while (i < sql.length) {
    // Line comment
    if (sql[i] === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment
    if (sql[i] === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }

    // Single-quoted literal
    if (sql[i] === "'") {
      out += sql[i];
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'" && sql[i + 1] === "'") {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Dollar-quoted block (e.g. $$ ... $$ or $tag$ ... $tag$)
    if (sql[i] === '$') {
      const tagMatch = /^\$[a-zA-Z0-9_]*\$/.exec(sql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        out += tag;
        i += tag.length;
        const endIdx = sql.indexOf(tag, i);
        if (endIdx === -1) {
          out += sql.slice(i);
          break;
        }
        // Recursively strip comments inside PL/pgSQL body as well
        out += stripSqlComments(sql.slice(i, endIdx));
        out += tag;
        i = endIdx + tag.length;
        continue;
      }
    }

    out += sql[i];
    i += 1;
  }

  return out;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuotes = false;
  let start = 0;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "'") {
      if (inQuotes && body[i + 1] === "'") {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) {
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      const segment = normalizeWhitespace(body.slice(start, i));
      if (segment.length > 0) {
        parts.push(segment);
      }
      start = i + 1;
    }
  }

  const tail = normalizeWhitespace(body.slice(start));
  if (tail.length > 0) {
    parts.push(tail);
  }
  return parts;
}

function splitTopLevelStatements(cleanSql: string): string[] {
  const statements: string[] = [];
  let inQuotes = false;
  let dollarTag: string | null = null;
  let start = 0;

  for (let i = 0; i < cleanSql.length; i += 1) {
    if (dollarTag !== null) {
      if (cleanSql.startsWith(dollarTag, i)) {
        i += dollarTag.length - 1;
        dollarTag = null;
      }
      continue;
    }

    const ch = cleanSql[i];
    if (ch === "'") {
      if (inQuotes && cleanSql[i + 1] === "'") {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) {
      continue;
    }

    if (ch === '$') {
      const tagMatch = /^\$[a-zA-Z0-9_]*\$/.exec(cleanSql.slice(i));
      if (tagMatch) {
        dollarTag = tagMatch[0];
        i += dollarTag.length - 1;
        continue;
      }
    }

    if (ch === ';') {
      const stmt = normalizeWhitespace(cleanSql.slice(start, i));
      if (stmt.length > 0) {
        statements.push(stmt);
      }
      start = i + 1;
    }
  }

  const trailing = normalizeWhitespace(cleanSql.slice(start));
  if (trailing.length > 0) {
    statements.push(trailing);
  }
  return statements;
}

function parseTables(statements: readonly string[]): ReadonlyMap<string, ParsedTable> {
  const tables = new Map<string, ParsedTable>();

  for (const stmt of statements) {
    const headerMatch = /^create table(?:\s+if not exists)?\s+public\.([a-z_]+)\s*\((.*)\)$/i.exec(
      stmt,
    );
    if (!headerMatch) {
      continue;
    }
    const name = headerMatch[1]!.toLowerCase();
    const rawBody = headerMatch[2]!;
    const items = splitTopLevelCommas(rawBody);
    const columns = new Map<string, string>();
    const constraints: string[] = [];

    for (const item of items) {
      if (/^(constraint|unique|check|primary\s+key|foreign\s+key)\b/i.test(item)) {
        constraints.push(item.toLowerCase());
      } else {
        const colMatch = /^([a-z_][a-z0-9_]*)\s+(.+)$/i.exec(item);
        if (colMatch) {
          columns.set(colMatch[1]!.toLowerCase(), colMatch[2]!.toLowerCase());
        }
      }
    }

    tables.set(name, { name, rawBody: rawBody.toLowerCase(), items, columns, constraints });
  }

  return tables;
}

function extractBalancedParen(text: string, openIndex: number): { content: string; endIndex: number } {
  let depth = 0;
  let inQuotes = false;

  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      if (inQuotes && text[i + 1] === "'") {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) {
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return {
          content: normalizeWhitespace(text.slice(openIndex + 1, i)),
          endIndex: i,
        };
      }
    }
  }

  throw new Error(`Unbalanced parentheses in SQL fragment: ${text.slice(openIndex)}`);
}

function parsePolicies(statements: readonly string[]): readonly ParsedPolicy[] {
  const policies: ParsedPolicy[] = [];

  for (const stmt of statements) {
    const match =
      /^create policy\s+"([^"]+)"\s+on\s+public\.([a-z_]+)\s+for\s+(select|insert|update|delete|all)\s+to\s+([a-z0-9_,\s]+?)(?:\s+(using|with check)\s*\([\s\S]*)$/i.exec(
        stmt,
      );
    if (!match) {
      if (/^create policy\b/i.test(stmt)) {
        throw new Error(`Policy statement failed strict grammar check: ${stmt}`);
      }
      continue;
    }

    const name = match[1]!;
    const table = match[2]!.toLowerCase();
    const command = match[3]!.toLowerCase() as ParsedPolicy['command'];
    const roles = match[4]!
      .split(',')
      .map((r) => r.trim().toLowerCase())
      .filter(Boolean);

    const tailOffset = stmt.toLowerCase().indexOf(match[5]!.toLowerCase(), match[0].indexOf(match[4]!));
    const tail = stmt.slice(tailOffset);

    let usingExpr: string | null = null;
    let withCheckExpr: string | null = null;
    let cursor = 0;

    while (cursor < tail.length) {
      const rest = tail.slice(cursor).trimStart();
      if (rest.length === 0) {
        break;
      }
      const wsSkipped = tail.length - cursor - rest.length;
      cursor += wsSkipped;

      if (/^using\s*\(/i.test(rest)) {
        const parenIdx = tail.indexOf('(', cursor);
        const extracted = extractBalancedParen(tail, parenIdx);
        usingExpr = extracted.content.toLowerCase();
        cursor = extracted.endIndex + 1;
      } else if (/^with\s+check\s*\(/i.test(rest)) {
        const parenIdx = tail.indexOf('(', cursor);
        const extracted = extractBalancedParen(tail, parenIdx);
        withCheckExpr = extracted.content.toLowerCase();
        cursor = extracted.endIndex + 1;
      } else {
        throw new Error(`Unexpected trailing clause in policy "${name}": ${rest}`);
      }
    }

    policies.push({ name, table, command, roles, usingExpr, withCheckExpr });
  }

  return policies;
}

function extractInListLiterals(columnDef: string, columnName: string): string[] {
  const escaped = columnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\b${escaped}\\s+in\\s*\\(([^)]+)\\)`, 'i');
  const match = regex.exec(columnDef);
  if (!match) {
    return [];
  }
  return Array.from(match[1]!.matchAll(/'([^']+)'/g), (m) => m[1]!);
}

describe('supabase/migrations/0001_init.sql schema & RLS invariants', () => {
  const rawSql = readFileSync(MIGRATION_PATH, 'utf8');
  const cleanSql = stripSqlComments(rawSql);
  const statements = splitTopLevelStatements(cleanSql);
  const lowerStatements = statements.map((s) => s.toLowerCase());
  const tables = parseTables(statements);
  const policies = parsePolicies(statements);

  it('defines all 11 required tables in public schema with balanced SQL syntax and zero unexpected tables', () => {
    expect([...tables.keys()].sort()).toEqual([...REQUIRED_TABLES].sort());
    expect(lowerStatements[0]).toBe('begin');
    expect(lowerStatements[lowerStatements.length - 1]).toBe('commit');
    expect(lowerStatements).toContain('create extension if not exists pgcrypto');
  });

  it('enables ROW LEVEL SECURITY on every single table without forcing RLS on owner/service_role', () => {
    for (const tableName of REQUIRED_TABLES) {
      expect(
        lowerStatements,
        `Expected ENABLE ROW LEVEL SECURITY on public.${tableName}`,
      ).toContain(`alter table public.${tableName} enable row level security`);
    }

    const forcedRls = lowerStatements.filter((s) => s.includes('force row level security'));
    expect(forcedRls).toEqual([]);
  });

  it('revokes anon and public access across all tables and never grants privileges or policies to anon', () => {
    expect(lowerStatements).toContain('revoke all on all tables in schema public from anon');
    expect(lowerStatements).toContain('revoke all on all tables in schema public from public');
    expect(lowerStatements).toContain('revoke all on all sequences in schema public from anon');
    expect(lowerStatements).toContain(
      'alter default privileges in schema public revoke all on tables from anon',
    );

    const anonGrants = lowerStatements.filter(
      (s) => s.startsWith('grant ') && /\bto\b[^;]*\banon\b/.test(s),
    );
    expect(anonGrants).toEqual([]);

    const anonPolicies = policies.filter((p) => p.roles.includes('anon') || p.roles.includes('public'));
    expect(anonPolicies).toEqual([]);
  });

  it('revokes ALL global and default privileges from authenticated before explicit CRUD grants so TRUNCATE never bypasses RLS', () => {
    const requiredAuthenticatedRevokes = [
      'revoke all on all tables in schema public from authenticated',
      'revoke all on all sequences in schema public from authenticated',
      'alter default privileges in schema public revoke all on tables from authenticated',
      'alter default privileges in schema public revoke all on sequences from authenticated',
    ] as const;

    const authenticatedGrantIndices = lowerStatements.reduce<number[]>((acc, stmt, idx) => {
      if (stmt.startsWith('grant ') && /\bto\b[\s\S]*\bauthenticated\b/.test(stmt)) {
        acc.push(idx);
      }
      return acc;
    }, []);

    expect(authenticatedGrantIndices.length).toBeGreaterThan(0);
    const firstAuthenticatedGrantIdx = Math.min(...authenticatedGrantIndices);

    for (const revokeStmt of requiredAuthenticatedRevokes) {
      const revokeIdx = lowerStatements.indexOf(revokeStmt);
      expect(revokeIdx, `Missing statement: ${revokeStmt}`).toBeGreaterThan(-1);
      expect(
        revokeIdx,
        `Expected "${revokeStmt}" to execute before any GRANT ... TO authenticated`,
      ).toBeLessThan(firstAuthenticatedGrantIdx);
    }

    const defaultGrantsToAuthenticated = lowerStatements.filter(
      (s) =>
        s.startsWith('alter default privileges ') &&
        /\bgrant\b/.test(s) &&
        /\bto\b[\s\S]*\bauthenticated\b/.test(s),
    );
    expect(defaultGrantsToAuthenticated).toEqual([]);

    for (const grantIdx of authenticatedGrantIndices) {
      const grantStmt = lowerStatements[grantIdx]!;
      expect(grantStmt).toMatch(/^grant select, insert, update, delete on table\b/);
      expect(grantStmt).not.toMatch(/\b(all|truncate|references|trigger)\b/);
    }
  });

  it('prevents authenticated users from directly selecting or mutating user_secrets and mcp_tokens', () => {
    for (const vaultTable of SERVER_ONLY_VAULT_TABLES) {
      expect(lowerStatements).toContain(
        `revoke all on table public.${vaultTable} from authenticated`,
      );
      expect(lowerStatements).toContain(`revoke all on table public.${vaultTable} from anon`);

      // Ensure no GRANT statement grants any privilege on vaultTable to authenticated
      const grantsToAuthenticated = lowerStatements.filter(
        (s) =>
          s.startsWith('grant ') &&
          s.includes(`public.${vaultTable}`) &&
          /\bto\b[\s\S]*\bauthenticated\b/.test(s),
      );
      expect(
        grantsToAuthenticated,
        `public.${vaultTable} must NEVER be granted to authenticated`,
      ).toEqual([]);

      // Ensure zero RLS policies on vaultTable target authenticated or public
      const authPolicies = policies.filter(
        (p) =>
          p.table === vaultTable &&
          (p.roles.includes('authenticated') || p.roles.includes('anon') || p.roles.includes('public')),
      );
      expect(
        authPolicies,
        `public.${vaultTable} must have zero authenticated/anon RLS policies`,
      ).toEqual([]);

      // Ensure no blanket GRANT ON ALL TABLES IN SCHEMA public TO authenticated exists
      const blanketAuthGrants = lowerStatements.filter(
        (s) =>
          s.startsWith('grant ') &&
          s.includes('on all tables in schema public') &&
          /\bto\b[\s\S]*\bauthenticated\b/.test(s),
      );
      expect(blanketAuthGrants).toEqual([]);

      // Ensure service_role policy exists so Supabase linter sees an explicit policy
      const servicePolicies = policies.filter(
        (p) =>
          p.table === vaultTable &&
          p.roles.length === 1 &&
          p.roles[0] === 'service_role',
      );
      expect(servicePolicies).toHaveLength(1);
    }
  });

  it('enforces explicit SELECT, INSERT, UPDATE, DELETE RLS policies for authenticated on all 9 application tables with parent space ownership checks', () => {
    for (const tableName of AUTHENTICATED_APP_TABLES) {
      const tablePolicies = policies.filter(
        (p) => p.table === tableName && p.roles.length === 1 && p.roles[0] === 'authenticated',
      );
      expect(
        tablePolicies.map((p) => p.command).sort(),
        `Expected exact 4 CRUD policies for authenticated on public.${tableName}`,
      ).toEqual(['delete', 'insert', 'select', 'update']);

      const isChild = SPACE_SCOPED_CHILD_TABLES.includes(tableName);

      for (const policy of tablePolicies) {
        if (policy.command === 'select' || policy.command === 'delete') {
          expect(policy.usingExpr).not.toBeNull();
          expect(policy.withCheckExpr).toBeNull();
          expect(policy.usingExpr).toContain('auth.uid() = user_id');
          if (isChild) {
            expect(policy.usingExpr).toContain('from public.spaces');
            expect(policy.usingExpr).toContain('s.id = space_id');
            expect(policy.usingExpr).toContain('s.user_id = auth.uid()');
          }
        } else if (policy.command === 'insert') {
          expect(policy.usingExpr).toBeNull();
          expect(policy.withCheckExpr).not.toBeNull();
          expect(policy.withCheckExpr).toContain('auth.uid() = user_id');
          if (isChild) {
            expect(policy.withCheckExpr).toContain('from public.spaces');
            expect(policy.withCheckExpr).toContain('s.id = space_id');
            expect(policy.withCheckExpr).toContain('s.user_id = auth.uid()');
          }
        } else if (policy.command === 'update') {
          expect(policy.usingExpr).not.toBeNull();
          expect(policy.withCheckExpr).not.toBeNull();
          expect(policy.usingExpr).toContain('auth.uid() = user_id');
          expect(policy.withCheckExpr).toContain('auth.uid() = user_id');
          if (isChild) {
            expect(policy.usingExpr).toContain('from public.spaces');
            expect(policy.withCheckExpr).toContain('from public.spaces');
          }
        }
      }
    }
  });

  it('ensures every user table has id UUID PK and user_id referencing auth.users(id) ON DELETE CASCADE', () => {
    for (const tableName of REQUIRED_TABLES) {
      const table = tables.get(tableName)!;
      expect(table.columns.get('id')).toBe('uuid primary key default gen_random_uuid()');
      expect(table.columns.get('user_id')).toBe(
        'uuid not null references auth.users(id) on delete cascade',
      );
    }
  });

  it('enforces NOT NULL, non-negative (>= 0) checks, and zero silent defaults on spoiler-coordinate columns', () => {
    const spoilerCoordinateSpecs: ReadonlyArray<{
      readonly table: TableName;
      readonly columns: readonly [string, string];
      readonly allowZeroDefault: boolean;
    }> = [
      { table: 'entities', columns: ['debut_season', 'debut_episode'], allowZeroDefault: false },
      { table: 'entity_facts', columns: ['source_season', 'source_episode'], allowZeroDefault: false },
      { table: 'edges', columns: ['source_season', 'source_episode'], allowZeroDefault: false },
      { table: 'timeline_beats', columns: ['season', 'episode'], allowZeroDefault: false },
      { table: 'space_briefings', columns: ['season', 'episode'], allowZeroDefault: false },
      { table: 'viewing_progress', columns: ['season', 'episode'], allowZeroDefault: true },
    ];

    for (const spec of spoilerCoordinateSpecs) {
      const table = tables.get(spec.table)!;
      for (const col of spec.columns) {
        const def = table.columns.get(col);
        expect(def, `Missing ${spec.table}.${col}`).toBeDefined();
        expect(def).toMatch(/\b(int|integer)\s+not\s+null\b/);
        expect(def).toContain(`check (${col} >= 0)`);
        if (!spec.allowZeroDefault) {
          expect(
            def,
            `${spec.table}.${col} must not default to 0 (prevents untagged facts leaking at not_started)`,
          ).not.toContain('default');
        } else {
          expect(def).toContain('default 0');
        }
      }
    }
  });

  it('enforces UNIQUE (space_id, dedup_key) on every table with dedup_key and all other domain uniqueness keys', () => {
    for (const [tableName, table] of tables) {
      const hasDedupColumn = table.columns.has('dedup_key');
      const shouldHaveDedup = DEDUP_KEY_TABLES.includes(tableName as TableName);
      expect(hasDedupColumn, `Unexpected dedup_key presence on ${tableName}`).toBe(shouldHaveDedup);

      if (hasDedupColumn) {
        expect(table.columns.get('dedup_key')).toContain('text not null');
        const hasCompositeUnique = table.constraints.some((c) =>
          /\bunique\s*\(\s*space_id\s*,\s*dedup_key\s*\)/.test(c),
        );
        expect(
          hasCompositeUnique,
          `Expected UNIQUE (space_id, dedup_key) on public.${tableName}`,
        ).toBe(true);
      }
    }

    expect(
      tables
        .get('viewing_progress')!
        .constraints.some((c) => /\bunique\s*\(\s*space_id\s*,\s*title_id\s*,\s*user_id\s*\)/.test(c)),
    ).toBe(true);

    expect(
      tables
        .get('space_briefings')!
        .constraints.some((c) =>
          /\bunique\s*\(\s*space_id\s*,\s*title_id\s*,\s*season\s*,\s*episode\s*,\s*mode\s*\)/.test(
            c,
          ),
        ),
    ).toBe(true);

    expect(
      tables
        .get('user_secrets')!
        .constraints.some((c) => /\bunique\s*\(\s*user_id\s*,\s*provider\s*\)/.test(c)),
    ).toBe(true);

    const tokenHashDef = tables.get('mcp_tokens')!.columns.get('token_hash')!;
    expect(tokenHashDef).toContain('text not null unique');
    expect(tokenHashDef).toContain("token_hash not like 'stx_%'");
  });

  it('keeps SQL CHECK enum values strictly synchronized with @subtext/shared Zod contracts', () => {
    expect(extractInListLiterals(tables.get('spaces')!.columns.get('mode')!, 'mode')).toEqual(
      SpaceModeSchema.options,
    );
    expect(
      extractInListLiterals(tables.get('space_briefings')!.columns.get('mode')!, 'mode'),
    ).toEqual(SpaceModeSchema.options);
    expect(
      extractInListLiterals(tables.get('research_runs')!.columns.get('mode')!, 'mode'),
    ).toEqual(SpaceModeSchema.options);

    expect(
      extractInListLiterals(tables.get('space_titles')!.columns.get('media_type')!, 'media_type'),
    ).toEqual(MediaTypeSchema.options);

    expect(
      extractInListLiterals(tables.get('viewing_progress')!.columns.get('status')!, 'status'),
    ).toEqual(ProgressStatusSchema.options);

    expect(extractInListLiterals(tables.get('entities')!.columns.get('kind')!, 'kind')).toEqual(
      EntityKindSchema.options,
    );
    expect(extractInListLiterals(tables.get('entities')!.columns.get('lane')!, 'lane')).toEqual(
      EntityLaneSchema.options,
    );

    expect(
      extractInListLiterals(tables.get('entity_facts')!.columns.get('layer')!, 'layer'),
    ).toEqual(FactLayerSchema.options);

    for (const tableWithConfidence of ['entity_facts', 'edges', 'timeline_beats'] as const) {
      expect(
        extractInListLiterals(
          tables.get(tableWithConfidence)!.columns.get('confidence')!,
          'confidence',
        ),
      ).toEqual(ConfidenceSchema.options);
    }

    expect(
      extractInListLiterals(tables.get('user_secrets')!.columns.get('provider')!, 'provider'),
    ).toEqual(ProviderIdSchema.options);

    expect(
      extractInListLiterals(tables.get('research_runs')!.columns.get('status')!, 'status'),
    ).toEqual(['queued', 'running', 'completed', 'failed']);
  });

  it('enforces cascading foreign keys, self-reference rules, updated_at triggers, cross-space triggers, and spoiler-gate indexes', () => {
    for (const childTable of SPACE_SCOPED_CHILD_TABLES) {
      expect(tables.get(childTable)!.columns.get('space_id')).toBe(
        'uuid not null references public.spaces(id) on delete cascade',
      );
    }

    expect(tables.get('viewing_progress')!.columns.get('title_id')).toBe(
      'uuid not null references public.space_titles(id) on delete cascade',
    );
    expect(tables.get('entities')!.columns.get('debut_title_id')).toBe(
      'uuid not null references public.space_titles(id) on delete cascade',
    );
    expect(tables.get('entity_facts')!.columns.get('entity_id')).toBe(
      'uuid not null references public.entities(id) on delete cascade',
    );
    expect(tables.get('entity_facts')!.columns.get('source_title_id')).toBe(
      'uuid not null references public.space_titles(id) on delete cascade',
    );
    expect(tables.get('edges')!.columns.get('from_entity_id')).toBe(
      'uuid not null references public.entities(id) on delete cascade',
    );
    expect(tables.get('edges')!.columns.get('to_entity_id')).toBe(
      'uuid not null references public.entities(id) on delete cascade',
    );
    expect(tables.get('edges')!.columns.get('source_title_id')).toBe(
      'uuid not null references public.space_titles(id) on delete cascade',
    );
    expect(
      tables.get('edges')!.constraints.some((c) => c.includes('from_entity_id <> to_entity_id')),
    ).toBe(true);

    expect(tables.get('timeline_beats')!.columns.get('title_id')).toBe(
      'uuid not null references public.space_titles(id) on delete cascade',
    );
    expect(tables.get('timeline_beats')!.columns.get('cause_beat_id')).toBe(
      'uuid references public.timeline_beats(id) on delete set null',
    );
    expect(tables.get('space_briefings')!.columns.get('title_id')).toBe(
      'uuid not null references public.space_titles(id) on delete cascade',
    );

    // updated_at triggers
    for (const tableName of UPDATED_AT_TABLES) {
      expect(tables.get(tableName)!.columns.has('updated_at')).toBe(true);
      const hasTrigger = lowerStatements.some(
        (s) =>
          s.startsWith('create trigger ') &&
          s.includes(`before update on public.${tableName}`) &&
          s.includes('execute function public.set_updated_at()'),
      );
      expect(hasTrigger, `Missing set_updated_at trigger on public.${tableName}`).toBe(true);
    }

    // Cross-space scope enforcement triggers on all 8 space-scoped child tables
    for (const childTable of SPACE_SCOPED_CHILD_TABLES) {
      const hasScopeTrigger = lowerStatements.some(
        (s) =>
          s.startsWith('create trigger ') &&
          s.includes(`before insert or update on public.${childTable}`) &&
          s.includes('execute function public.enforce_'),
      );
      expect(hasScopeTrigger, `Missing cross-space trigger on public.${childTable}`).toBe(true);
    }

    // Ensure PL/pgSQL trigger bodies never evaluate `old.*` inside an `if tg_op = 'INSERT' or ...` expression
    const unsafeOldInInsertIf = lowerStatements.filter(
      (s) =>
        s.startsWith('create or replace function ') &&
        /if\s+[^;]*tg_op\s*=\s*'insert'\s+or\s+[^;]*\bold\./i.test(s),
    );
    expect(unsafeOldInInsertIf).toEqual([]);

    // Key spoiler-gate, entity, tenant, and token indexes
    const indexStatements = lowerStatements.filter((s) => s.startsWith('create index '));
    expect(
      indexStatements.some((s) =>
        s.includes('on public.entity_facts (space_id, source_title_id, source_season, source_episode)'),
      ),
    ).toBe(true);
    expect(
      indexStatements.some((s) =>
        s.includes('on public.edges (space_id, source_title_id, source_season, source_episode)'),
      ),
    ).toBe(true);
    expect(indexStatements.some((s) => s.includes('on public.entity_facts (entity_id)'))).toBe(true);
    expect(indexStatements.some((s) => s.includes('on public.mcp_tokens (token_hash)'))).toBe(true);
    for (const childTable of SPACE_SCOPED_CHILD_TABLES) {
      expect(
        indexStatements.some((s) => s.includes(`on public.${childTable} (space_id, user_id)`)),
        `Expected (space_id, user_id) index on public.${childTable}`,
      ).toBe(true);
    }

    // Zero private IPs or secret literals in migration SQL
    expect(rawSql).not.toMatch(/\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+\b/);
  });

  it('prevents mutable space_id across all 8 space-scoped child tables via prevent_space_id_change()', () => {
    const preventSpaceIdFn = lowerStatements.find((s) =>
      s.startsWith('create or replace function public.prevent_space_id_change()'),
    );
    expect(preventSpaceIdFn, 'Missing public.prevent_space_id_change() function').toBeDefined();
    expect(preventSpaceIdFn).toContain('returns trigger');
    expect(preventSpaceIdFn).toContain('language plpgsql');
    expect(preventSpaceIdFn).toContain('set search_path = pg_catalog, public');
    expect(preventSpaceIdFn).toContain('if new.space_id is distinct from old.space_id then');
    expect(preventSpaceIdFn).toContain('raise exception');
    expect(preventSpaceIdFn).toContain("errcode = '42501'");

    for (const childTable of SPACE_SCOPED_CHILD_TABLES) {
      const hasPreventSpaceIdTrigger = lowerStatements.some(
        (s) =>
          s.startsWith('create trigger ') &&
          s.includes(`before update on public.${childTable}`) &&
          s.includes('for each row execute function public.prevent_space_id_change()'),
      );
      expect(
        hasPreventSpaceIdTrigger,
        `Missing prevent_space_id_change BEFORE UPDATE trigger on public.${childTable}`,
      ).toBe(true);
    }

    const allPreventSpaceIdTriggers = lowerStatements.filter(
      (s) =>
        s.startsWith('create trigger ') && s.includes('execute function public.prevent_space_id_change()'),
    );
    expect(allPreventSpaceIdTriggers).toHaveLength(SPACE_SCOPED_CHILD_TABLES.length);
  });
});

describe('supabase/migrations/0002_space_functions.sql', () => {
  const statements = splitTopLevelStatements(
    stripSqlComments(
      readFileSync(
        fileURLToPath(new URL('../../../../supabase/migrations/0002_space_functions.sql', import.meta.url)),
        'utf8',
      ),
    ),
  ).map((statement) => normalizeWhitespace(statement).toLowerCase());
  const functions = statements.filter((statement) => statement.startsWith('create or replace function'));

  it('only adds functions, in one transaction, so the version before keeps working', () => {
    expect(statements[0]).toBe('begin');
    expect(statements.at(-1)).toBe('commit');
    expect(functions).toHaveLength(4);
    for (const statement of statements.slice(1, -1)) {
      expect(statement).toMatch(/^(create or replace function|revoke|grant execute|notify) /);
    }
  });

  it('runs every function as the caller, so row-level security applies, and lets only signed-in users call it', () => {
    for (const definition of functions) {
      const name = /^create or replace function (public\.\w+)/.exec(definition)![1]!;
      expect(definition, name).toContain("security invoker set search_path = ''");
      expect(definition, name).not.toContain('security definer');
      const about = (verb: string) =>
        statements.filter((statement) => statement.startsWith(`${verb} on function ${name}(`));
      expect(about('revoke all'), name).toEqual([expect.stringMatching(/ from public, anon$/)]);
      expect(about('grant execute'), name).toEqual([expect.stringMatching(/ to authenticated$/)]);
    }
  });
});
