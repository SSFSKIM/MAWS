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
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'acorn';
import { guardedEntryProblems, loadsOf, runPathOf } from '../../test/support/guarded-entry';
import { mapStack } from '../../scripts/map-stack.mjs';
import { buildIdOf } from './supervisor-files';
import { describe, expect, it } from 'vitest';
// P5 O10 start
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { runInThisContext } from 'node:vm';
import { parseAst } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
// P5 O10 end

const OUT = resolve(__dirname, '../../out/main');
const MARKER = 'the engine host needs MAWS_USER_DATA'; // index.ts's own refusal, unique to the engine-host chunk

const ENGINE = hostFile(MARKER);
const chunk = ENGINE === null ? null : readFileSync(ENGINE, 'utf8');

// The loads a built file makes, read as tokens (a comment's or a string's text is no load; test/support/guarded-entry.ts)
const loads = (file: string, text: string) => loadsOf(file, text).loads;
// P3-D: a builtin's bare name too (electron-vite's `?asset` imports emit `require("path")`)
const allowed = (name: string, extra: readonly string[] = []) => isBuiltin(name) || extra.includes(name);

describe.skipIf(chunk === null)('the built engine-host chunk', () => {
  it('has no dynamic import() but of a Node builtin', () => {
    expect(loads(ENGINE!, chunk!).filter((load) => load.deferred && !isBuiltin(load.specifier))).toEqual([]);
  });

  it('requires only Node builtins', () => {
    const required = [...new Set(loads(ENGINE!, chunk!).map((load) => load.specifier))];
    expect(required.length).toBeGreaterThan(0);
    expect(required.filter((name) => !allowed(name))).toEqual([]);
  });
});

// Stored index start (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-6a): a checkpoint loads only under
// the build identity that wrote it, `buildIdOf` of the engine host's entry, a hash of that one file. That covers the
// checkpoint's code (its producers, readers, codecs, the mapping, the service logic, the defines) because the entry is
// the engine host's whole program: the suite above holds it to loading nothing but Node's builtins, at start or deferred,
// and its one worker runs text the entry assembles (the search worker's suite below). Here, that the identity is the hash
// of exactly that file, and that the file's source map lists every module of the fold's trees the engine host's graph
// reaches. The graph is the source's own (esbuild's, from the engine host's index.ts, counting only the modules it keeps
// code from), so a module the store or the checkpoint adds is held here as soon as something wires it, unchanged.
const ROOT = resolve(__dirname, '../..');
const FOLD_TREES = /^src\/engine-host\/(fs\/[^/]+|store\/index-store)\.ts$/;
const FOLD_CORE = [
  ...['service', 'follow', 'chain-follower', 'backfill', 'transcript-index', 'index-form', 'row-columns', 'history-lookups',
    'fold-checkpoint', 'prefix-digest', 'checkpoint-bytes', 'stored-index'].map((name) => `src/engine-host/fs/${name}.ts`),
  'src/engine-host/store/index-store.ts',
];

async function foldModules(): Promise<string[]> {
  const { build } = await import('esbuild');
  const built = await build({
    absWorkingDir: ROOT,
    entryPoints: ['src/engine-host/index.ts'],
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'cjs',
    outfile: join(tmpdir(), 'maws-fold-graph.js'),
    logLevel: 'silent',
    packages: 'external',
    alias: { '@shared': resolve(ROOT, 'src/shared'), '@artifacts': resolve(ROOT, 'src/artifacts') },
    define: { __MAWS_HARNESS_BUILD__: 'false' },
    // a Vite import query (`?asset`, `?modulePath`) is a file the build emits, never part of this graph
    plugins: [{ name: 'vite-queries', setup: (on) => on.onResolve({ filter: /\?/ }, (args) => ({ path: args.path, external: true })) }],
  });
  const [output] = Object.values(built.metafile.outputs);
  return Object.entries(output!.inputs).flatMap(([file, { bytesInOutput }]) => (bytesInOutput > 0 && FOLD_TREES.test(file) ? [file] : []));
}

