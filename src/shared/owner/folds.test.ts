// The to-human mod's file of fold summaries as MAWS reads it (the UX wave, U2b: Interfaces §M, "The file: a contract,
// and its reader"): shape 2 alone, every entry three strings; and the one path a session's file can have. Every file
// here is invented.
import { describe, expect, it } from 'vitest';
import { foldsFileOf, storedRunsOf } from './folds';

const file = (runs: unknown, shape: unknown = 2) => JSON.stringify({ shape, runs });
const UUID = '0b7e2a5c-3f41-4d8e-9a60-1c2d3e4f5a6b';

describe('storedRunsOf: the reader’s table', () => {
  it.each([
    ['shape 1, which every release before the mod’s pull request writes', file([['a', 'b', 'Ran it']], 1)],
    ['runs not an array', file({ 0: ['a', 'b', 'Ran it'] })],
    ['JSON null', 'null'],
    ['a text that does not parse', '{"shape":2,"runs":[["a","b","Ran'],
  ])('reads none of %s', (_, text) => {
    expect(storedRunsOf(text)).toBeNull();
  });

  it('skips an entry that is not three strings', () => {
    const runs = [['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'b', 3], [null, 'b', 'c'], 'a,b,c', { first: 'a', last: 'b', summary: 'c' }, ['k1', 'k2', 'Kept']];
    expect(storedRunsOf(file(runs))).toEqual([{ first: 'k1', last: 'k2', summary: 'Kept' }]);
  });
});

describe('foldsFileOf: the one path a session’s file can have', () => {
  const HOME = '/home/someone/.claude';
  const DIR = `${HOME}/to-human/folds`;
  it('is <config home>/to-human/folds/<engine session id>.json', () => {
    expect(foldsFileOf(HOME, UUID)).toBe(`${DIR}/${UUID}.json`);
    expect(foldsFileOf(`${HOME}/`, UUID)).toBe(`${DIR}/${UUID}.json`);
    expect(foldsFileOf(HOME, 'a_B-9')).toBe(`${DIR}/a_B-9.json`);
    expect(foldsFileOf(HOME, 'i'.repeat(128))).toBe(`${DIR}/${'i'.repeat(128)}.json`);
  });
  it.each([
    ['empty', ''],
    ['a parent and a name', '../settings'],
    ['a subfolder', 'a/b'],
    ['an absolute path', '/etc/passwd'],
    ['a NUL', 'a\u0000b'],
    ['an encoded escape', '%2e%2e%2fsettings'],
  ])('answers null for an id that is no plain file name: %s', (_, id) => {
    expect(foldsFileOf(HOME, id)).toBeNull();
  });
});
