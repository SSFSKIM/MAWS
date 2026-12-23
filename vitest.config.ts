import { resolve } from 'node:path';
import { configDefaults, defineConfig, type TestUserConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
// C8a start
import react from '@vitejs/plugin-react';
// C8a end
// C8c start
import { createRequire } from 'node:module';
// C8c end
import { compiledRendererSuites } from './test/support/compiled-suites'; // P3-F

const alias = { '@shared': resolve(__dirname, 'src/shared'), '@artifacts': resolve(__dirname, 'src/artifacts') }; // P3-A: @artifacts
// C8c start: `lowlight` aliased to a grammar-less build (ruled 2026-09-29, the C8c document's M1 fold (2)): the diff
// view's core would otherwise ship every highlight.js grammar, unused since Review highlights through shiki. The shim
// takes lowlight's engine through `lowlight-engine`, its `lib/index.js`, which the package's exports do not name.
Object.assign(alias, {
  lowlight: resolve(__dirname, 'src/renderer/src/tools/code/review/lowlight-no-grammars.mjs'),
  'lowlight-engine': resolve(createRequire(__filename).resolve('lowlight'), '../lib/index.js'),
});
// C8c end
// U10a (M2's store suite, src/main/artifacts/document-repairs-store.dom.test.tsx): the happy-dom projects take
// `node:sqlite` through a shim, since under Node 22 vitest does not externalize it there (test/support/node-sqlite.ts).
const domAlias = { ...alias, 'node:sqlite': resolve(__dirname, 'test/support/node-sqlite.ts') };
// Renderer suites that drive a real emulator without a DOM (C9: `@xterm/headless` round trips) run under Node.
const RENDERER_NODE_TESTS = 'src/renderer/src/terminal/**/*.node.test.ts';

// Suites timed by real filesystem events and polls, or by a whole-app mount, overrun vitest's 5 s default once the
// machine's load average passes about 100 (and pass at 30 s). They run in `-timing` projects with 30 s; every other
// suite keeps 5 s, so a real hang still fails fast.
const TIMING_TIMEOUTS = { testTimeout: 30_000, hookTimeout: 30_000 };
const TIMING_NODE_TESTS = [
  'src/engine-host/binary-info.test.ts', // W13: every case runs real stand-in binaries for --version
  'src/engine-host/fs/follow.test.ts',
  'src/engine-host/fs/history-window.test.ts', // the long-transcript window: real follows over a real store, a release clock
  'src/engine-host/fs/history-window-transport.test.ts', // the same over a real Unix socket and C1's runtime
  'src/mawsd/long-transcript.test.ts', // the same through mawsd's relay and its link to the engine host, real sockets
  'src/engine-host/fs/sidecars.test.ts', // its retry cases wait out the retry schedule against a real writer
  'src/engine-host/fs/watcher.test.ts',
  'src/engine-host/plugins/runner.test.ts', // E8: real /bin/sh children, process-group kills and a ~2 s SIGKILL escalation
  'src/services/git/watcher.test.ts',
  'src/shared/fs/watch-tree.test.ts', // P5 O3-E M1: its Linux cases wait on real inotify, a 2,000-file burst among them
  'src/services/git/ignored.test.ts', // P5 O3-E M1: the loop's worst gap while a million-path listing is read
  'src/services/index/source.test.ts', // its wired cases follow real transcripts through the fs service
  'src/shared/perf/load-probe.test.ts', // perf-under-load M0: real probe ticks, a heap snapshot and a CPU profile written
  'src/services/sessions/pause-take-over.pty.test.ts', // real bash and zsh job control in a PTY, read through real `ps` calls
  'src/main/usage/claude-usage-reader.test.ts',
  'test/artifacts/portability.test.ts', // P3-A: loads the repository's whole ESLint config and lints through it
  'src/engine-host/documents/sigkill.test.ts', // P3-A: bundles and forks a writer, kills it mid-stream, reopens the store
  'test/artifacts/one-schema.test.ts', // P3-B: the portability test's pattern, for the one-schema rule
  'test/one-locale.test.ts', // the same pattern, for the one-locale rule over src/ and the desk's web app
  'test/services/boundary.test.ts', // P5 O3-C M3: the same pattern, for the services library's boundary (rules A and B)
  'test/sheet/boundary.test.ts', // Question sheet C3: the same pattern, for the sheet's components
  'src/services/spine-root.test.ts', // P5 O3-C M4: a replay played at its fastest and a real spine.lock wait (5 s)
  'test/mawsd/checkouts-clients.test.ts', // P5 O3-E M2: git.changed and files.changed from real watches, over a real machine.sock
  'test/endpoint/enroll.test.ts', // P5 O10 M2: enrolls against desk-hub's local runner, a wrangler dev child process
  'test/endpoint/provision.test.ts', // P5 O14 M1: provisions, retires and unenrolls against the same local runner
  'test/endpoint/hub-link.test.ts', // P5 O10 M3: reconnects on the hub link's backoff, timed against a stand-in hub
  'test/endpoint/store-sync.test.ts', // the hosted store's H2: the sync's passes, backoffs and holes on real timers against the hub's double
  'test/endpoint/store-link.test.ts', // the hosted store's H2: a started endpoint's store frames and calls against a stand-in hub's real socket
  'src/mawsd/store-quiet.test.ts', // the hosted store's H2: a quiet machine's real file watch and slow pass against the hub's double
  'test/endpoint/store-presses.test.ts', // the hosted store's H2: a press's road, its sweeps and answers on real timers against the hub's double
  'test/endpoint/fleet-sync.test.ts', // Fleet View's FV2: its two kinds' reads, pace and kept file on real timers against the hub's double
  'test/endpoint/fleet-presses.test.ts', // Fleet View's FV2: the channel kind's presses, pressed while the daemon is off, on real timers against the hub's double
  'test/endpoint/question-sync.test.ts', // the hosted store's H4 M3: the question kind's reads and private counts on real timers against the hub's double
  'test/endpoint/question-press.test.ts', // the hosted store's H4 M4: the question kind's presses, the scripted door run, on real timers against the hub's double
  'test/endpoint/fleet-store.local.test.ts', // Fleet View's FV2 M4: its acceptance with built mawsd daemons, a scripted sminos and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/question-store.local.test.ts', // the hosted store's H4 M5: its acceptance with built mawsd daemons, a seeded sminos home, the scripted door and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/message-store.local.test.ts', // the hosted store's H5 M7: its acceptance with built mawsd daemons, the scripted words door and sminos's RL10 side, and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/store-file.local.test.ts', // the hosted store's H3 M1: the engine and desk-hub's Worker in Miniflare together with a file and a door, an endpoint in process given the kind made for H2's tests
  'test/endpoint/task-store.local.test.ts', // the hosted store's H3 M5: its acceptance with built mawsd daemons, the board's stand-in and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/question-app.local.test.ts', // the hosted store's H8 Q3: an answer to an offline Mac's question from the app's client, over the same
  'test/endpoint/store-app.local.test.ts', // the hosted store's H8 T3: the app's client over desk-hub's Worker in Miniflare and built mawsd daemons, the board's stand-in behind them
  'src/mawsd/task-store-seam.test.ts', // the hosted store's H3 M2: the board seam's watch of the store's directory on real file events
  'test/endpoint/task-kind.test.ts', // the hosted store's H3 M3: the board kind's link wait and file copies on real timers
  'test/endpoint/task-sync.test.ts', // the hosted store's H3 M3: the board kind's reads and files on real timers against the hub's double
  'test/endpoint/task-presses.test.ts', // the hosted store's H3 M4: the board kind's presses, their retries on real timers against the hub's double
  'test/endpoint/rl10/host-messages.test.ts', // the hosted store's H5 M3: RL10's hand-over of a host message to the journal, polled over a real socket, a `press?` against a real wait
  'test/endpoint/rl10/press.test.ts', // the hosted store's H5 M5: `press?` answered over a real socket, its frames polled and a replacement against a real wait
  'test/endpoint/message-sync.test.ts', // the hosted store's H5 M3: the message kind's reads, notices and private counts on real timers against the hub's double
  'test/endpoint/message-press.test.ts', // the hosted store's H5 M4: the message kind's replies, the scripted words door run, on real timers against the hub's double
  'test/endpoint/hub-link.local.test.ts', // P5 O10 M3: RL1 against desk-hub's Worker in Miniflare (cuts, redeploys, leases)
  'test/endpoint/sheet-push.local.test.ts', // the question sheet's C6.3 M3: the sheet's count and push through desk-hub's Worker in Miniflare, its confirmation by the real hb-ack
  'test/endpoint/sheet-reach.local.test.ts', // the question sheet's C6.4 M2: the cards registration judged at the moments an endpoint enrolled on desk-hub's Worker in Miniflare meets, its beat a real one
  'test/endpoint/sheet-hub-walk.local.test.ts', // the question sheet's C6.3 M4: what the endpoint tells desk-hub's Worker in Miniflare, and what the hub keeps, logs and pushes, with a sheet and without
  'test/endpoint/sheet-join-scope.test.ts', // the question sheet's C6.3 M4's review: a stopped MAWS-run session's join on its sheet's account, through real Members and RL10, its negatives a real wait
  'test/endpoint/sheet-class-walk.test.ts', // the question sheet's C6.3 M4: a phone's whole transcript in two worlds of real endpoints and sheet services, each step's quiet a real wait
  'test/endpoint/sheet-floor-write.test.ts', // the question sheet's C6.3, the branch review: a request below the floor writes nothing, through real Members and RL10, a real wait for the member's sight
  'test/endpoint/org-recovery.local.test.ts', // P5 O10: an org recovery whose first state is a sibling of the endpoint's head, followed through desk-hub's Worker in Miniflare
  'test/endpoint/channels.local.test.ts', // P5 O10 M4: RL2 over the hub's multiplex (desk-hub's Worker in Miniflare) and the direct listener
  'test/endpoint/rl10/conversation.local.test.ts', // P5 O10 M6: RL10's conversation replayed against the real socket and desk-hub's Worker in Miniflare
  'test/endpoint/subscriptions.local.test.ts', // P5 O10 M8: subscriptions across a forced drop over the hub's multiplex (desk-hub's Worker in Miniflare) and the direct listener
  'test/endpoint/mixed-fleet.local.test.ts', // MW M2: the endpoint's frames for an sminos without `channels` against the baseline captured from 77af813a4, through desk-hub's Worker in Miniflare
  'test/endpoint/projects.local.test.ts', // the project registry's M9: two endpoints' projects records through desk-hub's Worker in Miniflare, sminos's stand-in told the locations, a restart with the hub away
  'test/endpoint/peer-rpc.local.test.ts', // Phase 3 A3: live host presence, RL10 peer-hello door, and end-to-end confidential peer-machine RL2 RPC through desk-hub's Worker in Miniflare
  'test/endpoint/rl10/uplink.test.ts', // P5 O10: the log plane's uploads held at a stand-in hub's real socket and RL10's, a burst signed and sent
  'test/endpoint/rl10/held-read.test.ts', // P5 O10: a started endpoint's held events and revocations against a stand-in hub's real socket and RL10's
  'test/machines/remote-link.test.ts', // P5 O7 M1: main's RL2 link against a real endpoint on its direct listener (real sockets, the handshake's WebCrypto)
  'test/lane-a/remote.test.ts', // P5 O9 M9: remote lane A through main's RL2 link against a real endpoint (real sockets, the handshake's WebCrypto)
  'test/lane-b/remote.test.ts', // P5 O7 M2: remote lane B through main's RL2 link against a real endpoint (real sockets, the handshake's WebCrypto)
  'test/machines/remote-link.local.test.ts', // P5 O7 M1: the link over the hub's multiplex (desk-hub's Worker in Miniflare), a relay drop, the switch to direct, the hub away
  'test/org/sign-in.local.test.ts', // P5 O8 M1: the app's sign-in against desk-hub's Worker in Miniflare, O13's real `pair` approving
  'test/org/rows.local.test.ts', // P5 O8 M2: a real endpoint's listings as rows through desk-hub's Worker in Miniflare and the app's feed
  'test/org/signer.local.test.ts', // P5 O8 M3: the app as the org's signer against desk-hub's Worker in Miniflare, revocations delivered over O7's link
  'test/org/org-page.local.test.ts', // P5 O8 M4a: the Org page's people and devices against desk-hub's Worker in Miniflare, a second member added, paired, promoted, demoted and removed; M4b: its machines with real endpoints, one enrolled from the app, B granted on it behind a head push and on this Mac's own through the local door, the lost ledger re-enrolled and re-granted, the owners changed and the machine dropped through the hub's keyed delete; M4c: a delegation created through a fake gcloud against the hub's own mint, a VM provisioned from the code it stored, renewed and dropped
  'test/org/channel.local.test.ts', // P5 O8 M7a: the project channel against desk-hub's Worker in Miniflare: machines' v2 events, a DX1 writer attested, words sent and read back, the cache as of offline; M7b: real endpoints' and this Mac's to-human entries, an older peer read once, a dropped link's entries as of
  'test/org/policy.local.test.ts', // P5 O8 M6b: a session's reach against desk-hub's Worker in Miniflare: a real endpoint and a sminos stand-in executing the record acts, A's session made private and shared with B as Can message, B's rows from the hub then the channel, B's converse refused, the local door
  'test/org/projects.local.test.ts', // the project registry's M10: real endpoints' projects records through desk-hub's Worker in Miniflare and the app's feed, verified, keyed and kept by main; a retired machine's locations gone; a relaunch with the hub stopped
  'src/mawsd/process-endpoint.test.ts', // P5 O10 M10: the built mawsd and its endpoint as processes, enrolling against desk-hub's Worker in Miniflare
  'test/endpoint/acceptance-local.test.ts', // P5 O10 M11: the endpoint acceptance run end to end against the built mawsd and a Miniflare hub, its direct dials paced under the listener's limit
  'test/support/local-org.test.ts', // P5 O10 M10: the enrolled idle scene's org, a built mawsd enrolling against desk-hub's local runner (wrangler dev)
];
// Suites that hold what the compiled build does, and so run under the React Compiler alone (`renderer-compiled`): the
// render-count gate's commit counts (perf-under-load M2) are the compiled renderer's, and an uncompiled run counts others.
const COMPILED_ONLY_RENDERER_TESTS = ['src/renderer/src/perf/render-count.test.tsx'];
const TIMING_RENDERER_TESTS = [
  'src/renderer/src/App.test.tsx',
  'src/renderer/src/sessions/resource.test.tsx', // a whole-tree mount switched across 20 sessions (gate offload, Decision Log 11)
];
// P3-B: the portable artifact layer's DOM suites (docs/doperpowers/plans/2026-10-12-p3-b-documents.md); P3-C M4 shares the
// project (the slide canvas, the deck editor).
const ARTIFACTS_DOM_TESTS = 'src/artifacts/**/*.dom.test.{ts,tsx}';
// Their stylesheets read as text: the document editor's sheets and the app's tokens (the theme suite), and the deck,
// design, comment and dashboard-sheet sheets as `?raw` only (P3-F F3, the toolbar suite; P4-B1; the word cut M5), never injected into their DOM suites (the
// plain `import './chrome.css'` stays blank: the pattern is read against the id's query).
const ARTIFACTS_DOM_CSS = { include: [/\/document\/editor\/.+\.css/, /\/renderer\/src\/styles\/tokens\.css/, /\/(slides|design)\/editor\/.+\.css\?raw$/, /\/artifacts\/comments\/.+\.css\?raw$/, /\/dashboard\/editor\/.+\.css\?raw$/] };
// Every happy-dom project drops KaTeX's one quirks-mode advisory (happy-dom has no `document.compatMode`, so no doctype
// silences it); every other warning passes through.
const HAPPY_DOM_SETUP = ['test/support/artifacts-dom-setup.ts', 'test/support/renderer-machine-setup.ts', 'src/renderer/src/test-support/pointer-setup.ts']; // P5 O6 M2: the page's local machine; board 939: no pointer position carried between cases

// P4 Decision Log 4 (English throughout): the suites of the code that writes what the owner reads (the renderer, the
// artifacts, and main's and the host's display words in DISPLAY_NODE_TESTS) run under the owner's Korean system locale,
// so every age, date and time they expect in English is shown to be English whatever the machine's locale. Node's Intl
// default is read from LC_ALL, then LANG, when a worker starts, so it is set in the workers' environment; the rest of
// the node suites keep the machine's, their child processes (git, the shells) writing as they always have.
const OWNER_LOCALE = { LC_ALL: 'ko_KR.UTF-8', LANG: 'ko_KR.UTF-8' };
const DISPLAY_NODE_TESTS = ['src/shared/app/*.test.ts', 'src/engine-host/documents/restore.test.ts'];

// A project under the React Compiler as electron-vite builds the app, over happy-dom (C8a; the `renderer-compiled`
// projects), each with its own plugin instance.
const compiled = (test: { name: string; include: string[]; exclude?: string[]; testTimeout?: number; hookTimeout?: number; css?: typeof ARTIFACTS_DOM_CSS }) => ({
  resolve: { alias: domAlias }, // U10a
  plugins: [react({ babel: { plugins: ['babel-plugin-react-compiler'] } })],
  test: { environment: 'happy-dom' as const, env: { MAWS_REACT_COMPILER: '1', ...OWNER_LOCALE }, setupFiles: HAPPY_DOM_SETUP, ...test },
});

// C3 start: the `live` project runs the engine-host suite against the pinned binary through the relay
// (`MAWS_LIVE=1 pnpm test:live`); it exists only under MAWS_LIVE=1 so `pnpm test` and `pnpm verify` never see it.
const liveProjects =
  process.env.MAWS_LIVE === '1'
    ? [
        {
          resolve: { alias },
          test: {
            name: 'live',
            environment: 'node',
            include: ['test/live/**/*.live.test.ts'],
            testTimeout: 120_000,
            hookTimeout: 60_000,
            fileParallelism: false,
            maxWorkers: 1,
          },
        },
      ]
    : [];
// C3 end

// ci-kit's test history (ci-kit docs/doperpowers/specs/2026-10-21-test-history-design.md): the gate's unit jobs set
// MAWS_TEST_JUNIT to a path, and the run also writes a JUnit report there, each case's classname `<project>:<file>`
// since the compiled projects run the renderer's files a second time. Vitest's own reporters stay what they are under
// GitHub Actions (default, github-actions); with the variable unset the config names no reporter at all.
const junit = process.env.MAWS_TEST_JUNIT;
const reporters: TestUserConfig['reporters'] = junit
  ? [
      'default',
      ...(process.env.GITHUB_ACTIONS === 'true' ? ['github-actions' as const] : []),
      ['junit', { outputFile: junit, classnameTemplate: '{displayName}:{filename}', includeConsoleOutput: false }],
    ]
  : undefined;

// Files queued ahead of every other: a file whose time is one long wall-clock wait, which would otherwise end its
// shard alone. vitest queues files by project name and then by size, so `acceptance-local.test.ts` (one case, about
// 320 s, most of it the direct dials' pacing) started some two minutes into unit 3/4 and ran alone for the last two
// and a half: 7.7 min for that shard against 4.3 to 5.0 for the other three (100 runs of bf4ea8007, 2026-11-21).
// Queued first, it runs beside the rest. Which shard holds a file is `shard()`'s, inherited and unchanged.
const LONG_FIRST = ['test/endpoint/acceptance-local.test.ts'];
class LongFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    const long = (spec: TestSpecification): boolean => LONG_FIRST.some((path) => spec.moduleId.endsWith(`/${path}`));
    return [...sorted.filter(long), ...sorted.filter((spec) => !long(spec))];
  }
}
// A run that asks for shuffled files (`--sequence.shuffle`, `--sequence.shuffle.files`) keeps vitest's own sequencer:
// vitest picks its random one only when none is configured, so naming LongFirst would turn that shuffle off silently.
const shuffled = process.argv.some((arg) => arg.startsWith('--sequence.shuffle'));

