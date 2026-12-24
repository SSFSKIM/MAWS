import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { FIXTURE_DIR, framesOf, listJournals, loadJournal } from '../../../test/support/fixtures';
import { parseJournalRow } from './journal';
import {
  parseStdinFrame,
  parseStdoutFrame,
  STDOUT_FRAME_SCHEMAS,
  SYSTEM_SUBTYPE_SCHEMAS,
  UnknownFrameSchema,
  UnknownSystemFrameSchema,
} from './frames';

const PASS_DIRS = { pass1: FIXTURE_DIR, pass2: join(FIXTURE_DIR, 'pass2') };

function describeFailure(label: string, seq: number, error: unknown): string {
  const issues = error instanceof z.ZodError ? error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`) : [String(error)];
  return `${label} seq ${seq}: ${issues.join('; ')}`;
}

describe('wire frames round-trip every probe fixture', () => {
  for (const pass of ['pass1', 'pass2'] as const) {
    for (const name of listJournals(pass)) {
      it(`${pass}/${name}`, () => {
        const label = `${pass}/${name}`;
        const rawRows = readFileSync(join(PASS_DIRS[pass], `${name}.jsonl`), 'utf8')
          .split('\n')
          .filter((line) => line.length > 0)
          .map((line) => JSON.parse(line) as { seq: number });
        const failures: string[] = [];
        const check = (seq: number, parse: () => unknown, input: unknown) => {
          try {
            expect(parse()).toEqual(input);
          } catch (error) {
            failures.push(describeFailure(label, seq, error));
          }
        };
        for (const raw of rawRows) check(raw.seq, () => parseJournalRow(raw), raw);
        const rows = loadJournal(pass, name);
        for (const { seq, frame } of framesOf(rows, 'in')) check(seq, () => parseStdoutFrame(frame), frame);
        for (const { seq, frame } of framesOf(rows, 'out')) check(seq, () => parseStdinFrame(frame), frame);
        expect(rows.length).toBeGreaterThan(0);
        expect(failures).toEqual([]);
      });
    }
  }
});

describe('wire frames reject malformed input', () => {
  // Asserts the frame is rejected with a ZodError naming `path` among its issues.
  const rejects = (frame: unknown, path: string) => {
    let error: unknown = null;
    try {
      parseStdoutFrame(frame);
    } catch (thrown) {
      error = thrown;
    }
    expect(error, `${JSON.stringify(frame)} should be rejected`).toBeInstanceOf(z.ZodError);
    expect((error as z.ZodError).issues.map((i) => i.path.join('.'))).toContain(path);
  };

  it('tolerates an unknown frame type and retains it whole', () => {
    const frame = { type: 'wibble', x: 1 };
    expect(parseStdoutFrame(frame)).toEqual(frame);
    expect(UnknownFrameSchema.parse(frame)).toEqual(frame);
    expect('wibble' in STDOUT_FRAME_SCHEMAS).toBe(false);
  });

  it('rejects a control_request without request_id even though the loose schema would accept it', () => {
    const malformed = { type: 'control_request', request: { subtype: 'can_use_tool' } };
    expect(UnknownFrameSchema.safeParse(malformed).success).toBe(true);
    rejects(malformed, 'request_id');
    const wellFormed = { ...malformed, request_id: 'r' };
    expect(parseStdoutFrame(wellFormed)).toEqual(wellFormed);
  });

  it('rejects a known system subtype that fails its own schema, and keeps an unknown subtype', () => {
    rejects({ type: 'system', subtype: 'init', session_id: 's' }, 'cwd');
    expect(UnknownSystemFrameSchema.safeParse({ type: 'system', subtype: 'init', session_id: 's' }).success).toBe(true);
    expect('init' in SYSTEM_SUBTYPE_SCHEMAS).toBe(true);
    const unknown = { type: 'system', subtype: 'wibble' };
    expect(parseStdoutFrame(unknown)).toEqual(unknown);
    expect('wibble' in SYSTEM_SUBTYPE_SCHEMAS).toBe(false);
  });
});

// P5 E312 and E337 (findings-p5-e312-engine.txt, findings-p5-e337-engine.txt): typed from the engine's own schema registry,
// each set of words the engine may add to is left open.
describe('wire frames keep the engine’s open sets open', () => {
  const envelope = { type: 'system', uuid: 'u-1', session_id: 's-1' };

  it('a vcs kind, a forge and its action, a write error’s code and a kind of write the engine adds later still parse', () => {
    expect(() => parseStdoutFrame({ ...envelope, subtype: 'vcs_state_changed', kind: 'cherry_pick', cwd: '/repo' })).not.toThrow();
    expect(() => parseStdoutFrame({ ...envelope, subtype: 'code_change_published', provider: 'gerrit', url: 'https://review.example/7', repo: 'o/r', identifier: '7', action: 'started', branch: 'feat' })).not.toThrow();
    expect(() => parseStdoutFrame({ ...envelope, subtype: 'session_writes_lost', error_code: 'EIO', lost: ['settings'] })).not.toThrow();
  });
});
