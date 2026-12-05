// The pin of the channel door's set and the guards held to it (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// M3): the copy is the set its provenance names and no byte of it has moved; every example line and verdict passes the
// guards; every line of `invalid.json` is refused as parsed, and of `rejected.json` the one a parsed line can show (a
// name holding a lone surrogate). The guards are written by hand to the schemas' subset, so the field tables and the
// patterns are held to the schemas' own text here.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACT_FIELDS, CHANNEL_ACTS, isActLine, isActVerdict, PATTERNS, THREAD_ACT_FLOOR, THREAD_ACTS } from './acts';

const PIN = join(__dirname, 'channel-act');
const SET = join(PIN, 'set');

function filesOf(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.push(relative(root, path).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(SET, path), 'utf8'));

// The set's README: the SHA-256 of the lines `<sha256>  <path>\n` of every file but MANIFEST.json, sorted by path.
function digestOf(root: string): string {
  const lines = filesOf(root)
    .filter((path) => path !== 'MANIFEST.json')
    .map((path) => `${sha256(readFileSync(join(root, path)))}  ${path}\n`);
  return sha256(lines.join(''));
}

type Schema = { $defs: Record<string, { pattern?: string }>; oneOf: Array<{ properties: Record<string, { const?: unknown; enum?: unknown[] }>; required: string[]; additionalProperties: boolean }> };

describe('the pin of the channel door’s set', () => {
  const manifest = readJson('MANIFEST.json') as { version: number; digest: string; files: Record<string, string> };
  const provenance = readFileSync(join(PIN, 'PROVENANCE.md'), 'utf8');

  it('recomputes to the manifest’s digest, which its provenance names, of the set version it names', () => {
    const digest = digestOf(SET);
    expect(digest).toBe(manifest.digest);
    expect(provenance.match(/\b[0-9a-f]{64}\b/g)).toEqual([digest]);
    const row = /\|\s*(\d+)\s*\|\s*`[0-9a-f]{64}`\s*\|/.exec(provenance);
    expect(Number(row?.[1])).toBe(manifest.version);
  });

  it('holds exactly the files its manifest lists, each with its listed hash', () => {
    const held = filesOf(SET).filter((path) => path !== 'MANIFEST.json');
    expect(held).toEqual(Object.keys(manifest.files).sort());
    for (const path of held) expect(sha256(readFileSync(join(SET, path))), path).toBe(manifest.files[path]);
  });

  it('is the set an act on a thread needs, whose `--set` line says so and lists every act', () => {
    expect(manifest.version).toBe(THREAD_ACT_FLOOR);
    const set = (readJson('examples/verdicts.json') as Array<Record<string, unknown>>).filter((v) => 'door' in v);
    expect(set).toEqual([{ acts: [...CHANNEL_ACTS], door: 'channel-act', set: THREAD_ACT_FLOOR, v: 1 }]);
    expect([...THREAD_ACTS].sort()).toEqual(['add', 'create', 'remove', 'retire']);
  });
});

describe('the guards, held to the schemas’ text', () => {
  const line = readJson('schema/act-line.schema.json') as Schema;
  const verdict = readJson('schema/verdict.schema.json') as Schema;

  it('give each act exactly the fields its schema requires, and no other', () => {
    const tables = Object.fromEntries(line.oneOf.map((shape) => [shape.properties.act!.const as string, { required: shape.required, closed: !shape.additionalProperties, fields: Object.keys(shape.properties).sort() }]));
    expect(Object.keys(tables).sort()).toEqual([...CHANNEL_ACTS].sort());
    for (const act of CHANNEL_ACTS) {
      expect(tables[act], act).toEqual({ required: [...ACT_FIELDS[act]], closed: true, fields: [...ACT_FIELDS[act]].sort() });
    }
  });

  it('read each id by the schemas’ own patterns', () => {
    for (const [name, def] of Object.entries({ ...line.$defs, ...verdict.$defs })) {
      if (def.pattern === undefined) continue;
      expect(PATTERNS[name as keyof typeof PATTERNS]?.source, name).toBe(def.pattern);
    }
  });
});