// Two projects: shared, main, preload and the hosts run under Node; the renderer runs under happy-dom.
export default defineConfig({
  test: {
    ...(shuffled ? {} : { sequence: { sequencer: LongFirst } }),
    ...(reporters ? { reporters } : {}),
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/{shared,main,services,preload,engine-host,pty-host,endpoint,mawsd,render,render-host}/**/*.test.ts', 'test/**/*.test.ts', RENDERER_NODE_TESTS], // P5 O10: src/endpoint (its suites live in test/endpoint); P5 O2 M5: src/mawsd; P5 O3-C: src/services; P5 O5 M3: src/render, src/render-host
          exclude: ['**/node_modules/**', 'test/live/**/*.live.test.ts', ...TIMING_NODE_TESTS, ...DISPLAY_NODE_TESTS], // C3: live cases run only in the `live` project; their support's own tests run here
          css: { include: [/\/design_system\/defaults\/.+\.css/] }, // P3-D: the defaults' `document.css` as text (`?raw`) for the host's and main's tests, as in `artifacts`
          // The compile-time suites (`src/**/*.test-d.ts`) are checked by `pnpm typecheck` alone, tsconfig.node.json
          // including them; a second pass here only re-checked them (gate-offload Decision Log 35, P5).
        },
      },
      { resolve: { alias }, test: { name: 'node-timing', environment: 'node', include: TIMING_NODE_TESTS, ...TIMING_TIMEOUTS } },
      { resolve: { alias }, test: { name: 'node-display', environment: 'node', include: DISPLAY_NODE_TESTS, env: OWNER_LOCALE } }, // P4-W2L
      {
        resolve: { alias: domAlias }, // U10a
        test: {
          name: 'renderer',
          environment: 'happy-dom',
          include: ['src/renderer/**/*.test.{ts,tsx}', 'src/main/artifacts/*.dom.test.tsx'],
          exclude: [...configDefaults.exclude, RENDERER_NODE_TESTS, ...TIMING_RENDERER_TESTS, ...COMPILED_ONLY_RENDERER_TESTS],
          setupFiles: HAPPY_DOM_SETUP,
          env: OWNER_LOCALE, // P4-W2L
        },
      },
      { resolve: { alias }, test: { name: 'renderer-timing', environment: 'happy-dom', include: TIMING_RENDERER_TESTS, setupFiles: HAPPY_DOM_SETUP, env: OWNER_LOCALE, ...TIMING_TIMEOUTS } },
      ...liveProjects, // C3
      // P3-A start: the portable artifact layer (src/artifacts/, docs/doperpowers/plans/2026-10-12-p3-a-store.md) under
      // Node; its code imports no Node or Electron module (eslint.config.js), so it runs here as it will in a renderer.
      // P3-B M6: `css` reads the editor's stylesheets as text, so the HTML export (run in main, tested here under Node)
      // inlines theme.css rather than the blank vitest gives a `.css?raw` import outside `css.include`.
      // P3-D M5: a design system's `document.css` is bundled as text (`?raw`); vitest empties unprocessed CSS, raw included.
      { resolve: { alias }, test: { name: 'artifacts', environment: 'node', include: ['src/artifacts/**/*.test.ts'], exclude: [...configDefaults.exclude, ARTIFACTS_DOM_TESTS], env: OWNER_LOCALE /* P4-W2L */, css: { include: [/\/document\/editor\/.+\.css/, /\/design_system\/defaults\/.+\.css/ /* P3-D */] } } }, // P3-B: exclude, css
      // P3-A end
      // P3-B start: the document kind's suites that need a DOM (a real Tiptap editor: UniqueID through split and paste,
      // the editor, comments, history) run under happy-dom; its model, markdown and writer stay in `artifacts` (Node).
      // M3: the editor's stylesheets and the app's tokens are read as text by the theme suite (vitest blanks `.css`
      // imports, `?raw` included, outside `css.include`).
      {
        resolve: { alias },
        // fix wave 1 of M4: the setup drops KaTeX's quirks-mode warning, happy-dom having no `document.compatMode`
        test: {
          name: 'artifacts-dom',
          environment: 'happy-dom',
          include: [ARTIFACTS_DOM_TESTS],
          setupFiles: HAPPY_DOM_SETUP,
          env: OWNER_LOCALE, // P4-W2L
          css: ARTIFACTS_DOM_CSS, // P3-F F3, P4-B1
        },
      },
      // P3-B end
      // C8a start: the renderer's component suites again under the React Compiler, as electron-vite builds the app, so a
      // render that reads mutable module state (the instance map, a tool's state, a module's cache) without selecting it
      // is caught in a test. C8a compiled the panel host; C8c, C8b, E6, E4a, P3-D, P3-H, P3-F1 and E3 each added their
      // own suites; P3-F widened it to every renderer component and hook suite, `.ts` ones that render or call hooks
      // included (test/support/compiled-suites.ts; the tracker's compiled-include row: the library's first Export of a
      // kind never showed, its formats read from the module's cache in render, while its uncompiled hook suite passed).
      // The whole-app suites keep their timing budget in a project of their own.
      compiled({ name: 'renderer-compiled', include: [...compiledRendererSuites(__dirname, TIMING_RENDERER_TESTS), 'src/artifacts/design-system/**/*.test.tsx' /* P3-D M4 */], exclude: [...configDefaults.exclude, ...TIMING_RENDERER_TESTS] }),
      compiled({ name: 'renderer-compiled-timing', include: TIMING_RENDERER_TESTS, ...TIMING_TIMEOUTS }),
      // C8a end
      // P4 (the tracker's portable compiled-coverage row): the portable artifact layer's React suites (its `.tsx` DOM
      // suites; its `.ts` ones render no React) again under the compiler, with artifacts-dom's sheets as text.
      compiled({ name: 'artifacts-dom-compiled', include: ['src/artifacts/**/*.dom.test.tsx'], css: ARTIFACTS_DOM_CSS }),
      // The desk's hub (apps/desk-hub, DC3 of docs/doperpowers/specs/2026-10-15-desk-design.md): its own config, under
      // this vitest, so `pnpm test` and the unit job's `--maxWorkers` reach it as they reach every project above.
      'apps/desk-hub/vitest.config.ts',
      'apps/desk-web/vitest.config.ts', // DC5: the web app's client, log, and key, against the DX3 double
      'apps/desk-web/vitest.local.config.ts', // P5 O13 M4: the cards client against the real endpoint on the local hub (a wrangler dev child)
      'apps/sheet-page/vitest.config.ts', // the question sheet's C4: the local page's client, its proof and its built shell
      'apps/fleet-web/vitest.config.ts', // Fleet View FV1: Fleet Web's page, and its two Workers in front of the hub on workerd
      'apps/org-protocol/vitest.config.ts', // P5-O11 M1: the protocol package's vectors, in Node and in workerd
    ],
  },
});
