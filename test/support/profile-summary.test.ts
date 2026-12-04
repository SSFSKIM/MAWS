// test/support/profile-summary.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; DL-12): a CPU
// profile reduced to self time by function name, with no path, URL or string from the profiled program in it.
import { describe, expect, test } from 'vitest';
import { profileSummary } from './profile-summary';

const node = (id: number, functionName: string, url: string, children: number[] = []) => ({ id, callFrame: { functionName, url, scriptId: '1', lineNumber: 1, columnNumber: 1 }, hitCount: 0, children });

describe('profileSummary', () => {
  const profile = {
    nodes: [node(1, '(root)', '', [2, 3, 4, 5]), node(2, 'renderRows', 'file:///Users/somebody/secret/app.js', [6]), node(3, '(garbage collector)', ''), node(4, '', 'file:///Users/somebody/secret/app.js'), node(5, 'get Acme login bug', 'https://example.test/x.js'), node(6, 'tokenize', 'file:///Users/somebody/secret/app.js')],
    startTime: 0,
    endTime: 900_000,
    samples: [2, 2, 6, 6, 6, 3, 4, 5, 1],
    timeDeltas: [0, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000],
  };
  test('self milliseconds by function, highest first; anonymous and unvetted names folded; nothing of a path or URL kept', () => {
    const summary = profileSummary(profile);
    expect(summary.ms).toBe(900);
    expect(summary.functions).toEqual([
      { name: 'tokenize', selfMs: 300 },
      { name: '(anonymous)', selfMs: 200 }, // the empty name and the one that is not a code word
      { name: 'renderRows', selfMs: 200 },
      { name: '(garbage collector)', selfMs: 100 },
      { name: '(root)', selfMs: 100 }, // the last sample runs to the profile's end
    ]);
    expect(JSON.stringify(summary)).not.toMatch(/somebody|secret|example|Acme|app\.js/);
  });
  test('top limits the list', () => {
    expect(profileSummary(profile, 2).functions.map((f) => f.name)).toEqual(['tokenize', '(anonymous)']);
  });
});
