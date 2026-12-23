// The pin of the words door's set and the reply press held to it (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// MS10, MS12 and M4): the copy is the set its provenance names and no byte of it has moved; a press is a reply press
// exactly where its one line is the set's line less `press`; the proof is the press in the protocol's canonical form and
// reads back to it; and every example verdict passes the guard.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalize, type Press } from 'org-protocol';
import { isWordsVerdict, pressOfProof, proofOf, REPLY_PATTERNS, replyLineOf, replyPressError, REPLY_TEXT_MAX } from './reply';

const PIN = join(__dirname, 'words');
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

type Schema = { $defs: Record<string, { pattern?: string; maxLength?: number }> };

const KEY = 'd0e50000-0000-4000-8000-000000000001';
const SESSION = '6a1f0c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const line = (over: Record<string, unknown> = {}) => ({ v: 1, key: KEY, act: 'reply', session: SESSION, text: 'go on, and push it when the tests pass', ...over });
/** A press in the protocol's shape (unsigned here: these guards read its shape, never its signature). */
const press = (over: Partial<Press> = {}, lines: Array<Record<string, unknown>> = [line()]): Press =>
  ({
    v: 1,
    key: 'press-0001',
    org: 'org-words',
    machine: 'mref-words-0000001',
    member: 'mem-owner',
    device: 'dev-mac',
    kind: 'message',
    record: null,
    bound: null,
    lines,
    bytes: [],
    signed: '2026-12-04T09:00:00.000Z',
    sig: { alg: 'ed25519', kid: 'k1', sig: 'AAAA' },
    ...over,
  }) as unknown as Press;

describe('the pin of the words door’s set', () => {
  const manifest = readJson('MANIFEST.json') as { version: number; digest: string };
  const provenance = readFileSync(join(PIN, 'PROVENANCE.md'), 'utf8');

  it('recomputes to the manifest’s digest, which its provenance names, of the set version it names', () => {
    const digest = digestOf(SET);
    expect(digest).toBe(manifest.digest);
    expect(provenance.match(/\b[0-9a-f]{64}\b/g)).toEqual([digest]);
    const row = /\|\s*(\d+)\s*\|\s*`[0-9a-f]{64}`\s*\|/.exec(provenance);
    expect(Number(row?.[1])).toBe(manifest.version);
  });
});

describe('the line, held to the schema’s text', () => {
  const schema = readJson('schema/act-line.schema.json') as Schema;

  it('reads the key, the session, the text and the door’s time by the schema’s own patterns and bounds', () => {
    expect(REPLY_PATTERNS.uuid.source).toBe(schema.$defs.uuid!.pattern);
    expect(REPLY_PATTERNS.time.source).toBe(schema.$defs.time!.pattern);
    expect(REPLY_PATTERNS.proof.source).toBe(schema.$defs.proof!.pattern);
    expect(REPLY_TEXT_MAX).toBe(schema.$defs.text!.maxLength);
  });
});

describe('a reply press (MS10)', () => {
  it('is a press of kind `message` whose one line is each example line less `press`', () => {
    const lines = readJson('examples/lines.json') as Array<Record<string, unknown>>;
    expect(lines.length).toBeGreaterThan(0);
    for (const example of lines) {
      const { press: _press, ...signed } = example;
      void _press;
      expect(replyPressError(press({}, [signed])), JSON.stringify(signed)).toBeNull();
      expect(replyLineOf(press({}, [signed]))).toEqual(signed);
    }
    expect(replyPressError(press({ record: `p1/mini/${SESSION}/4` }))).toBeNull(); // the message it was written under
  });

  it('is no reply press for any line of invalid.json that a signed line can be, as parsed', () => {
    const invalid = readJson('examples/invalid.json') as Array<{ line: string; why: string }>;
    for (const { line: text, why } of invalid) {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue; // `[]`: no line a press carries
      const { press: _press, ...signed } = parsed as Record<string, unknown>;
      void _press;
      // a line that differs only in `press` is the door's to refuse, and the machine writes `press` itself
      if (JSON.stringify(signed) === JSON.stringify(line())) continue;
      expect(replyPressError(press({}, [signed as { key: string }])), why).not.toBeNull();
    }
  });

  it('is none for a field beyond the five, a text of 20,001 characters or with a lone surrogate, a `v` of 2, another act, a bound, a file, two lines, another kind, or a record that is no store id', () => {
    const cases: Array<[string, Press]> = [
      ['a field beyond the five', press({}, [line({ thread: SESSION })])],
      ['a text of 20,001 characters', press({}, [line({ text: 'x'.repeat(20_001) })])],
      ['a text with a lone surrogate', press({}, [line({ text: 'go \ud800 on' })])],
      ['an empty text', press({}, [line({ text: '' })])],
      ['a `v` of 2', press({}, [line({ v: 2 })])],
      ['another act', press({}, [line({ act: 'say' })])],
      ['an upper-case key', press({}, [line({ key: KEY.toUpperCase() })])],
      ['a short session', press({}, [line({ session: '6a1f0c2e' })])],
      ['a bound', press({ bound: { shown: 1 } })],
      ['a file', press({ bytes: ['a'.repeat(64)] as Press['bytes'] })],
      ['two lines', press({}, [line(), line({ key: 'd0e50000-0000-4000-8000-000000000002' })])],
      ['another kind', press({ kind: 'task' })],
      ['a record that is no store id', press({ record: '../etc' })],
    ];
    for (const [why, p] of cases) expect(replyPressError(p), why).not.toBeNull();
    // a text's length is counted in characters, as the schema counts it
    expect(replyPressError(press({}, [line({ text: '😀'.repeat(20_000) })]))).toBeNull();
  });
});

describe('the proof (MS10)', () => {
  it('is the press in the protocol’s canonical form, UTF-8, base64url with no padding, and reads back to it', () => {
    const p = press({}, [line({ text: 'naïve — 😀' })]);
    const proof = proofOf(p);
    expect(proof).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(proof, 'base64url').toString('utf8')).toBe(canonicalize(p));
    expect(pressOfProof(proof)).toEqual(p);
    expect(proof).toMatch(REPLY_PATTERNS.proof);
  });

  it('reads back to nothing from what is no such encoding', () => {
    const p = press();
    const text = canonicalize(p);
    for (const [why, proof] of [
      ['not base64url', 'AAAA AAAA'],
      ['padding', `${Buffer.from(text).toString('base64url')}=`],
      ['standard base64', Buffer.from(`${text}>>>`).toString('base64')],
      ['not UTF-8', Buffer.from([0xff, 0xfe, 0x7b]).toString('base64url')],
      ['not JSON', Buffer.from('{press').toString('base64url')],
      ['JSON that is not canonical', Buffer.from(JSON.stringify(p, null, 1)).toString('base64url')],
      ['empty', ''],
    ] as const) {
      expect(pressOfProof(proof), why).toBeNull();
    }
  });
});

describe('the door’s verdict', () => {
  it('takes every example verdict, and not the `--set` line', () => {
    const all = readJson('examples/verdicts.json') as Array<Record<string, unknown>>;
    const verdicts = all.filter((v) => !('door' in v));
    expect(verdicts.length).toBeGreaterThanOrEqual(6);
    for (const v of verdicts) expect(isWordsVerdict(v), JSON.stringify(v)).toBe(true);
    for (const v of all.filter((v) => 'door' in v)) expect(isWordsVerdict(v)).toBe(false);
  });
});
