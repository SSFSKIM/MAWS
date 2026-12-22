// One way to a door (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, acceptance 12): a kind's `door`,
// `stage` and `known` are called in one file under src/endpoint/, the press's road (store/road.ts), after the check.
// This test reads every .ts file under src/endpoint/ but the suites and fails on any other call of `.door(`, `.stage(`
// or `.known(` (with `!` or `?.` before the parenthesis, or none), whatever its receiver's type, but those the list below
// names, each a call of something that is not a kind. A call made through a bracket or a destructured method it cannot
// see, and the rule holds there all the same.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const ENDPOINT = join(ROOT, 'src/endpoint');
/** The one file that hands a press to a kind. */
const THE_ROAD = 'src/endpoint/store/road.ts';

const CALL = /\.(door|stage|known)\s*(?:!|\?\.)?\s*\(/g;

// A file whose calls of these names are not a kind's. Adding one is an edit here, with its count and its reason.
const NOT_A_KIND: Record<string, { count: number; why: string }> = {
  'src/endpoint/policy.ts': { count: 1, why: 'a checkout source’s `known(path)`' },
  'src/endpoint/projects.ts': { count: 1, why: 'the projects context’s `known()`, the candidates it holds' },
  'src/endpoint/question/press.ts': { count: 1, why: 'the `question` kind’s source’s `stage(storage, name, from)`, mawsd’s named upload, called from the kind’s own `stage`' },
  'src/endpoint/sources.ts': { count: 1, why: 'a checkout source’s `known(path)`, in the union of sources' },
};

/** The calls of `door`, `stage` or `known` in `text`. */
const calls = (text: string): number => text.match(CALL)?.length ?? 0;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [relative(ROOT, path).split('\\').join('/')] : [];
  });
}

describe('the recogniser', () => {
  it.each([
    'await kind.door(press, ctx);',
    'const answer = await kind.known!(press, pair);',
    'await kind.stage?.(press, files);',
    'const k = kinds[0];\nk.door (press, ctx);', // a type inferred, named nowhere
  ])('counts one call in %j', (text) => expect(calls(text)).toBe(1));

  it.each([
    'const door = kind.door;', // read, not called
    '// the door runs once',
    'const doorway = open(path);',
  ])('counts none in %j', (text) => expect(calls(text)).toBe(0));
});

describe('one way to a door', () => {
  it('calls a kind’s door, stage and lookup in the road alone; every other such call is one the list names', () => {
    const found = Object.fromEntries(
      sources(ENDPOINT)
        .filter((path) => path !== THE_ROAD)
        .map((path) => [path, calls(readFileSync(join(ROOT, path), 'utf8'))] as const)
        .filter(([, n]) => n > 0),
    );
    expect(found).toEqual(Object.fromEntries(Object.entries(NOT_A_KIND).map(([path, { count }]) => [path, count])));
    expect(calls(readFileSync(join(ROOT, THE_ROAD), 'utf8'))).toBeGreaterThan(0);
  });
});
