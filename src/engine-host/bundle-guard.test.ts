// E10 (§Design 6): the app's binary may be replaced under a running supervisor; the running process keeps its loaded
// modules, so the engine-host chunk must load everything at start: no dynamic `import()` of a file, and nothing required
// but Node's builtins. zod and the pinned MCP SDK (P3-HD) were required from node_modules at the chunk's top level until
// acceptance 14's margin fix (2026-12-06) bundled them, with everything they import, into the chunk itself; the SDK's
// PKCE helper keeps its unreachable `import("node:crypto")` for Node before 18, a builtin, which the E10 ruling admits.
// Reads the built chunk under `out/main` when a build is present and is skipped otherwise; the E10 gates run it after
// `pnpm build`, which makes it mandatory there.
//
// P5 O2 M5 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, "The build"): `mawsd` runs under the same rule, outliving
// the binary that started it, and runs as plain Node where no Electron is installed: `out/main/mawsd.js` and every chunk
// it requires require only Node's builtins; the pty host's chunk, which `mawsd` spawns, adds `node-pty`.
//
// P5 O10 M10 (the architect's ruling on acceptance 14): each is a guarded entry (test/support/guarded-entry.ts, the rule
// O3's hosts reuse). `mawsd` loads its endpoint (the module, `ws`, org-protocol) only when it is needed, a deferred load
// of a chunk the same build emits beside it; the hosts admit none.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire, isBuiltin } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { runInThisContext } from 'node:vm';
import { parseAst } from 'vite';
import { guardedEntryProblems, loadsOf, runPathOf } from '../../test/support/guarded-entry';
import { describe, expect, it } from 'vitest';

const OUT = resolve(__dirname, '../../out/main');
const MARKER = 'the engine host needs MAWS_USER_DATA'; // index.ts's own refusal, unique to the engine-host chunk

const ENGINE = hostFile(MARKER);
// The loads a built file makes, read as tokens (a comment's or a string's text is no load; test/support/guarded-entry.ts)
const loads = (file: string, text: string) => loadsOf(file, text).loads;

// The checkpoint's build identity (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-6a) is `buildIdOf` of the
// engine host's entry, a hash of that one file: it covers the checkpoint's code because the entry is the engine host's
// whole program, which "the built hosts as guarded entries" below holds it to.

// P5 O2 M5 start
const MAWSD = join(OUT, 'mawsd.js');
const PTY_MARKER = 'the pty host runs as a utility process (process.parentPort) or detached'; // its index.ts's own refusal

// An entry and every chunk it requires, deferred or not, transitively, by path
function graphOf(entry: string): Map<string, string> | null {
  if (!existsSync(entry)) return null;
  const graph = new Map<string, string>();
  const visit = (file: string) => {
    if (graph.has(file)) return;
    const text = readFileSync(file, 'utf8');
    graph.set(file, text);
    for (const load of loads(file, text)) if (load.specifier.startsWith('.')) visit(resolve(dirname(file), load.specifier));
  };
  visit(entry);
  return graph;
}

// The built file whose text holds `marker`, by path
function hostFile(marker: string): string | null {
  if (!existsSync(OUT)) return null;
  for (const name of readdirSync(OUT).filter((file) => file.endsWith('.js'))) if (readFileSync(join(OUT, name), 'utf8').includes(marker)) return join(OUT, name);
  return null;
}

const graph = graphOf(MAWSD);
const PTY = hostFile(PTY_MARKER);

