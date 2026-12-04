// test/support/load-failure.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; DL-12): a failed
// reading said in the uploaded samples by a fixed operation name and a controlled code, never the error's own text.
import { describe, expect, test } from 'vitest';
import { failureOf } from './load-failure';

describe('failureOf', () => {
  test('a system error keeps its code; anything else is `failed`; the message never leaves', () => {
    const enoent = Object.assign(new Error("ENOENT: no such file or directory, open '/Users/someone/secret/path'"), { code: 'ENOENT' });
    expect(failureOf('process-table', enoent)).toEqual({ operation: 'process-table', code: 'ENOENT' });
    expect(failureOf('footprints', new Error('python3 said /Users/someone/x'))).toEqual({ operation: 'footprints', code: 'failed' });
    expect(failureOf('app-metrics', Object.assign(new Error('x'), { code: 'a code with /a/path in it' }))).toEqual({ operation: 'app-metrics', code: 'failed' });
    expect(failureOf('write', 'a thrown string')).toEqual({ operation: 'write', code: 'failed' });
    expect(JSON.stringify(failureOf('process-table', enoent))).not.toContain('/Users');
  });
});
