// One way to a door (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, acceptance 12): a kind's `door`,
// `stage` and `known` are called in one file under src/endpoint/, the press's road (store/road.ts), after the check.
// This test reads every .ts file under src/endpoint/ but the suites and fails on a second file that calls one of them.
//
// What it counts: a call of `.door(`, `.stage(` or `.known(` (with `!` or `?.` before the parenthesis, or none) in a
// file that names a kind (`StoreKind`, or an import of the store's kind module). A call made through other names, a
// bracket or a destructured method it cannot see, and the rule holds there all the same.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const ENDPOINT = join(ROOT, 'src/endpoint');
/** The one file that hands a press to a kind. */
const THE_ROAD = 'src/endpoint/store/road.ts';

const CALL = /\.(door|stage|known)\s*(?:!|\?\.)?\s*\(/g;
const NAMES_A_KIND = /\bStoreKind\b|from\s*['"][./]*(?:store\/)?kind['"]/;

/** The calls of a kind's door, stage or lookup in `text`, where it names a kind. */
function kindCalls(text: string): number {
  return NAMES_A_KIND.test(text) ? (text.match(CALL)?.length ?? 0) : 0;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [relative(ROOT, path).split('\\').join('/')] : [];
  });
}

describe('the recogniser', () => {
  it.each([
    "import type { StoreKind } from './store/kind';\nawait kind.door(press, ctx);",
    "import type { StoreKind } from '../store/kind';\nconst answer = await kind.known!(press, pair);",
    "import { type StoreKind } from './kind';\nawait kind.stage?.(press, files);",
    "const k: StoreKind = kinds[0];\nk.door (press, ctx);",
  ])('counts one call in %j', (text) => expect(kindCalls(text)).toBe(1));

  it.each([
    'checkouts.known(path)', // another thing with the name, in a file that names no kind
    "import type { StoreKind } from './store/kind';\nconst door = kind.door;", // read, not called
    "import type { StoreKind } from './store/kind';\n// the door() runs once",
  ])('counts none in %j', (text) => expect(kindCalls(text)).toBe(0));
});

describe('one way to a door', () => {
  it('calls a kind’s door, stage and lookup in the road alone', () => {
    const calling = sources(ENDPOINT).filter((path) => kindCalls(readFileSync(join(ROOT, path), 'utf8')) > 0);
    expect(calling).toEqual([THE_ROAD]);
  });
});