describe.skipIf(graph === null)('the built mawsd’s run path', () => {
  // The architect's lever (a): an unenrolled mawsd doesn't pay for the endpoint, `ws` or org-protocol; each is in a
  // chunk its run path never names, loaded at start only when an enrollment is on disk (endpoint-seam.ts).
  it('keep the endpoint, ws and org-protocol off the run path, in chunks loaded when needed', () => {
    const markers = { endpoint: 'endpoint: refusing its state', ws: 'Sec-WebSocket-Key', 'org-protocol': 'smns-rl2-v1' };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => text.includes(marker)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => text.includes(marker)), `${what} beside it`).toBe(true);
    }
  });

  // P5 O3-D M2 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, M2's Proves): the spine is composed from the
  // services chunk, loaded at its first trigger (spine-seam.ts). The markers are definitions: the seam itself names
  // `startSpine` as the entry's member. P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, acceptance 9): the checkouts compose inside the
  // spine's root, so git, scm and files load with the spine, never at mawsd's start. P5 O4 M2
  // (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, acceptance 9): the connectors and delivery likewise, and at M3
  // the library's reads and the catalog's machine half.
  it('keep the services library off the run path, in the chunk the spine seam loads', () => {
    const markers = {
      startSpine: /\bfunction startSpine\(/, IndexSessionSource: /\bclass IndexSessionSource\b/,
      GitService: /\bclass GitService\b/, createFilesService: /\bfunction createFilesService\(/, ScmService: /\bclass ScmService\b/, FileLister: /\bclass FileLister\b/,
      ConnectorBroker: /\bclass ConnectorBroker\b/, createConnectorOAuthProvider: /\bfunction createConnectorOAuthProvider\(/, startDelivery: /\bfunction startDelivery\(/,
      EngineReads: /\bclass EngineReads\b/, // M3: the catalog's machine half
    };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
  });
});

// P5 O5 M3 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, M3; Interfaces §E): main's entry loads one of two roots,
// the render host's (a chunk) on `--render-host` or the app's, out/main/app.js, beside the entry because its modules join
// `__dirname` to the preloads, the renderer's page and mawsd.js. A module of the app's that a chunk shared with the render
// host took would read chunks/ for out/main/, so every chunk's `__dirname` join names only a host bundle beside the entry
// (`?modulePath`'s, which the bundler rewrites for chunks/).
const ENTRY = join(OUT, 'index.js');
const APP = join(OUT, 'app.js');
describe.skipIf(!existsSync(ENTRY) || !existsSync(APP))('main’s entry and its two roots (P5 O5 M3)', () => {
  it('keeps every hand-written __dirname join in out/main/app.js: a chunk joins it only to a host bundle beside the entry', () => {
    const chunks = readdirSync(join(OUT, 'chunks')).filter((name) => name.endsWith('.js'));
    const joins = chunks.flatMap((name) => [...readFileSync(join(OUT, 'chunks', name), 'utf8').matchAll(/\bjoin\(__dirname,\s*"([^"]+)"\)/g)].map((match) => `${name}: ${match[1]}`));
    expect(joins.filter((found) => !/: \.\.\/index-[A-Za-z0-9_-]+\.js$/.test(found))).toEqual([]);
    expect(readFileSync(APP, 'utf8')).toMatch(/\bjoin\(__dirname,\s*"\.\.\/preload\/index\.js"\)/);
  });
});

describe.skipIf(graph === null)('the built mawsd and its chunks', () => {
  it('are a guarded entry: Node builtins at start, never electron, and deferred only chunks beside it', () => {
    expect(guardedEntryProblems({ entry: MAWSD, root: resolve(OUT, '..'), deferred: true })).toEqual([]);
  });

  // P5 O10 M10: the bundler stands an empty object in for an optional dependency that is not installed (`ws`'s
  // `bufferutil` and `utf-8-validate`), which a `try { require(...) }` takes as present: `ws` then masks its first frame
  // of 48 bytes or more with a `mask` that isn't there. electron.vite.config.ts's defines keep `ws` off both, in mawsd's
  // graph and in main's (its remote links bundle `ws` too).
  it('carry no stand-in for an optional dependency, nor does main', () => {
    for (const [file, text] of [...graph!, ...graphOf(join(OUT, 'index.js'))!]) expect(text.includes('__viteOptionalPeerDep_'), file).toBe(false);
  });

  it('name the host bundles main names (one build, one build id)', () => {
    // `?modulePath` emits `path.join(__dirname, "<relative>/index-<hash>.js")`
    const hostFiles = (of: Map<string, string>) =>
      [...new Set([...of].flatMap(([file, text]) => [...text.matchAll(/["']((?:\.\.?\/)*index-[A-Za-z0-9_-]+\.js)["']/g)].map((match) => resolve(dirname(file), match[1]))))].sort();
    const mawsd = hostFiles(graph!);
    expect(mawsd).toHaveLength(2); // the engine host's and the pty host's
    for (const file of mawsd) expect(existsSync(file), file).toBe(true);
    expect(hostFiles(graphOf(join(OUT, 'index.js'))!)).toEqual(mawsd);
  });
});

// P5 O3-C start (docs/doperpowers/plans/2026-10-28-p5-o3-c-spine-library.md, Interfaces §E; D13, D26): the services
// entry (`out/main/services.js`, main's third input) is what O3-D's `mawsd` will compose the spine from, so it is held to
// mawsd's rule: a guarded entry (P5 Decision Log 114: a deferred load only of a chunk the same build emits beside it, by
// a relative literal path), requiring only Node's builtins, never electron (zod and the MCP SDK are bundled).
const SERVICES = join(OUT, 'services.js');
const services = graphOf(SERVICES);

describe.skipIf(services === null)('the built services entry and its chunks', () => {
  it('are a guarded entry: Node builtins at start, never electron, and deferred only chunks beside it', () => {
    expect(guardedEntryProblems({ entry: SERVICES, root: resolve(OUT, '..'), deferred: true })).toEqual([]);
  });
});
// P5 O3-C end

// P5 O15 M2 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, M2 "The absence checks", acceptance 1): the app
// composes none of the machine's services. Main's entry and its root, with every chunk they require, hold none of the
// services' composition (spine-root, the services entry, checkouts-root): neither the entry's file nor a definition of
// the three roots' functions, which a re-export would carry with it. The markers are definitions, and the services
// entry's own graph holds each, so a renamed function fails here rather than passing vacuously.
describe.skipIf(services === null || !existsSync(join(OUT, 'app.js')))('main’s graph and the services’ composition (P5 O15 M2)', () => {
  const COMPOSITION = { startSpine: /\bfunction startSpine\(/, openSpineData: /\bfunction openSpineData\(/, startCheckouts: /\bfunction startCheckouts\(/ };

  it('holds none of it: not the services entry, nor spine-root’s or checkouts-root’s roots', () => {
    const app = new Map([...graphOf(join(OUT, 'index.js'))!, ...graphOf(join(OUT, 'app.js'))!]);
    expect([...app.keys()]).not.toContain(SERVICES);
    for (const [what, marker] of Object.entries(COMPOSITION)) {
      expect([...app].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...services!].some(([, text]) => marker.test(text)), `${what} in the services entry’s graph`).toBe(true);
    }
  });
});

describe.skipIf(ENGINE === null || PTY === null)('the built hosts as guarded entries', () => {
  it('load no chunk deferred, the engine host only builtins, the pty host node-pty besides', () => {
    expect(guardedEntryProblems({ entry: ENGINE!, root: resolve(OUT, '..'), deferred: false })).toEqual([]);
    expect(guardedEntryProblems({ entry: PTY!, root: resolve(OUT, '..'), externals: (name) => name === 'node-pty', deferred: false })).toEqual([]);
  });
});
// P5 O2 M5 end

type Ast = { type: string; start: number; end: number; [key: string]: unknown };

// The names a node reads: every identifier but a non-computed member, key or label. Rollup deconflicts every local
// that a top-level name would shadow, so a name read here that a top-level statement declares is that declaration.
function namesRead(root: Ast): Set<string> {
  const names = new Set<string>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (typeof node !== 'object' || node === null || typeof (node as Ast).type !== 'string') continue;
    const ast = node as Ast;
    if (ast.type === 'Identifier') names.add(ast.name as string);
    if (ast.type === 'MetaProperty') continue;
    for (const [key, child] of Object.entries(ast)) {
      if (key === 'property' && ast.type === 'MemberExpression' && !ast.computed) continue;
      if (key === 'key' && /^(Property|MethodDefinition|PropertyDefinition)$/.test(ast.type) && !ast.computed) continue;
      if (key === 'label') continue;
      stack.push(child);
    }
  }
  return names;
}

// Board ticket 715: the search text's worker (fs/search-text.ts) is built from functions' own sources, interpolated into
// its text (the envelope's reader, the backfill's `parseBash` among them), so one that reached outside its arguments
// would fail only inside the worker, at call time. The built `SearchTextReader`, taken from the engine-host chunk with
// the top-level statements it reads, reads an invented transcript through its own worker
// and gives the text the module's reader gives.
type Reader = { read(path: string, cursor?: string): Promise<{ text: string; cursor: string | null }>; stop(): void };
// The value a built file's top-level declaration binds, evaluated with the top-level statements it reads: the one
// declaration `declares` picks (its name the one bound), `what` naming it in the failure
function builtBinding(file: string, what: string, declares: (statement: Ast, text: string) => boolean): unknown {
  const text = readFileSync(file, 'utf8');
  const body = (parseAst(text) as unknown as { body: Ast[] }).body;
  const declaring = new Map<string, number>();
  body.forEach((statement, index) => {
    if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') declaring.set((statement.id as Ast).name as string, index);
    if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Ast[]) for (const name of namesRead(declarator.id as Ast)) declaring.set(name, index);
  });
  const picked = body.filter((statement) => declares(statement, text));
  expect(picked, `${file} declares ${what} once`).toHaveLength(1);
  const declared = picked[0]!;
  const name = ((declared.type === 'VariableDeclaration' ? (declared.declarations as Ast[])[0]!.id : declared.id) as Ast).name as string;
  const taken = new Set<number>();
  const pending = [name];
  while (pending.length > 0) {
    const index = declaring.get(pending.pop()!);
    if (index === undefined || taken.has(index)) continue;
    taken.add(index);
    pending.push(...namesRead(body[index]));
  }
  let source = '';
  let at = 0;
  for (const index of [...taken].sort((a, b) => a - b)) {
    source += text.slice(at, body[index].start).replace(/[^\n]+/g, '') + text.slice(body[index].start, body[index].end);
    at = body[index].end;
  }
  const run = runInThisContext(`(function (require, __dirname, __filename) {"use strict";${source}\nreturn ${name};\n})`, { filename: file });
  return (run as (...args: unknown[]) => unknown)(createRequire(file), dirname(file), file);
}

const builtSearchReader = (file: string) =>
  builtBinding(file, "the search text's reader", (statement, text) => statement.type === 'ClassDeclaration' && text.slice(statement.start, statement.end).includes('Conversation reader stopped')) as new () => Reader;

const searchHost = hostFile(MARKER);
describe.skipIf(searchHost === null)('the built search text worker (board ticket 715)', () => {
  // E10 reaches the worker too: it runs from text the bundle assembles (`new Worker(WORKER, { eval: true, workerData })`, its
  // functions' own sources interpolated), at a first search that may come after the app was replaced, so what it loads
  // is read in the text as assembled, never left to the bundle's tokens, which pass over a template's text
  it('loads only Node builtins, each by a literal name, from the text it runs', () => {
    const worker = builtBinding(searchHost!, "the search text's worker", (statement, text) => statement.type === 'VariableDeclaration' && /^const \w+\s*=\s*String\.raw`\s*const \{ parentPort, workerData \} = require\('node:worker_threads'\)/.test(text.slice(statement.start, statement.end)));
    expect(typeof worker).toBe('string');
    const { loads, computed } = loadsOf('<the search worker>', worker as string);
    expect(loads.map((load) => load.specifier)).toContain('node:worker_threads');
    expect(loads.filter((load) => load.deferred || !isBuiltin(load.specifier))).toEqual([]);
    expect(computed).toBe(0);
  });

  it('reads an invented transcript through its worker as the module’s reader does: the person’s words without the envelope, the reply, a shell row whole', async () => {
    const { SearchTextReader } = await import('./fs/search-text');
    const { askSteerText } = await import('@shared/maws/ask');
    const layout = { id: 'q1', question: 'Which layout should the page use?', header: 'Layout', modality: 'choice' as const, options: [{ label: 'Grid' }, { label: 'List' }] };
    const envelope = askSteerText('toolu_715', [layout], [{ id: 'q1', question: layout.question, status: 'answered', value: ['Grid'] }]);
    const rows = [
      { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: `Fix the footer.\n${envelope}` } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Done: the footer is fixed.' }] } },
      { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: '<bash-input>ls</bash-input>' } },
    ];
    const dir = mkdtempSync(join(tmpdir(), 'maws-built-search-'));
    const path = join(dir, 'session.jsonl');
    writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    const whole = async (reader: Reader) => {
      try {
        let page = await reader.read(path);
        let all = page.text;
        while (page.cursor) {
          page = await reader.read(path, page.cursor);
          all += page.text;
        }
        return all;
      } finally {
        reader.stop();
      }
    };
    try {
      const Built = builtSearchReader(searchHost!);
      const read = await whole(new Built());
      expect(read).toBe(await whole(new SearchTextReader()));
      expect(read).toBe('Fix the footer.\nDone: the footer is fixed.\n<bash-input>ls</bash-input>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
