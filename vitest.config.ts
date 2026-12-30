import { resolve } from 'node:path';
import { configDefaults, defineConfig, type TestUserConfig } from 'vitest/config';
// C8a start
import react from '@vitejs/plugin-react';
// C8a end
// C8c start
import { createRequire } from 'node:module';
// C8c end
import { compiledRendererSuites } from './test/support/compiled-suites'; // P3-F
import { resolutionKey } from './test/support/resolution-key';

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
  'src/mawsd/long-transcript.test.ts', // the same through mawsd's relay and its link to the engine host, real sockets
  'src/engine-host/fs/sidecars.test.ts', // its retry cases wait out the retry schedule against a real writer
  'src/engine-host/fs/watcher.test.ts',
  'src/engine-host/plugins/runner.test.ts', // E8: real /bin/sh children and process-group kills
  'src/services/git/watcher.test.ts',
  'src/shared/fs/watch-tree.test.ts', // P5 O3-E M1: its Linux cases wait on real inotify
  'src/services/git/ignored.test.ts', // P5 O3-E M1: real git over a watched repository, and a long listing read a chunk a turn
  'src/services/index/source.test.ts', // its wired cases follow real transcripts through the fs service
  'src/shared/perf/load-probe.test.ts', // perf-under-load M0: real probe ticks
  'src/services/sessions/pause-take-over.pty.test.ts', // real bash and zsh job control in a PTY, read through real `ps` calls
  'src/main/usage/claude-usage-reader.test.ts',
  'test/artifacts/portability.test.ts', // P3-A: loads the repository's whole ESLint config and lints through it
  'src/engine-host/documents/sigkill.test.ts', // P3-A: bundles and forks a writer, kills it mid-stream, reopens the store
  'test/services/boundary.test.ts', // P5 O3-C M3: the portability test's pattern, for the services library's boundary (rules A and B)
  'test/sheet/boundary.test.ts', // Question sheet C3: the same pattern, for the sheet's components
  'src/services/spine-root.test.ts', // P5 O3-C M4: a replay played at its fastest and waits on real timers
  'test/endpoint/attempt.test.ts', // RW11 H3: enrolls beside what is in force, against the same local runner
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
  'test/endpoint/question-store.local.test.ts', // the hosted store's H4 M5: a question's push and a Send across a kill, with built mawsd daemons, a seeded sminos home, the scripted door and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/message-store.local.test.ts', // the hosted store's H5 M7: its acceptance with built mawsd daemons, the scripted words door and sminos's RL10 side, and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/inbox-store.local.test.ts', // the hosted Messages page's machine: its acceptance 6 to 11 with built mawsd daemons and their own index, the scripted words door and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/store-file.local.test.ts', // the hosted store's H3 M1: the engine and desk-hub's Worker in Miniflare together with a file and a door, an endpoint in process given the kind made for H2's tests
  'test/endpoint/task-store.local.test.ts', // the hosted store's H3 M5: its acceptance with built mawsd daemons, the board's stand-in and the store's scripted member, through desk-hub's Worker in Miniflare
  'test/endpoint/question-app.local.test.ts', // the hosted store's H8 Q3: an answer to an offline Mac's question from the app's client, over the same
  'test/endpoint/store-app.local.test.ts', // the hosted store's H8 T3: the app's client over desk-hub's Worker in Miniflare and built mawsd daemons, the board's stand-in behind them
  'src/mawsd/task-store-seam.test.ts', // the hosted store's H3 M2: the board seam's watch of the store's directory on real file events
  'test/endpoint/task-kind.test.ts', // the hosted store's H3 M3: the board kind's link wait and file copies on real timers
  'test/endpoint/task-sync.test.ts', // the hosted store's H3 M3: the board kind's reads and files on real timers against the hub's double
  'test/endpoint/task-presses.test.ts', // the hosted store's H3 M4: the board kind's presses, their retries on real timers against the hub's double
  'test/endpoint/rl10/host-messages.test.ts', // the hosted store's H5 M3: RL10's hand-over of a host message to the journal, polled over a real socket
  'test/endpoint/rl10/press.test.ts', // the hosted store's H5 M5: `press?` answered over a real socket, its frames polled and a replacement against a real wait
  'test/endpoint/message-sync.test.ts', // the hosted store's H5 M3: the message kind's reads, notices and private counts on real timers against the hub's double
  'test/endpoint/message-press.test.ts', // the hosted store's H5 M4: the message kind's replies, the scripted words door run, on real timers against the hub's double
  'test/endpoint/hub-link.local.test.ts', // P5 O10 M3: RL1 against desk-hub's Worker in Miniflare (cuts, redeploys, leases)
  'test/endpoint/sheet-push.local.test.ts', // the question sheet's C6.3 M3: the sheet's count and push through desk-hub's Worker in Miniflare, its confirmation by the real hb-ack
  'test/endpoint/sheet-reach.local.test.ts', // the question sheet's C6.4 M2: the cards registration judged at the moments an endpoint enrolled on desk-hub's Worker in Miniflare meets, its beat a real one
  'test/endpoint/sheet-hub-walk.local.test.ts', // the question sheet's C6.3 M4: what desk-hub's Worker in Miniflare logs, pushes and stores of a sheet's text
  'test/endpoint/sheet-join-scope.test.ts', // the question sheet's C6.3 M4's review: a stopped MAWS-run session's join on its sheet's account, through real Members and RL10, its negatives a real wait
  'test/endpoint/sheet-class-walk.test.ts', // the question sheet's C6.3 M4: a phone's whole transcript in two worlds of real endpoints and sheet services, each step's quiet a real wait
  'test/endpoint/sheet-floor-write.test.ts', // the question sheet's C6.3, the branch review: a request below the floor writes nothing, through real Members and RL10, a real wait for the member's sight
  'test/endpoint/org-recovery.local.test.ts', // P5 O10: an org recovery whose first state is a sibling of the endpoint's head, followed through desk-hub's Worker in Miniflare
  'test/endpoint/channels.local.test.ts', // P5 O10 M4: RL2 over the hub's multiplex (desk-hub's Worker in Miniflare) and the direct listener
  'test/endpoint/rl10/conversation.local.test.ts', // P5 O10 M6: RL10's conversation replayed against the real socket and desk-hub's Worker in Miniflare
  'test/endpoint/projects.local.test.ts', // the project registry's M9: two endpoints' projects records through desk-hub's Worker in Miniflare, sminos's stand-in told the locations, a restart with the hub away
  'test/endpoint/peer-rpc.local.test.ts', // Phase 3 A3: live host presence, RL10 peer-hello door, and end-to-end confidential peer-machine RL2 RPC through desk-hub's Worker in Miniflare
  'test/endpoint/session-move.local.test.ts', // the session transfer: three endpoints' policy caches and the hub's binding across a session's moves, through desk-hub's Worker in Miniflare
  'test/endpoint/session-move-messages.local.test.ts', // the session transfer's app part: a moved session's messages at both machines, through desk-hub's Worker in Miniflare with the store on
  'test/endpoint/session-move-sminos.local.test.ts', // the session transfer with real sminos daemons: run by hand with MAWS_SMINOS_TREE, skipped without it
  'test/endpoint/rl10/uplink.test.ts', // P5 O10: the log plane's uploads held at a stand-in hub's real socket and RL10's, a burst queued behind them
  'test/endpoint/rl10/held-read.test.ts', // P5 O10: a started endpoint's held events and revocations against a stand-in hub's real socket and RL10's
  'test/lane-a/remote.test.ts', // P5 O9 M9: remote lane A through main's RL2 link against a real endpoint (real sockets, the handshake's WebCrypto)
  'test/lane-b/remote.test.ts', // P5 O7 M2: remote lane B through main's RL2 link against a real endpoint (real sockets, the handshake's WebCrypto)
  'test/machines/remote-link.local.test.ts', // P5 O7 M1: the link over the hub's multiplex (desk-hub's Worker in Miniflare), a relay drop, the switch to direct
  'test/org/attempt.local.test.ts', // RW11 H3: enrollments broken off by the app, the machine, another administrator and their day, against desk-hub's Worker in Miniflare, a real signer and real endpoints
  'test/org/signer.local.test.ts', // P5 O8 M3: the app as the org's signer against desk-hub's Worker in Miniflare, revocations delivered over O7's link
  'test/org/org-page.local.test.ts', // P5 O8 M4: the Org page's people, devices and machines against desk-hub's Worker in Miniflare and real endpoints: a second member added, paired and removed, a machine enrolled, granted on and dropped, a delegation created through a fake gcloud, renewed and dropped
  'test/org/channel.local.test.ts', // P5 O8 M7: the project channel against desk-hub's Worker in Miniflare: machines' v2 events, a DX1 writer attested, words sent and read back, a real endpoint's and this Mac's to-human entries
  'test/org/policy.local.test.ts', // P5 O8 M6b: a session's reach against desk-hub's Worker in Miniflare: a real endpoint and a sminos stand-in executing the record acts, A's session made private and shared with B as Can message, B's rows from the hub then the channel, B's owners act refused
  'test/org/projects.local.test.ts', // the project registry's M10: a real endpoint's projects records through desk-hub's Worker in Miniflare and the app's feed
  'src/mawsd/process-endpoint.test.ts', // P5 O10 M10: the built mawsd and its endpoint as processes, enrolling against desk-hub's Worker in Miniflare
];
const TIMING_RENDERER_TESTS = [
  'src/renderer/src/App.test.tsx',
  'src/renderer/src/sessions/resource.test.tsx', // the whole tree mounted twice (gate offload, Decision Log 11)
];
// The app's React is compiled wherever it runs (electron.vite.config.ts, the apps' vite configs), so a suite that renders
// it runs once, under the React Compiler; the `renderer` and `artifacts-dom` projects hold the suites that render none.
const COMPILED_RENDERER_TESTS = compiledRendererSuites(__dirname, TIMING_RENDERER_TESTS);
// P3-B: the portable artifact layer's DOM suites (docs/doperpowers/plans/2026-10-12-p3-b-documents.md); P3-C M4 shares the
// project (the slide canvas, the deck editor).
const ARTIFACTS_DOM_TESTS = 'src/artifacts/**/*.dom.test.{ts,tsx}'; // the `.tsx` ones render React
// Their stylesheets read as text: the document editor's sheets and the app's tokens (the theme suite), and the deck,
// design, comment and dashboard-sheet sheets as `?raw` only (P3-F F3, the toolbar suite; P4-B1; the word cut M5), never injected into their DOM suites (the
// plain `import './chrome.css'` stays blank: the pattern is read against the id's query).
const ARTIFACTS_DOM_CSS = { include: [/\/document\/editor\/.+\.css/, /\/renderer\/src\/styles\/tokens\.css/, /\/(slides|design)\/editor\/.+\.css\?raw$/, /\/artifacts\/comments\/.+\.css\?raw$/, /\/dashboard\/editor\/.+\.css\?raw$/] };
// Every happy-dom project drops KaTeX's one quirks-mode advisory (happy-dom has no `document.compatMode`, so no doctype
// silences it); every other warning passes through.
const HAPPY_DOM_SETUP = ['test/support/artifacts-dom-setup.ts', 'test/support/renderer-machine-setup.ts', 'src/renderer/src/test-support/pointer-setup.ts', 'test/support/dom-settled-setup.ts']; // P5 O6 M2: the page's local machine; board 939: no pointer position carried between cases