describe('the guards over the set’s examples', () => {
  it('take every example line, and every verdict', () => {
    const lines = readJson('examples/lines.json') as Array<{ act: string }>;
    expect(lines.map((l) => l.act).sort()).toEqual([...CHANNEL_ACTS].sort());
    for (const l of lines) expect(isActLine(l), JSON.stringify(l)).toBe(true);
    const verdicts = (readJson('examples/verdicts.json') as Array<Record<string, unknown>>).filter((v) => !('door' in v));
    expect(verdicts.length).toBeGreaterThanOrEqual(6);
    for (const v of verdicts) expect(isActVerdict(v), JSON.stringify(v)).toBe(true);
  });

  it('refuse every line of invalid.json as parsed', () => {
    const invalid = readJson('examples/invalid.json') as Array<{ line: string; why: string }>;
    for (const { line, why } of invalid) expect(isActLine(JSON.parse(line)), why).toBe(false);
  });

  it('refuse a name holding a lone surrogate; `v` written 1.0 is a parsed 1, which only what is sent can show', () => {
    const rejected = readJson('examples/rejected.json') as Array<{ line: string; why: string }>;
    const [fraction, surrogate] = [rejected.find((r) => r.why.includes('1.0'))!, rejected.find((r) => r.why.includes('surrogate'))!];
    expect(isActLine(JSON.parse(surrogate.line))).toBe(false);
    // a press arrives parsed: what the door is written is the line serialised again, whose `v` reads 1
    const parsed = JSON.parse(fraction.line) as unknown;
    expect(isActLine(parsed)).toBe(true);
    expect(JSON.stringify(parsed)).toContain('"v":1,');
  });

  it('count a name’s length in characters, as the schema does', () => {
    const create = (name: string) => ({ v: 1, key: 'c4a70000-0000-4000-8000-000000000006', act: 'create', name, thread: '0b7e2a44-91c3-4d5e-8f60-1a2b3c4d5e6f', session: '6a1f0c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b' });
    expect(isActLine(create('😀'.repeat(64)))).toBe(true);
    expect(isActLine(create('😀'.repeat(65)))).toBe(false);
    expect(isActLine(create('la\udc00unch'))).toBe(false);
  });

  it('refuse a verdict out of its shape', () => {
    const applied = { v: 1, key: 'c4a70000-0000-4000-8000-000000000001', act: 'add', verdict: 'applied', channel: '5c2a9e10-7b3d-8f41-9a6c-2d4e6f8a0b1c', request: '9f8e7d6c5b4a39281706f5e4d3c2b1a0', words: 'in desk' };
    expect(isActVerdict(applied)).toBe(true);
    for (const [why, wrong] of [
      ['no request', { ...applied, request: undefined }],
      ['a field it does not list', { ...applied, session: '6a1f0c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b' }],
      ['an upper-case key', { ...applied, key: applied.key.toUpperCase() }],
      ['a verdict it has not', { ...applied, verdict: 'stale' }],
      ['words not a string', { ...applied, words: 7 }],
      ['a retire naming a channel', { v: 1, key: applied.key, act: 'retire', verdict: 'applied', channel: applied.channel, words: 'retired' }],
      ['a refusal with another reason', { v: 1, key: applied.key, act: 'add', verdict: 'refused', reason: 'bound', words: 'no' }],
      ['a pending pin', { v: 1, key: applied.key, act: 'pin', verdict: 'pending', channel: applied.channel, request: applied.request, words: 'asked' }],
      ['an array', [applied]],
    ] as const) {
      expect(isActVerdict(JSON.parse(JSON.stringify(wrong)) as unknown), why).toBe(false);
    }
  });
});