describe.skipIf(chunk === null || !existsSync(`${ENGINE}.map`))('the stored index’s build identity (SB-6a)', () => {
  it('is the hash of the built engine-host entry alone', () => {
    expect(buildIdOf(ENGINE!)).toBe(createHash('sha1').update(readFileSync(ENGINE!)).digest('hex').slice(0, 16));
  });

  it('hashes a file that holds every module of the fold the engine host reaches', async () => {
    const map = JSON.parse(readFileSync(`${ENGINE}.map`, 'utf8')) as { sources: string[] };
    const bundled = new Set(map.sources.map((source) => relative(ROOT, resolve(dirname(ENGINE!), source))));
    expect(bundled).toContain('src/engine-host/index.ts');
    const fold = await foldModules();
    expect(fold).toEqual(expect.arrayContaining(FOLD_CORE));
    expect(fold.filter((file) => !bundled.has(file))).toEqual([]);
  });
});
// Stored index end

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

const externals = (file: string, text: string) => [...new Set(loads(file, text).map((load) => load.specifier))].filter((name) => !name.startsWith('.'));

const graph = graphOf(MAWSD);
const PTY = hostFile(PTY_MARKER);
const pty = PTY === null ? null : readFileSync(PTY, 'utf8');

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
  // services chunk, loaded at its first trigger (spine-seam.ts), so the library's code is on no file the run path holds
  // and is in the deferred graph. The markers are definitions: the seam itself names `startSpine` as the entry's member.
  // P5 O3-D M6 (fix round 1): a running daemon never reads its command line, so the CLI (cli.ts, and the installer,
  // the release step and the bare machine.sock client it alone reaches) is a chunk loaded at the first command
  it('keep the command line off the run path, in the chunk a command loads', () => {
    const markers = { runCli: /\basync function runCli\(/, reachMachine: /\bfunction reachMachine\(/ };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, acceptance 9): the checkouts compose inside the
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

describe.skipIf(graph === null)('the built mawsd’s run path (P5 O5)', () => {
  // P5 O5 M2 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, acceptance 8): the artifact endpoint's handler (the
  // scheme library, its HTTP server, the bridge script) is a chunk the endpoint loads at its first use, never at start;
  // the listener on artifacts.sock, which is, costs one bound socket. The markers are definitions.
  it('keep the artifact endpoint’s handler off the run path, in the chunk the endpoint loads at its first use', () => {
    const markers = { createSchemeHandler: /\bfunction createSchemeHandler\(/, serveOverHttp: /\bfunction serveOverHttp\(/, endpointLibrary: /\bfunction endpointLibrary\(/ };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
    expect([...run].some(([, text]) => /\bfunction createArtifactsEndpoint\(/.test(text)), 'the listener is on the run path').toBe(true);
  });

  // P5 O5 M4 (acceptance 8): the render seam (its table, the render host's command line and spawn, the authors' read) is
  // a chunk the handle loads at the first render request, never at start; the handle, which is, holds none of it. P5 O17
  // M5: the headless browser's sessions (createRenderBrowser) are the seam's too
  it('keep the render seam off the run path, in the chunk its handle loads at the first request', () => {
    const markers = { createRenderSeam: /\bfunction createRenderSeam\(/, spawnRenderHost: /\bfunction spawnRenderHost\(/, renderAuthors: /\bfunction renderAuthors\(/, createRenderBrowser: /\bfunction createRenderBrowser\(/ };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
    expect([...run].some(([, text]) => /\bfunction createRenderHandle\(/.test(text)), 'the handle is on the run path').toBe(true);
  });

  // P5 O17 M1 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §C; acceptance 1 and 14): the cold broker
  // is a chunk the cua sockets load at the first peer they admit on a cold route, never at start; the sockets, which
  // are, hold none of it
  it('keep the cold broker off the run path, in the chunk the cua sockets load at the first admitted cold peer', () => {
    const markers = { createCuaBroker: /\bfunction createCuaBroker\(/ };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
    expect([...run].some(([, text]) => /\bfunction createCuaSockets\(/.test(text)), 'the sockets are on the run path').toBe(true);
  });

  // P5 O17 M6 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M6, Interfaces §G; acceptance 1 and 14): the viewers'
  // feed is a chunk the daemon loads at the first open of DaemonServices.browser, never at start, at a capability or
  // inventory read, or at an app's attachment; the route, which answers the inventory and its watchers, is eager
  it('keep the viewers’ feed off the run path, in the chunk the first open loads', () => {
    const markers = { createBrowserFeed: /\bfunction createBrowserFeed\(/ };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
    expect([...run].some(([, text]) => /\bfunction createBrowserRoute\(/.test(text)), 'the route is on the run path').toBe(true);
  });

  // The question sheet's C4 M1 (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §J; T1, T26): what
  // answers the page's requests (the routes, the three checks, the pairing, the bundle's table, and with them `ws`) is
  // a chunk the page server loads at the first request or pairing command, never at start; the page server, which is
  // on the run path, holds none of it
  it('keep the sheet page’s handler off the run path, in the chunk the page server loads at its first use', () => {
    const markers = { createSheetPageHandler: /\bfunction createSheetPageHandler\(/, admit: /\bfunction admit\(/, createPairing: /\bfunction createPairing\(/, readBundle: /\bfunction readBundle\(/, createSheetRoutes: /\bfunction createSheetRoutes\(/ /* M3: the sheet's routes */ };
    const run = runPathOf(MAWSD);
    for (const [what, marker] of Object.entries(markers)) {
      expect([...run].filter(([, text]) => marker.test(text)).map(([file]) => file), what).toEqual([]);
      expect([...graph!].some(([, text]) => marker.test(text)), `${what} beside it`).toBe(true);
    }
    expect([...run].some(([, text]) => /\bfunction createSheetPage\(/.test(text)), 'the page server is on the run path').toBe(true);
    // M3 (T18): the registration's heartbeat needs nothing loaded
    expect([...run].some(([, text]) => /\bfunction writeRegistration\(/.test(text)), 'the registration is on the run path').toBe(true);
  });

  // The hosted store's H5 M3 (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, "The bundle first"): the
  // Markdown reader a message's notice is read with (`mdast-util-from-markdown`, ESM-only, a development dependency the
  // bundler takes in) is in the endpoint's deferred graph, never on the run path, and required from nowhere (the case
  // below holds every external). The marker is one of the reader's own errors.
  it('take the message notice’s Markdown reader into the endpoint’s chunks, off the run path', () => {
    const marker = /Cannot close document, a token/;
    expect([...runPathOf(MAWSD)].filter(([, text]) => marker.test(text)).map(([file]) => file)).toEqual([]);
    expect([...graph!].some(([, text]) => marker.test(text)), 'the reader beside it').toBe(true);
  });
});

// P5 O5 M3 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, M3; Interfaces §E): main's entry loads one of two roots.
// The render host's root is a chunk the entry requires only on `--render-host`, deferred, which nothing of the app's
// requires and which is never an `index-<hash>.js` (the host bundles' name, counted above); the app's root is out/main/
// app.js, beside the entry, because its modules join `__dirname` to the preloads, the renderer's page and mawsd.js. A
// module of the app's that a chunk shared with the render host took would read chunks/ for out/main/, so every chunk's
// `__dirname` join names only a host bundle beside the entry (`?modulePath`'s, which the bundler rewrites for chunks/).
const ENTRY = join(OUT, 'index.js');
const APP = join(OUT, 'app.js');
describe.skipIf(!existsSync(ENTRY) || !existsSync(APP))('main’s entry and its two roots (P5 O5 M3)', () => {
  const entry = existsSync(ENTRY) ? readFileSync(ENTRY, 'utf8') : '';
  const rootChunk = /\brequire\("\.\/chunks\/(root-[A-Za-z0-9_-]+\.js)"\)/.exec(entry)?.[1] ?? null;

  it('loads the render host’s root only on --render-host, deferred, from a chunk that is no host bundle’s name', () => {
    expect(rootChunk).not.toBeNull();
    expect(rootChunk!.startsWith('index-')).toBe(false);
    // named once, in the deferred load `rendering` chooses (whitespace aside: a build is minified)
    expect(entry.split(rootChunk!)).toHaveLength(2);
    expect(entry).toMatch(new RegExp(String.raw`\bconst root\s*=\s*rendering\s*\?\s*Promise\.resolve\(\)\.then\(\(\)\s*=>\s*require\("\./chunks/${rootChunk!.replace(/[.]/g, '\\.')}"\)`));
    expect(entry).toMatch(/\bconst rendering\s*=\s*process\.argv\.includes\("--render-host"\);/);
    expect([...graphOf(APP)!.keys()]).not.toContain(join(OUT, 'chunks', rootChunk!));
    const renderHost = graphOf(join(OUT, 'chunks', rootChunk!))!;
    expect([...renderHost.keys()]).not.toContain(APP);
    expect([...renderHost.values()].some((text) => /\bfunction composeRender\(/.test(text)), 'the render library in its graph').toBe(true);
  });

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

  it('require only Node builtins, never electron', () => {
    for (const [file, text] of graph!) expect(externals(file, text).filter((name) => !allowed(name)), file).toEqual([]);
  });

  // Acceptance 14: the load probe asks for node:inspector and node:perf_hooks only when it is switched on
  // (src/shared/perf/load-probe.ts), so an idle mawsd loads neither
  it('load neither node:inspector nor node:perf_hooks on the run path', () => {
    const probe = ['inspector', 'node:inspector', 'perf_hooks', 'node:perf_hooks'];
    expect([...runPathOf(MAWSD)].flatMap(([file, text]) => externals(file, text).filter((name) => probe.includes(name)).map((name) => `${file}: ${name}`))).toEqual([]);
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

  it('require only Node builtins, never electron', () => {
    for (const [file, text] of services!) expect(externals(file, text).filter((name) => !allowed(name)), file).toEqual([]);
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

describe.skipIf(chunk === null || pty === null)('the built hosts as guarded entries', () => {
  it('load no chunk deferred, the engine host only builtins, the pty host node-pty besides', () => {
    expect(guardedEntryProblems({ entry: ENGINE!, root: resolve(OUT, '..'), deferred: false })).toEqual([]);
    expect(guardedEntryProblems({ entry: PTY!, root: resolve(OUT, '..'), externals: (name) => name === 'node-pty', deferred: false })).toEqual([]);
  });
});

describe.skipIf(pty === null)('the built pty-host chunk', () => {
  it('has no dynamic import()', () => {
    expect(loads(PTY!, pty!).filter((load) => load.deferred)).toEqual([]);
  });

  it('requires only Node builtins and node-pty', () => {
    expect(externals(PTY!, pty!).filter((name) => !allowed(name, ['node-pty']))).toEqual([]);
  });
});
// P5 O2 M5 end

// P5 O10 start: `ws` as the build emits it. Where `ws`'s optional `bufferutil` is not installed, Vite stands an empty
// object in for it, which `ws` takes as present: unless electron.vite.config.ts's defines keep `ws` on its own code, the
// built `ws` masks a frame of 48 bytes or more (and unmasks one of 32 or more) with a function that isn't there. The
// source `ws` never meets the stand-in, so the emitted module is what runs here: each built file of main's graph or
// mawsd's that carries `ws` gives up its client and server (the top-level statements they reach, as emitted), and
// frames either side of those sizes cross each against the source `ws`.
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

// The built `ws` in one emitted file: the top-level statements its two entry points reach, in the file's order
type BundledWs = { WebSocket: typeof WebSocket; WebSocketServer: typeof WebSocketServer };
function bundledWs(file: string, text: string): BundledWs {
  const body = (parseAst(text) as unknown as { body: Ast[] }).body;
  const declaring = new Map<string, number>();
  body.forEach((statement, index) => {
    if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') declaring.set((statement.id as Ast).name as string, index);
    if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Ast[]) for (const name of namesRead(declarator.id as Ast)) declaring.set(name, index);
  });
  const taken = new Set<number>();
  const pending = ['requireWebsocket', 'requireWebsocketServer'];
  for (const name of pending) expect(declaring.has(name), `${file} declares ${name}`).toBe(true);
  while (pending.length > 0) {
    const index = declaring.get(pending.pop()!);
    if (index === undefined || taken.has(index)) continue;
    taken.add(index);
    pending.push(...namesRead(body[index]));
  }
  // the statements left out kept as their newlines, so a stack names the emitted file's own lines
  let source = '';
  let at = 0;
  for (const index of [...taken].sort((a, b) => a - b)) {
    source += text.slice(at, body[index].start).replace(/[^\n]+/g, '') + text.slice(body[index].start, body[index].end);
    at = body[index].end;
  }
  const run = runInThisContext(`(function (require, __dirname, __filename) {"use strict";${source}\nreturn { WebSocket: requireWebsocket(), WebSocketServer: requireWebsocketServer() };\n})`, { filename: file });
  return (run as (...args: unknown[]) => BundledWs)(createRequire(file), dirname(file), file);
}

const carriesWs = ([, text]: [string, string]) => text.includes('function requireWebsocket()');
const mainGraph = graph === null ? null : graphOf(join(OUT, 'index.js'))!;
const builtWs = graph === null ? [] : [...new Map([...mainGraph!, ...graph])].filter(carriesWs);

// Each payload sent over a fresh connection from `Client` to `Server`, as the server received them
async function across(Client: typeof WebSocket, Server: typeof WebSocketServer, payloads: Buffer[]): Promise<Buffer[]> {
  const server = new Server({ host: '127.0.0.1', port: 0 });
  try {
    await once(server, 'listening');
    const received: Buffer[] = [];
    const all = new Promise<void>((done, fail) => {
      server.on('connection', (socket) => {
        socket.on('error', fail);
        socket.on('close', () => fail(new Error(`closed with ${received.length} of ${payloads.length} frames received`)));
        socket.on('message', (data) => void (received.push(data as Buffer), received.length === payloads.length && done()));
      });
    });
    const client = new Client(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
    try {
      const sent = once(client, 'open').then(() => payloads.forEach((payload) => client.send(payload)));
      await Promise.all([sent, all]); // either's failure is the case's, the other's then observed too
    } finally {
      client.terminate();
    }
    return received;
  } finally {
    server.close();
  }
}

describe.skipIf(graph === null)('the built ws', () => {
  // the sizes either side of the native helpers' thresholds (mask from 48 bytes, unmask from 32), and a large one
  const payloads = [31, 32, 47, 48, 64, 70_000].map((size) => randomBytes(size));

  it('is in main’s graph (its remote links)', () => {
    expect([...mainGraph!].filter(carriesWs)).not.toEqual([]);
  });

  const cases = builtWs.map(([file, text]) => [file.slice(OUT.length + 1), () => bundledWs(file, text)] as const);

  it.each(cases)('%s: its client masks frames of every size intact', async (_name, built) => {
    expect(await across(built().WebSocket, WebSocketServer, payloads)).toEqual(payloads);
  });

  it.each(cases)('%s: its server unmasks frames of every size intact', async (_name, built) => {
    expect(await across(WebSocket, built().WebSocketServer, payloads)).toEqual(payloads);
  });
});
// P5 O10 end

// Main-process bundles as Latin-1 text (scripts/latin1-bundles.ts, which fails the build itself): this holds the build's
// config to it, so a change that drops the plugin from main's or the preloads' output is caught where the build passes.
// Node keeps a loaded file's source in the heap, at two bytes a character for the whole file if one is above U+00FF.
describe.skipIf(!existsSync(OUT))('the built main, host and preload files', () => {
  it('hold no character above U+00FF', () => {
    const files = [OUT, resolve(OUT, '../preload')].flatMap((dir) =>
      existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.js')).map((name) => join(dir, name)) : [],
    );
    expect(files.length).toBeGreaterThan(2);
    expect(files.filter((file) => /[\u0100-\uffff]/.test(readFileSync(file, 'utf8')))).toEqual([]);
  });
});

// Acceptance 14: V8 holds a loaded file's comments and indentation as source too, so main's build is minified (whitespace
// and comments only; electron.vite.config.ts), each file with a source map beside it, and a stack trace from a minified
// file reads back to the line it came from (scripts/map-stack.mjs): here the engine host's own refusal, thrown by its
// built bundle run without MAWS_USER_DATA.
describe.skipIf(chunk === null)('the built main files, minified', () => {
  // it parses every built main file: about 2 s, and past the default 5 s on a slow hosted runner
  it('carry no comment but a legal one and their map\u2019s link, and each has its map beside it', { timeout: 30_000 }, () => {
    const files = readdirSync(OUT, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.js'));
    for (const name of files) {
      const comments: string[] = [];
      parse(readFileSync(join(OUT, name), 'utf8'), { ecmaVersion: 'latest', allowHashBang: true, onComment: (_block, text) => void comments.push(text) });
      expect(comments.filter((text) => !/^!|@license|@preserve|^# sourceMappingURL=/.test(text)), name).toEqual([]);
      expect(existsSync(join(OUT, `${name}.map`)), name).toBe(true);
    }
  });

  it('read a stack trace back to the source line that threw', () => {
    const ran = spawnSync(process.execPath, [ENGINE!], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 30_000 });
    const frame = /^\s+at .*\(.*\/out\/main\/[^)]+\)$/m.exec(ran.stderr)?.[0];
    expect(frame, ran.stderr.slice(-2_000)).toMatch(new RegExp(`/out/main/${relative(OUT, ENGINE!).replace(/[.]/g, '\\.')}:\\d+:\\d+\\)$`));
    const [, source, line, column] = /\((.+):(\d+):(\d+)\)$/.exec(mapStack(frame!, OUT)) ?? [];
    expect(source).toBe('src/engine-host/index.ts');
    expect(readFileSync(resolve(OUT, '../..', source!), 'utf8').split('\n')[Number(line) - 1]).toContain(MARKER);
    // the same frame from an app installed under a path with spaces and parentheses, named and bare
    const at = /:(\d+:\d+)\)$/.exec(frame!)![1];
    const installed = `/Volumes/My Apps (Local)/MAWS.app/Contents/Resources/app.asar/out/main/${relative(OUT, ENGINE!)}:${at}`;
    expect(mapStack(`    at Object.<anonymous> (${installed})\n    at ${installed}`, OUT)).toBe(`    at Object.<anonymous> (${source}:${line}:${column})\n    at ${source}:${line}:${column}`);
  });
});

// Board ticket 715: the search text's worker (fs/search-text.ts) is built from functions' own sources, interpolated into
// its text (the envelope's reader, the backfill's `parseBash` among them), so one that reached outside its arguments
// would fail only inside the worker, at call time. The built `SearchTextReader`, taken from the engine-host chunk with
// the top-level statements it reads (as the built `ws` is above), reads an invented transcript through its own worker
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
  // E10 reaches the worker too: it runs from text the bundle assembles (`new Worker(WORKER, { eval: true })`, its
  // functions' own sources interpolated), at a first search that may come after the app was replaced, so what it loads
  // is read in the text as assembled, never left to the bundle's tokens, which pass over a template's text
  it('loads only Node builtins, each by a literal name, from the text it runs', () => {
    const worker = builtBinding(searchHost!, "the search text's worker", (statement, text) => statement.type === 'VariableDeclaration' && /^const \w+\s*=\s*String\.raw`\s*const \{ parentPort \} = require\('node:worker_threads'\)/.test(text.slice(statement.start, statement.end)));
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