// P4 Decision Log 4 (English throughout): the suites of the code that writes what the owner reads (the renderer, the
// artifacts, and main's and the host's display words in DISPLAY_NODE_TESTS) run under the owner's Korean system locale,
// so every age, date and time they expect in English is shown to be English whatever the machine's locale. Node's Intl
// default is read from LC_ALL, then LANG, when a worker starts, so it is set in the workers' environment; the rest of
// the node suites keep the machine's, their child processes (git, the shells) writing as they always have.
const OWNER_LOCALE = { LC_ALL: 'ko_KR.UTF-8', LANG: 'ko_KR.UTF-8' };
const DISPLAY_NODE_TESTS = ['src/shared/app/*.test.ts'];

// The happy-dom projects' pool: a worker that lives on, and in it a VM context of its own for each file, so a file still
// starts with its own window and modules (gate offload, Decision Log 169: with a process for each file, about half of
// these suites' time went to starting it and compiling the same modules again). What a context doesn't hold is put right
// in the environment. A compute-heavy case takes up to half as long again there, a global being looked up through the
// window, so a hang fails at 10 s rather than 5.
const DOM = { environment: resolve(__dirname, 'test/support/dom-environment.ts'), pool: 'vmForks' as const, testTimeout: 10_000 };
// The Vite environment vitest adds for such a pool, with its dependency optimizer off as vitest turns it off in the
// others: left on, each project scans every .html file in the repository for dependencies to bundle, and uses none.
const DOM_ENVIRONMENTS = { __vitest_vm__: { optimizeDeps: { noDiscovery: true, include: [] } } };
// Suites that can't run in a context, and so take a process each (`dom-forks`).
const FORKED_DOM_TESTS = ['src/artifacts/document/editor/nodes/mermaid.dom.test.ts']; // imports mermaid itself, whose `khroma` vitest's context linker resolves from the wrong directory

// A project under the React Compiler as electron-vite builds the app, over happy-dom (C8a; the `renderer-compiled`
// projects), each with its own plugin instance. One set of Babel options for them all: vitest's module cache keys a
// transform by the plugins' names, not their options, so a project with others would read these projects' transforms.
const compiled = (test: { name: string; include: string[]; exclude?: string[]; testTimeout?: number; hookTimeout?: number; css?: typeof ARTIFACTS_DOM_CSS }) => ({
  resolve: { alias: domAlias }, // U10a
  environments: DOM_ENVIRONMENTS,
  plugins: [react({ babel: { plugins: ['babel-plugin-react-compiler'] } }), resolutionKey()],
  test: { ...DOM, env: OWNER_LOCALE, setupFiles: [...HAPPY_DOM_SETUP, 'test/support/react-waits-setup.ts'], ...test },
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

// Two projects: shared, main, preload and the hosts run under Node; the renderer runs under happy-dom.
export default defineConfig({
  test: {
    ...(reporters ? { reporters } : {}),
    vmMemoryLimit: '800MB', // a `vmForks` worker whose heap passes it ends with its file: a closed context isn't all given back
    projects: [
      {
        resolve: { alias },
        plugins: [resolutionKey()],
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
      { resolve: { alias }, plugins: [resolutionKey()], test: { name: 'node-timing', environment: 'node', include: TIMING_NODE_TESTS, ...TIMING_TIMEOUTS } },
      { resolve: { alias }, plugins: [resolutionKey()], test: { name: 'node-display', environment: 'node', include: DISPLAY_NODE_TESTS, env: OWNER_LOCALE } }, // P4-W2L
      {
        resolve: { alias: domAlias }, // U10a
        environments: DOM_ENVIRONMENTS,
        plugins: [resolutionKey()],
        test: {
          name: 'renderer',
          ...DOM,
          include: ['src/renderer/**/*.test.{ts,tsx}', 'src/main/artifacts/*.dom.test.tsx'],
          exclude: [...configDefaults.exclude, RENDERER_NODE_TESTS, ...TIMING_RENDERER_TESTS, ...COMPILED_RENDERER_TESTS],
          setupFiles: HAPPY_DOM_SETUP,
          env: OWNER_LOCALE, // P4-W2L
        },
      },
      ...liveProjects, // C3
      // P3-A start: the portable artifact layer (src/artifacts/, docs/doperpowers/plans/2026-10-12-p3-a-store.md) under
      // Node; its code imports no Node or Electron module (eslint.config.js), so it runs here as it will in a renderer.
      // P3-B M6: `css` reads the editor's stylesheets as text, so the HTML export (run in main, tested here under Node)
      // inlines theme.css rather than the blank vitest gives a `.css?raw` import outside `css.include`.
      // P3-D M5: a design system's `document.css` is bundled as text (`?raw`); vitest empties unprocessed CSS, raw included.
      { resolve: { alias }, plugins: [resolutionKey()], test: { name: 'artifacts', environment: 'node', include: ['src/artifacts/**/*.test.ts'], exclude: [...configDefaults.exclude, ARTIFACTS_DOM_TESTS], env: OWNER_LOCALE /* P4-W2L */, css: { include: [/\/document\/editor\/.+\.css/, /\/design_system\/defaults\/.+\.css/ /* P3-D */] } } }, // P3-B: exclude, css
      // P3-A end
      // P3-B start: the document kind's suites that need a DOM (a real Tiptap editor: UniqueID through split and paste,
      // the editor, comments, history) run under happy-dom; its model, markdown and writer stay in `artifacts` (Node).
      // M3: the editor's stylesheets and the app's tokens are read as text by the theme suite (vitest blanks `.css`
      // imports, `?raw` included, outside `css.include`).
      {
        resolve: { alias },
        environments: DOM_ENVIRONMENTS,
        plugins: [resolutionKey()],
        // fix wave 1 of M4: the setup drops KaTeX's quirks-mode warning, happy-dom having no `document.compatMode`
        test: {
          name: 'artifacts-dom',
          ...DOM,
          include: ['src/artifacts/**/*.dom.test.ts'],
          exclude: [...configDefaults.exclude, ...FORKED_DOM_TESTS],
          setupFiles: HAPPY_DOM_SETUP,
          env: OWNER_LOCALE, // P4-W2L
          css: ARTIFACTS_DOM_CSS, // P3-F F3, P4-B1
        },
      },
      { resolve: { alias }, plugins: [resolutionKey()], test: { name: 'dom-forks', environment: 'happy-dom', include: FORKED_DOM_TESTS, setupFiles: HAPPY_DOM_SETUP, env: OWNER_LOCALE } },
      // P3-B end
      // C8a start: the renderer's component suites, under the React Compiler, as electron-vite builds the app, so a render
      // that reads mutable module state (the instance map, a tool's state, a module's cache) without selecting it is
      // caught in a test: every component and hook suite, `.ts` ones that render or call hooks included
      // (test/support/compiled-suites.ts). They ran a second time uncompiled until 2026-12-27, a build no one ships
      // (gate offload, Decision Log 169). The whole-app suites keep their timing budget in a project of their own.
      compiled({ name: 'renderer-compiled', include: [...COMPILED_RENDERER_TESTS, 'src/artifacts/design-system/**/*.test.tsx' /* P3-D M4 */], exclude: [...configDefaults.exclude, ...TIMING_RENDERER_TESTS] }),
      compiled({ name: 'renderer-compiled-timing', include: TIMING_RENDERER_TESTS, ...TIMING_TIMEOUTS }),
      // C8a end
      // P4 (the tracker's portable compiled-coverage row): the portable artifact layer's React suites (its `.tsx` DOM
      // suites; its `.ts` ones render no React) under the compiler, with artifacts-dom's sheets as text.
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
