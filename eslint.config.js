// CommonJS on purpose: package.json has no "type": "module" (main, preload and the hosts are CJS).
const { defineConfig } = require('eslint/config');
const js = require('@eslint/js');
const globals = require('globals');
const reactHooks = require('eslint-plugin-react-hooks');
const tseslint = require('typescript-eslint');
// P3-A start
const { builtinModules } = require('node:module');

// §4.10 of docs/doperpowers/plans/2026-10-12-p3-co-work.md: src/artifacts/ (the editors, the schema, the provider, the
// kinds' guides) runs in a renderer today and a web client in P4, so it imports no Electron and no Node module and
// never reaches for the preload's `window.maws`; the renderer adapts it through `ArtifactHost` (src/artifacts/host.ts).
const PORTABLE = 'src/artifacts/ is portable (§4.10): no Electron, no Node, no window.maws; reach the app through ArtifactHost (src/artifacts/host.ts).';
const NODE_MODULES = builtinModules.filter((name) => !name.startsWith('_'));
const PORTABLE_PATHS = ['electron', ...NODE_MODULES].map((name) => ({ name, message: PORTABLE }));
const PORTABLE_PATTERNS = [{ group: ['node:*'], message: PORTABLE }];
// esquery's regex literal cannot hold a `/`, so a subpath's slash is matched by `.`.
const PORTABLE_DYNAMIC = new RegExp(`^(?:node:.*|electron|${NODE_MODULES.map((name) => name.replace(/\//g, '.')).join('|')})$`);
// Decision Log 25: Yjs and its ProseMirror binding are called only from the binding module, so a re-pin edits one
// directory. `@y/protocols` (awareness) stays importable anywhere.
const YJS_PATTERNS = [
  {
    group: ['@y/y', '@y/y/*', '@y/prosemirror', '@y/prosemirror/*'],
    message: 'Yjs is called only through the binding module, src/artifacts/yjs/ (Decision Log 25): import from there, or add what you need to it.',
  },
];
// `no-restricted-imports` does not see `import()`; this does (`.` again stands for the slash).
const YJS_DYNAMIC = { selector: 'ImportExpression[source.value=/^@y.(?:y|prosemirror)(?:\\W.*)?$/]', message: YJS_PATTERNS[0].message };
const PORTABLE_DYNAMIC_SYNTAX = { selector: `ImportExpression[source.value=/${PORTABLE_DYNAMIC.source}/]`, message: PORTABLE };
// P3-A end
// Question sheet C3 start (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, §G): the sheet's components are
// the renderer half of the composite's X5, which C4's page and desk-web import as they stand, so they reach no Electron,
// no Node, no `window.maws`, and none of the app's IPC, stores, panel, sessions, lanes or tools: a consumer supplies all
// of that through a SheetHost (src/renderer/src/sheet/host.ts). Its files' one block of each rule, so it restates the
// renderer's Yjs, endpoint, composition and compiled-postfix rules.
const SHEET = 'src/renderer/src/sheet/ is the question sheet\'s portable half (C3 §G): no Electron, no Node, no window.maws, none of the app\'s IPC, stores, panel, session, lanes or tools; reach the app through SheetHost (src/renderer/src/sheet/host.ts).';
const SHEET_PATHS = ['electron', ...NODE_MODULES].map((name) => ({ name, message: SHEET }));
const SHEET_PATTERNS = [
  { group: ['node:*'], message: SHEET },
  { regex: '^(\\.\\./)+(ipc|stores|panel|session|lane-a|lane-b|tools)(/|$)', message: SHEET },
];
const SHEET_DYNAMIC = { selector: `ImportExpression[source.value=/${PORTABLE_DYNAMIC.source}/]`, message: SHEET };
// The app's own paths, as SHEET_PATTERNS's regex refuses them, for `import()` (`\W` stands for the slash, as above).
const SHEET_APP_DYNAMIC = { selector: 'ImportExpression[source.value=/^(?:\\.\\.\\W)+(?:ipc|stores|panel|session|lane-a|lane-b|tools)(?:\\W|$)/]', message: SHEET };
// Question sheet C3 end
// Task Board B2 start (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13): the board's components are
// imported as they stand by the page (B2), the app (B3) and the phone (B4), so they keep the sheet's boundary, and of
// the sheet they take what its index exports (`sheetLinkAction`), never a file behind it.
const TASK_BOARD = 'src/renderer/src/task-board/ is the Task Board\'s portable half (B2 §13): no Electron, no Node, no window.maws, none of the app\'s IPC, stores, panel, session, lanes or tools, and of the sheet only its index; reach the app through TaskBoardHost (src/renderer/src/task-board/host.ts).';
const TASK_BOARD_PATHS = ['electron', ...NODE_MODULES].map((name) => ({ name, message: TASK_BOARD }));
const TASK_BOARD_PATTERNS = [
  { group: ['node:*'], message: TASK_BOARD },
  { regex: '^(\\.\\./)+(ipc|stores|panel|session|lane-a|lane-b|tools)(/|$)', message: TASK_BOARD },
  { regex: '^(\\.\\./)+sheet/(?!index$)', message: TASK_BOARD },
];
const TASK_BOARD_DYNAMIC = { selector: `ImportExpression[source.value=/${PORTABLE_DYNAMIC.source}/]`, message: TASK_BOARD };
// The app's own paths and the sheet's files, as TASK_BOARD_PATTERNS refuses them, for `import()` (`\W` stands for the slash)
const TASK_BOARD_APP_DYNAMIC = { selector: 'ImportExpression[source.value=/^(?:\\.\\.\\W)+(?:(?:ipc|stores|panel|session|lane-a|lane-b|tools)(?:\\W|$)|sheet\\W(?!index$))/]', message: TASK_BOARD };
// Task Board B2 end
// Task Board B7 start (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, "Constraints", the neutral parts):
// the file and frame components and their shared modules are built for any surface, the board and the question sheet
// alike, so they keep the board's portable boundary and import nothing of the board's or the sheet's directories, by a
// static import or by `import()`, whatever the path's form (`../task-board/…`, `@shared/sheet/…`).
const NEUTRAL = 'The attached-file and sealed-frame parts (src/renderer/src/{attached-files,sealed-frame}/, src/shared/{attached-files,sealed-frame}/) are built for any surface (Task Board B7): nothing of the board or the question sheet, and in the renderer no Electron, no Node, no window.maws, none of the app\'s IPC, stores, panel, session, lanes or tools; take what a surface gives through the part\'s host interface.';
const NEUTRAL_PATHS = ['electron', ...NODE_MODULES].map((name) => ({ name, message: NEUTRAL }));
const NEUTRAL_OF_SURFACES = { regex: '(^|/)(task-board|task-board-app|sheet)(/|$)', message: NEUTRAL };
const NEUTRAL_PATTERNS = [{ group: ['node:*'], message: NEUTRAL }, { regex: '^(\\.\\./)+(ipc|stores|panel|session|lane-a|lane-b|tools)(/|$)', message: NEUTRAL }, NEUTRAL_OF_SURFACES];
const NEUTRAL_DYNAMIC = { selector: `ImportExpression[source.value=/${PORTABLE_DYNAMIC.source}/]`, message: NEUTRAL };
const NEUTRAL_SURFACE_DYNAMIC = { selector: 'ImportExpression[source.value=/(?:^|\\W)(?:task-board|task-board-app|sheet)(?:\\W|$)/]', message: NEUTRAL };
const NEUTRAL_APP_DYNAMIC = { selector: 'ImportExpression[source.value=/^(?:\\.\\.\\W)+(?:ipc|stores|panel|session|lane-a|lane-b|tools)(?:\\W|$)/]', message: NEUTRAL };
// Task Board B7 end
// P5 O1 M3 start (docs/doperpowers/plans/2026-10-27-p5-o1-seams.md, M3): the machine-bound services, the ones P5 moves
// to mawsd (survey §2 items 1-7 and 12), import no Electron (value, type or dynamic) and not main's open-external (an
// Electron effect): every client-only effect goes through the injected client port (OX4). P5 O3-C moved the spine and
// the checkouts into src/services/, under rule A below; what stays machine-bound under src/main/ is O4's and O5's (the
// library's files, connectors, delivery, the catalog, usage, the gateway), one file allowed with its reason.
const CLIENT_PORT = "A machine-bound service (P5 OX4) imports no Electron and not main's open-external: reach the person's screen through the injected ClientPort (src/shared/client/port.ts).";
const MACHINE_BOUND = ['src/main/{library,connectors,delivery,catalog,usage,gateway}/**/*.{ts,tsx}']; // P5 O6 M1: machine
const MACHINE_BOUND_TESTS = ['src/main/{library,connectors,delivery,catalog,usage,gateway}/**/*.test.{ts,tsx}'];
const MACHINE_BOUND_ALLOWED = [
  'src/main/connectors/legacy-custody.ts', // P5 O4 M2 (U7, D20): safeStorage, read once by the adoption of format 1 grants
];
// `.` stands for the slash, as above
const CLIENT_PORT_DYNAMIC = { selector: 'ImportExpression[source.value=/^(?:electron|.*.open-external)$/]', message: CLIENT_PORT };
// P5 O1 M3 end
// P5 O3-C start (docs/doperpowers/plans/2026-10-28-p5-o3-c-spine-library.md, Interfaces §E): the library, src/services/
// (the spine O3-D moves into mawsd and the checkouts O3-E moves), is composed by its roots from injected dependencies.
// Rule A: it imports nothing from main, mawsd, the renderer or the preload, nor Electron. Rule B: nothing under
// src/main/ but its root imports from it; staying code reads the spine through the view. Tests are exempt from rule B
// (a suite may drive both halves). P5 O15 M2 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, M2 "The absence
// checks"): the app composes none of the machine's services, so src/main/app.ts, the root, imports of the library only
// the command budgets its `machine` host applies, and nothing of the app (main, the preloads, the renderer) imports the
// services' composition: spine-root, the entry, checkouts-root. The bundle check (src/engine-host/bundle-guard.test.ts)
// holds the built graph to it, re-exports and all.
const SERVICES_BOUNDARY = {
  regex: '^(\\.\\./)+(main|mawsd|renderer|preload)(/|$)',
  message: 'The services library (src/services/, P5 O3-C rule A) imports nothing from main, mawsd, the renderer or the preload: it takes its commands, intercepts and events through the injected ServicesBus (@shared/spine/bus), and staying code reads it through SpineView (@shared/spine/view).',
};
const READ_THROUGH_VIEW = {
  regex: '^(\\.\\./)+services(/|$)',
  message: "Staying code reads the spine only through SpineView (@shared/spine/view; P5 O3-C rule B): nothing under src/main/ but main's root imports from src/services/.",
};
const ROOT_BUDGETS_ONLY = {
  regex: '^\\.\\./services/(?!command-budgets$)',
  message: "Main's root imports of the services library only ../services/command-budgets (P5 O3-C rule B; P5 O15 M2): the machine's services run in mawsd, never in the app.",
};
const SERVICE_COMPOSITION = {
  regex: '(?:^|/)services/(?:spine-root|entry|checkouts-root)(?:\\.ts)?$',
  message: "The app imports none of the services' composition (spine-root, the services entry, checkouts-root): the machine's services run in mawsd alone (P5 O15 M2).",
};
// P5 O3-C end
// P5 O10 start (docs/doperpowers/plans/2026-10-27-p5-o10-endpoint.md, Constraints, "The module"): the endpoint module is
// its own directory with one entry. Its machine key, grant ledger, policy and state code are reached by nothing outside
// it but through src/endpoint/index.ts; its own suites (test/endpoint/) are the module's and reach inside. It imports no
// Electron, O1's rule with no exception (its block below). M10: src/endpoint/presence.ts is its second entry, what mawsd
// reads before it loads the module (whether an enrollment is on disk, the unenrolled status, a read-only command's
// unenrolled answer), importing of it only the pure renderers the module answers with (answers.ts, status.ts).
const ENDPOINT = 'The endpoint module (src/endpoint/) is reached only through its entries, src/endpoint/index.ts and presence.ts (P5 O10): its key, policy and state code stay inside it.';
const ENDPOINT_PATTERNS = [{ regex: '(?:^|/)endpoint/(?!(?:index|presence)(?:\\.ts)?$)', message: ENDPOINT }];
// P5 O10 end
// P3-B start: schema parity (D4 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md). The document's ProseMirror
// schema is built in one module, src/artifacts/document/schema.ts, so the host's writer and every editor derive the same
// Yjs storage keys from it; a second `getSchema` or a mark or node created elsewhere is a second schema. The composer's
// Tiptap schema is a different one and keeps its own. Core's `no-restricted-syntax` is configured per block above (a
// later block's options replace an earlier one's), so this check runs the same rule under its own name and displaces
// none of theirs.
const { builtinRules } = require('eslint/use-at-your-own-risk');
const ONE_SCHEMA_MESSAGE =
  "The document schema is built only in src/artifacts/document/schema.ts (schema parity): import extensions() or schemaFor() from there, or add the node or mark to it.";
const ONE_SCHEMA = [
  { selector: "CallExpression[callee.name='getSchema']", message: ONE_SCHEMA_MESSAGE },
  { selector: "CallExpression[callee.type='MemberExpression'][callee.object.name=/^(?:Mark|Node)$/][callee.property.name='create']", message: ONE_SCHEMA_MESSAGE },
];
const mawsSchemaPlugin = { rules: { 'one-schema': builtinRules.get('no-restricted-syntax') } };
// P3-B end
// perf-under-load M3 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §6): every renderer listener of
// `session.eventBatch` declares what it wants through the client's `onSessionEvents`, so a batch nobody wants is dropped
// before validation. `MawsBridge.on` refuses the name by its type; this refuses it on any bridge, the preload's included.
const ONE_DELIVERY = [
  {
    selector: "CallExpression[callee.property.name='on'][arguments.0.value='session.eventBatch']",
    message: "Hear session.eventBatch through the client's onSessionEvents, declaring the session or event kinds the listener wants (perf-under-load M3, board 951).",
  },
];
const mawsIpcPlugin = { rules: { 'one-delivery': builtinRules.get('no-restricted-syntax') } };
// P4-W2L start: English throughout (P4 Decision Log 4). Every age, date and time MAWS shows is written by one module in
// one display locale, src/shared/app/date-format.ts; a date formatter built elsewhere, or a date's toLocaleDateString or
// toLocaleTimeString, writes the system's locale into English copy. The same core rule under its own name, as the
// one-schema check. A Date's toLocaleString is not told from a number's here; the module's header names it too.
const ONE_LOCALE_MESSAGE =
  'Ages, dates and times are written by @shared/app/date-format in its one display locale (P4 Decision Log 4): use its named shapes, or dateTimeFormat for a shape of your own.';
const ONE_LOCALE = [
  { selector: "NewExpression[callee.object.name='Intl'][callee.property.name=/^(?:DateTimeFormat|RelativeTimeFormat|DurationFormat)$/]", message: ONE_LOCALE_MESSAGE },
  { selector: "CallExpression[callee.object.name='Intl'][callee.property.name=/^(?:DateTimeFormat|RelativeTimeFormat|DurationFormat)$/]", message: ONE_LOCALE_MESSAGE },
  { selector: "CallExpression[callee.property.name=/^toLocale(?:Date|Time)String$/]", message: ONE_LOCALE_MESSAGE },
];
const mawsDatesPlugin = { rules: { 'one-locale': builtinRules.get('no-restricted-syntax') } };
// P4-W2L end
// UX wave U10a start (l6-artifacts-07 (a)): every Y.Doc MAWS makes comes from the constructors of
// src/artifacts/yjs/doc.ts, which cancel Yjs's post-apply formatting clean-up, a write nobody made. Inside the binding
// module, the only place `@y/y` is imported, a doc built elsewhere is refused; tests build Yjs's own for comparison, and
// so does one fixture, format-cleanup.fixture.ts (a doc as build F builds one). A fixture is test material, so product
// code under src/ imports none, so no fixture can carry another's names into the product: only tests and fixtures do.
// The same core rules under names of their own, as the one-schema check, so they displace no block's options.
const ONE_DOC_MESSAGE = 'A Y.Doc is made only by the constructors of src/artifacts/yjs/doc.ts (newDoc, newSuggestionDoc, newDocGcOff), so no doc writes after an apply (l6-artifacts-07 (a)).';
const ONE_DOC = [
  { selector: "NewExpression[callee.object.name='Y'][callee.property.name='Doc']", message: ONE_DOC_MESSAGE },
  { selector: "NewExpression[callee.name='Doc']", message: ONE_DOC_MESSAGE },
];
const FIXTURE_ONLY_MESSAGE = 'A *.fixture module is test material (format-cleanup.fixture.ts builds docs that run the post-apply clean-up, l6-artifacts-07 (a)): only tests and fixtures import one.';
const FIXTURE_MODULE = '\\.fixture(?:\\.tsx?)?$';
const FIXTURE_ONLY_IMPORTS = { patterns: [{ regex: FIXTURE_MODULE, message: FIXTURE_ONLY_MESSAGE }] };
const FIXTURE_ONLY_DYNAMIC = { selector: `ImportExpression[source.value=/${FIXTURE_MODULE}/]`, message: FIXTURE_ONLY_MESSAGE };
const mawsDocsPlugin = {
  rules: { 'one-doc': builtinRules.get('no-restricted-syntax'), 'fixture-imports': builtinRules.get('no-restricted-imports'), 'fixture-dynamic-imports': builtinRules.get('no-restricted-syntax') },
};
// UX wave U10a end
// What loads beneath the layout store takes nothing of it but types: `layout.ts` in a value cycle is handed out without
// `useLayout` to a module that arrives while it loads (src/renderer/src/stores/layout-stored.ts).
const BENEATH_LAYOUT = ['stores/{layout,layout-model,layout-read,layout-stored,side-scopes,spaces,spaces-stored}.ts', 'panel/surface-model.ts', 'app/shell-geometry.ts'].map((path) => `src/renderer/src/${path}`);
const BENEATH_LAYOUT_IMPORTS = {
  patterns: [{ regex: '(?:^\\.|/stores)/layout(?:-persist)?$', allowTypeImports: true, message: 'The layout store imports this module, so it takes only types from the store and nothing from its writing: a cycle hands out `layout.ts` half-loaded (src/renderer/src/stores/layout-stored.ts).' }],
};
const mawsLayoutPlugin = { rules: { beneath: builtinRules.get('no-restricted-imports') } };
// The desk's web app writes its times through the same module, and its counts too (formatCount, formatCompactCount), so
// there the rule also refuses every toLocaleString, a Date's or a number's, and every Intl.NumberFormat: in a browser
// each would write the browser's locale beside the desk's English (the tracker's desk-lane row, 2026-10-21).
const DESK_ONE_LOCALE_MESSAGE =
  "The desk's dates, times and counts are written by @shared/app/date-format in its one display locale (P4 Decision Log 4): formatCount or formatCompactCount for a count, a named shape or dateTimeFormat for a date.";
const DESK_ONE_LOCALE = [
  ...ONE_LOCALE,
  { selector: "CallExpression[callee.property.name='toLocaleString']", message: DESK_ONE_LOCALE_MESSAGE },
  { selector: "NewExpression[callee.object.name='Intl'][callee.property.name='NumberFormat']", message: DESK_ONE_LOCALE_MESSAGE },
  { selector: "CallExpression[callee.object.name='Intl'][callee.property.name='NumberFormat']", message: DESK_ONE_LOCALE_MESSAGE },
];
const DESK_WEB = 'apps/desk-web/src/ runs in a browser (the DC5 plan): no Node or Electron module.'; // DC5
const DESK_WEB_NO_PRELOAD = 'apps/desk-web/src/ runs in a browser with no MAWS preload: `window.maws` does not exist there (the desk composite, DC6).'; // DC6
const SHEET_PAGE = 'apps/sheet-page/src/ is the question sheet’s local page, in a browser beside the terminal (its C4 plan, §P): no Node or Electron module, no store of the app, nothing under its ipc/, and no `window.maws`, which does not exist there.'; // the question sheet's C4
// Fleet View FV1 (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; the composite's V6): Fleet Web's
// page runs on the origin where the owner's acts are signed, so every script it runs is a file of its own build. No
// text is written as HTML or run as code there; text an agent wrote goes to the frame host (worker/frames.ts, whose
// document.write is its one job, outside this glob).
const FLEET_WEB = 'apps/fleet-web/src/ is Fleet Web’s page, where the owner’s acts are signed (V6): no Node or Electron module, nothing of desk-web (lift what you need, with a line saying where from), no store of the app, nothing under its ipc/, and no `window.maws`.'; // Fleet View FV1
const FLEET_WEB_HTML = 'apps/fleet-web/src/ writes no string as HTML and runs none as code (V6): draw it as text or React elements, or hand it to the frame host (src/frames/).'; // Fleet View FV1
const FLEET_WEB_PROPERTIES = [
  { object: 'window', property: 'maws', message: FLEET_WEB },
  { object: 'globalThis', property: 'maws', message: FLEET_WEB },
  { object: 'document', property: 'write', message: FLEET_WEB_HTML },
  { object: 'document', property: 'writeln', message: FLEET_WEB_HTML },
  ...['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc', 'setHTMLUnsafe', 'createContextualFragment'].map((property) => ({ property, message: FLEET_WEB_HTML })),
  { object: 'window', property: 'eval', message: FLEET_WEB_HTML },
  { object: 'globalThis', property: 'eval', message: FLEET_WEB_HTML },
]; // Fleet View FV1
const FLEET_WEB_SW = 'apps/fleet-web/src/sw/ is the service worker, which runs its own bundle alone (V6): no importScripts and no import().'; // Fleet View FV1
const FLEET_WEB_SINKS = [
  { selector: "JSXAttribute[name.name=/^(dangerouslySetInnerHTML|srcDoc)$/]", message: FLEET_WEB_HTML },
  { selector: "Property[key.name='dangerouslySetInnerHTML']", message: FLEET_WEB_HTML },
  { selector: "CallExpression[callee.name='eval']", message: FLEET_WEB_HTML },
  { selector: "NewExpression[callee.name='Function'], CallExpression[callee.name='Function']", message: FLEET_WEB_HTML },
]; // Fleet View FV1
const DESK_PROTOCOL = 'apps/desk-hub/src/protocol/ is runtime-neutral (the DC3 plan, Constraints): WebCrypto and plain TypeScript, no Workers, Node, or DOM API.'; // DC3
// L154 (P2-F W-V): code built under the React Compiler (the renderer; the desk's web app) never reads a postfix ++/--.
const COMPILED_POSTFIX = {
  selector: 'UpdateExpression[prefix=false]:not(ExpressionStatement > UpdateExpression):not(ForStatement > UpdateExpression.update):not(ForStatement > SequenceExpression.update > UpdateExpression)',
  message: 'A postfix ++/-- whose value is read can compile to the prefix form under the React Compiler (L154): save the value you need first (const old = n), then increment or decrement as its own statement (n++).',
};

module.exports = defineConfig(
  // electron-vite bundles its config to electron.vite.config.<ms>.mjs beside it for the moment it loads it; the gate's
  // static job lints while it builds, and a file listed then gone failed the lint (ENOENT, run 39599150487).
  { ignores: ['.doperpowers/', 'out/', 'dist/', 'node_modules/', 'mockups/', 'research/', 'spikes/', 'plugins/', 'test-results/', 'playwright-report/', '.claude/', 'apps/*/dist/', 'apps/*/.wrangler/', 'electron.vite.config.*.mjs', 'apps/org-protocol/test-support/older/', 'test/fixtures/sheet/set/', 'test/fixtures/task-board/set/'] }, // DC3: the desk apps' build and wrangler state
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    ...reactHooks.configs.flat.recommended,
  },
  // P3-A start: `no-restricted-syntax`'s options are replaced per block too, so the blocks below that set it for parts of
  // src/ repeat YJS_DYNAMIC; this one covers the rest of src/ outside src/artifacts/.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/artifacts/**'],
    rules: { 'no-restricted-syntax': ['error', YJS_DYNAMIC] },
  },
  // P3-A end
  // P2-F W-V (L154): the React Compiler turned a used postfix `spans[kind]++` into a prefix increment (P2-C, 26ef4b47),
  // so the built app read ordinal + 1 while every uncompiled test passed. In renderer code a postfix `++`/`--` stands
  // only as a statement or a for loop's update, where its value is never read.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        COMPILED_POSTFIX,
        YJS_DYNAMIC, // P3-A
      ],
    },
  },
  // E4b start: the Chrome import logs only through its typed logger (E4b Design §16), so nothing logs a value.
  {
    files: ['src/main/browser/import/**/*.{ts,tsx}'],
    ignores: ['src/main/browser/import/log.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[object.name='console']", message: 'Log through importLog in src/main/browser/import/log.ts: nothing under the import logs a value.' },
        YJS_DYNAMIC, // P3-A
      ],
    },
  },
  // E4b end
  // P3-A start: one `no-restricted-imports` per file (a later block's options replace an earlier one's), so the three
  // blocks below partition src/ by what each part may not import.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/artifacts/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [...YJS_PATTERNS, ...ENDPOINT_PATTERNS] }] }, // P5 O10: ENDPOINT_PATTERNS
  },
  // P5 O3-C: rule B over the client, its root and suites aside; the machine-bound block below restates it.
  {
    files: ['src/main/**/*.{ts,tsx}'],
    ignores: ['src/main/**/*.test.{ts,tsx}', 'src/main/app.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [...YJS_PATTERNS, ...ENDPOINT_PATTERNS, READ_THROUGH_VIEW] }] },
  },
  // P5 O3-C (M4): rule B over main's root (P5 O5: the root is app.ts, the entry index.ts imports nothing of the library),
  // narrowed by P5 O15 M2 to the command budgets
  {
    files: ['src/main/app.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [...YJS_PATTERNS, ...ENDPOINT_PATTERNS, ROOT_BUDGETS_ONLY] }] },
  },
  // P5 O15 M2: the preloads and the renderer import none of the services' composition either
  {
    files: ['src/preload/**/*.{ts,tsx}', 'src/renderer/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [...YJS_PATTERNS, ...ENDPOINT_PATTERNS, SERVICE_COMPOSITION] }] },
  },
  // Question sheet C3: the sheet's boundary (SHEET, above), its suites and test support included, which desk-web imports too
  {
    files: ['src/renderer/src/sheet/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: SHEET_PATHS, patterns: [...SHEET_PATTERNS, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS, SERVICE_COMPOSITION] }],
      'no-restricted-syntax': ['error', SHEET_DYNAMIC, SHEET_APP_DYNAMIC, COMPILED_POSTFIX, YJS_DYNAMIC],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'maws', message: SHEET },
        { object: 'globalThis', property: 'maws', message: SHEET },
      ],
    },
  },
  // Task Board B2: the board's components' boundary (TASK_BOARD, above), their suites and test support included
  {
    files: ['src/renderer/src/task-board/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: TASK_BOARD_PATHS, patterns: [...TASK_BOARD_PATTERNS, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS, SERVICE_COMPOSITION] }],
      'no-restricted-syntax': ['error', TASK_BOARD_DYNAMIC, TASK_BOARD_APP_DYNAMIC, COMPILED_POSTFIX, YJS_DYNAMIC],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'maws', message: TASK_BOARD },
        { object: 'globalThis', property: 'maws', message: TASK_BOARD },
      ],
    },
  },
  // Task Board B7: the neutral parts' boundary (NEUTRAL, above), their suites included
  {
    files: ['src/renderer/src/attached-files/**/*.{ts,tsx}', 'src/renderer/src/sealed-frame/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: NEUTRAL_PATHS, patterns: [...NEUTRAL_PATTERNS, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS, SERVICE_COMPOSITION] }],
      'no-restricted-syntax': ['error', NEUTRAL_DYNAMIC, NEUTRAL_SURFACE_DYNAMIC, NEUTRAL_APP_DYNAMIC, COMPILED_POSTFIX, YJS_DYNAMIC],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'maws', message: NEUTRAL },
        { object: 'globalThis', property: 'maws', message: NEUTRAL },
      ],
    },
  },
  {
    files: ['src/shared/attached-files/**/*.ts', 'src/shared/sealed-frame/**/*.ts', 'src/shared/store-host/**/*.ts'], // the hosted store's H7: the store host's neutral part, likewise
    rules: {
      'no-restricted-imports': ['error', { patterns: [NEUTRAL_OF_SURFACES, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS] }],
      'no-restricted-syntax': ['error', NEUTRAL_SURFACE_DYNAMIC, YJS_DYNAMIC],
    },
  },
  {
    files: ['src/artifacts/**/*.{ts,tsx}'],
    ignores: ['src/artifacts/yjs/**'],
    rules: { 'no-restricted-imports': ['error', { paths: PORTABLE_PATHS, patterns: [...PORTABLE_PATTERNS, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS] }] }, // P5 O10: ENDPOINT_PATTERNS
  },
  {
    files: ['src/artifacts/yjs/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { paths: PORTABLE_PATHS, patterns: [...PORTABLE_PATTERNS, ...ENDPOINT_PATTERNS] }] }, // P5 O10: ENDPOINT_PATTERNS
  },
  {
    files: ['src/artifacts/**/*.{ts,tsx}'],
    ignores: ['src/artifacts/yjs/**'],
    rules: { 'no-restricted-syntax': ['error', PORTABLE_DYNAMIC_SYNTAX, YJS_DYNAMIC] },
  },
  {
    files: ['src/artifacts/yjs/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', PORTABLE_DYNAMIC_SYNTAX] },
  },
  {
    files: ['src/artifacts/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'maws', message: PORTABLE },
        { object: 'globalThis', property: 'maws', message: PORTABLE },
      ],
      'no-restricted-globals': ['error', ...['process', 'Buffer', 'global', '__dirname', '__filename'].map((name) => ({ name, message: PORTABLE }))],
    },
  },
  // P3-A end
  // P5 O1 M3: the no-Electron rule over the machine-bound services (above). This is those files' one block of each rule,
  // so it restates src/'s Yjs rules, and rule B (P5 O3-C) but for their suites.
  {
    files: MACHINE_BOUND,
    ignores: [...MACHINE_BOUND_ALLOWED, ...MACHINE_BOUND_TESTS],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'electron', message: CLIENT_PORT }], patterns: [{ group: ['**/open-external'], message: CLIENT_PORT }, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS, READ_THROUGH_VIEW] }], // P5 O10: ENDPOINT_PATTERNS
      'no-restricted-syntax': ['error', CLIENT_PORT_DYNAMIC, YJS_DYNAMIC],
    },
  },
  {
    files: MACHINE_BOUND_TESTS,
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'electron', message: CLIENT_PORT }], patterns: [{ group: ['**/open-external'], message: CLIENT_PORT }, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS] }],
      'no-restricted-syntax': ['error', CLIENT_PORT_DYNAMIC, YJS_DYNAMIC],
    },
  },
  // P5 O3-C: rule A (above) over the library, with O1's no-Electron rule and no exception; its files' one block of each
  // rule, so it restates src/'s Yjs and endpoint rules.
  {
    files: ['src/services/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'electron', message: CLIENT_PORT }], patterns: [{ group: ['**/open-external'], message: CLIENT_PORT }, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS, SERVICES_BOUNDARY] }],
      'no-restricted-syntax': ['error', CLIENT_PORT_DYNAMIC, YJS_DYNAMIC],
    },
  },
  // P5 O10 start: the endpoint module imports no Electron, O1's rule with no exception; its files' one block of each
  // rule, so it restates src/'s Yjs rules, and leaves out ENDPOINT_PATTERNS, which its own files are free of.
  {
    files: ['src/endpoint/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'electron', message: CLIENT_PORT }], patterns: [{ group: ['**/open-external'], message: CLIENT_PORT }, ...YJS_PATTERNS] }],
      'no-restricted-syntax': ['error', CLIENT_PORT_DYNAMIC, YJS_DYNAMIC],
    },
  },
  // P5 O2 M5: `mawsd` runs as plain Node where no Electron is installed, O1's rule with no exception; its files' one
  // block of each rule, so it restates src/'s Yjs and endpoint rules (it reaches the endpoint module through its entry).
  {
    files: ['src/mawsd/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'electron', message: CLIENT_PORT }], patterns: [{ group: ['**/open-external'], message: CLIENT_PORT }, ...YJS_PATTERNS, ...ENDPOINT_PATTERNS] }],
      'no-restricted-syntax': ['error', CLIENT_PORT_DYNAMIC, YJS_DYNAMIC],
    },
  },
  // P5 O10 M10: the built mawsd's endpoint scene is proved with the endpoint's own harness (its hub, carriers, org
  // fixtures and fake sminos), which reach inside the module, so it leaves out ENDPOINT_PATTERNS as the module's own
  // suites do; the rest of mawsd's block stands. Only the suite: mawsd's code reaches the module through its entry.
  {
    files: ['src/mawsd/process-endpoint.test.ts', 'src/mawsd/sheet-quiet.test.ts', 'src/mawsd/store-quiet.test.ts'], // the question sheet's C6.3: the count's real notifier and source over mawsd's seam; the hosted store's H2: its engine over mawsd's seam
    rules: { 'no-restricted-imports': ['error', { paths: [{ name: 'electron', message: CLIENT_PORT }], patterns: [{ group: ['**/open-external'], message: CLIENT_PORT }, ...YJS_PATTERNS] }] },
  },
  // Outside src/: the suites (but the module's own) and the e2e specs reach the module through its entry too.
  {
    files: ['test/**/*.{ts,tsx}', 'e2e/**/*.ts'],
    ignores: ['test/endpoint/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ENDPOINT_PATTERNS }] },
  },
  // P5 O7 M1 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Proves"): the app's RL2 link is proved against
  // the endpoint's own harness (test/endpoint/sub-harness.ts, its org fixtures) and pins its timing to the endpoint's
  // constants, so its suites reach inside the module as the module's own suites do. Only suites: the link's code doesn't.
  {
    files: ['src/main/machines/remote/*.test.ts', 'src/main/org/*.test.ts', 'src/main/keep/*.test.ts' /* RW6: whose what is kept is, over an org's signed state */, 'src/main/upkeep/run.fake.ts' /* RW11 H5: who may update another machine, over the same */],
    rules: { 'no-restricted-imports': ['error', { patterns: YJS_PATTERNS }] },
  },
  {
    // P5 O8 M1: the org session's suites, against the same hub and endpoint harness; P5 O9 M9 and O7 M2: remote lane A's
    // and lane B's suites, through the same link against the same harness
    files: ['test/machines/**/*.ts', 'test/org/**/*.ts', 'test/lane-a/**/*.ts', 'test/lane-b/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  // P5 O10 end
  // P3-B start: the one-schema rule (above).
  {
    files: ['src/**/*.{ts,tsx}'],
    // P3-C (at the merge of B): the deck's slide-text schema, Claude's inline set and no wider, is the slides' one schema
    // module, as the composer's is its own
    ignores: ['src/artifacts/document/schema.ts', 'src/renderer/src/composer/**', 'src/artifacts/slides/editor/text-schema.ts'],
    plugins: { 'maws-schema': mawsSchemaPlugin },
    rules: { 'maws-schema/one-schema': ['error', ...ONE_SCHEMA] },
  },
  // P3-B end
  // perf-under-load M3: the one-delivery rule (above); the client holds the one subscription, and tests fake the bridge.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: ['src/renderer/src/ipc/client.ts', 'src/**/*.test.{ts,tsx}', 'src/renderer/src/test-support/**'],
    plugins: { 'maws-ipc': mawsIpcPlugin },
    rules: { 'maws-ipc/one-delivery': ['error', ...ONE_DELIVERY] },
  },
  // P4-W2L start: the one-locale rule (above); tests build their own English oracles.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/shared/app/date-format.ts', 'src/**/*.test.{ts,tsx}', 'src/renderer/src/test-support/**'],
    plugins: { 'maws-dates': mawsDatesPlugin },
    rules: { 'maws-dates/one-locale': ['error', ...ONE_LOCALE] },
  },
  // P4-W2L end
  // UX wave U10a start: the one-doc rule (above).
  {
    files: ['src/artifacts/yjs/**/*.{ts,tsx}'],
    ignores: ['src/artifacts/yjs/doc.ts', 'src/artifacts/yjs/format-cleanup.fixture.ts', 'src/**/*.test.{ts,tsx}'],
    plugins: { 'maws-docs': mawsDocsPlugin },
    rules: { 'maws-docs/one-doc': ['error', ...ONE_DOC] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/*.fixture.{ts,tsx}'],
    plugins: { 'maws-docs': mawsDocsPlugin },
    rules: { 'maws-docs/fixture-imports': ['error', FIXTURE_ONLY_IMPORTS], 'maws-docs/fixture-dynamic-imports': ['error', FIXTURE_ONLY_DYNAMIC] },
  },
  // UX wave U10a end
  { files: BENEATH_LAYOUT, plugins: { 'maws-layout': mawsLayoutPlugin }, rules: { 'maws-layout/beneath': ['error', BENEATH_LAYOUT_IMPORTS] } },
  // DC3 start: the desk hub's protocol module (apps/desk-hub/src/protocol/) is imported by the Worker, the web app, and
  // the fake machine as it stands, so it imports no runtime's module; apps/desk-hub/tsconfig.protocol.json holds its
  // globals to WebCrypto, text encoding, and URL.
  {
    files: ['apps/desk-hub/src/protocol/**/*.ts', 'apps/org-protocol/src/**/*.ts', 'apps/org-protocol/vectors/{index,replay,replay-channel,scenario,scenario-remote}.ts'], // P5-O11 M1: the protocol package; P5-O10 M1: its RL2 vectors
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', ...NODE_MODULES].map((name) => ({ name, message: DESK_PROTOCOL })),
          patterns: [{ group: ['node:*', 'cloudflare:*'], message: DESK_PROTOCOL }],
        },
      ],
    },
  },
  // DC3 end
  // DC5 start: the desk's web app (apps/desk-web) runs in a browser: browser globals and React's hook rules in src/, no
  // Node or Electron module there (its double, configs, and browser suites under Node are outside src/).
  {
    files: ['apps/desk-web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    ...reactHooks.configs.flat.recommended,
  },
  // The desk builds under the React Compiler as the renderer does (vite.config.ts), so the renderer's L154 rule holds here.
  { files: ['apps/desk-web/src/**/*.{ts,tsx}'], rules: { 'no-restricted-syntax': ['error', COMPILED_POSTFIX] } },
  {
    files: ['apps/desk-web/src/**/*.{ts,tsx}'],
    ignores: ['apps/desk-web/src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', ...NODE_MODULES].map((name) => ({ name, message: DESK_WEB })),
          patterns: [{ group: ['node:*'], message: DESK_WEB }],
        },
      ],
    },
  },
  { files: ['apps/desk-web/{test,e2e}/**/*.ts', 'apps/desk-web/*.config.ts', 'apps/desk-web/scripts/**/*.mjs'], languageOptions: { globals: globals.node } },
  // DC5 end
  // The one-locale rule over the desk's web app (DESK_ONE_LOCALE, above); its suites build their own English oracles.
  {
    files: ['apps/desk-web/src/**/*.{ts,tsx}'],
    ignores: ['apps/desk-web/src/**/*.test.{ts,tsx}'],
    plugins: { 'maws-dates': mawsDatesPlugin },
    rules: { 'maws-dates/one-locale': ['error', ...DESK_ONE_LOCALE] },
  },
  // DC6 start: the browser has no MAWS preload, so nothing under apps/desk-web/src/ reaches for its bridge; MAWS's own
  // sources (src/) are outside this glob and keep theirs.
  {
    files: ['apps/desk-web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'maws', message: DESK_WEB_NO_PRELOAD },
        { object: 'globalThis', property: 'maws', message: DESK_WEB_NO_PRELOAD },
      ],
    },
  },
  // DC6 end
  // The question sheet's C4 start: the local page (apps/sheet-page) runs in a browser, as desk-web does, built under the
  // React Compiler; it draws MAWS's renderer modules but reaches no store of the app and nothing of its bridge (§P).
  {
    files: ['apps/sheet-page/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    ...reactHooks.configs.flat.recommended,
  },
  { files: ['apps/sheet-page/src/**/*.{ts,tsx}'], rules: { 'no-restricted-syntax': ['error', COMPILED_POSTFIX] } },
  {
    files: ['apps/sheet-page/src/**/*.{ts,tsx}'],
    ignores: ['apps/sheet-page/src/**/*.test.{ts,tsx}'],
    plugins: { 'maws-dates': mawsDatesPlugin },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', ...NODE_MODULES].map((name) => ({ name, message: SHEET_PAGE })),
          patterns: [{ group: ['node:*', '**/renderer/src/stores/*', '**/renderer/src/ipc/*'], message: SHEET_PAGE }],
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'maws', message: SHEET_PAGE },
        { object: 'globalThis', property: 'maws', message: SHEET_PAGE },
      ],
      'maws-dates/one-locale': ['error', ...DESK_ONE_LOCALE],
    },
  },
  { files: ['apps/sheet-page/e2e/**/*.{ts,mjs}', 'apps/sheet-page/*.config.ts'], languageOptions: { globals: globals.node } },
  // The question sheet's C4 end
  // Fleet View FV1 start: Fleet Web's page (apps/fleet-web/src) runs in a browser built under the React Compiler, as
  // sheet-page's does, with the rule of what its origin may run on top (FLEET_WEB, FLEET_WEB_HTML, above).
  {
    files: ['apps/fleet-web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    ...reactHooks.configs.flat.recommended,
  },
  { files: ['apps/fleet-web/src/**/*.{ts,tsx}'], rules: { 'no-restricted-syntax': ['error', COMPILED_POSTFIX] } },
  {
    files: ['apps/fleet-web/src/**/*.{ts,tsx}'],
    ignores: ['apps/fleet-web/src/**/*.test.{ts,tsx}'],
    plugins: { 'maws-dates': mawsDatesPlugin },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', 'desk-web', ...NODE_MODULES].map((name) => ({ name, message: FLEET_WEB })),
          patterns: [{ group: ['node:*', '**/desk-web/**', 'desk-web/*', '**/renderer/src/stores/*', '**/renderer/src/ipc/*'], message: FLEET_WEB }],
        },
      ],
      'no-restricted-properties': ['error', ...FLEET_WEB_PROPERTIES],
      'no-restricted-syntax': ['error', COMPILED_POSTFIX, ...FLEET_WEB_SINKS],
      'maws-dates/one-locale': ['error', ...DESK_ONE_LOCALE],
    },
  },
  // The service worker runs only its own bundle (apps/fleet-web/sw-bundle.config.ts, which its build also checks): its
  // sources load no script at run time.
  {
    files: ['apps/fleet-web/src/sw/**/*.ts'],
    ignores: ['apps/fleet-web/src/sw/**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', { name: 'importScripts', message: FLEET_WEB_SW }],
      'no-restricted-properties': ['error', ...FLEET_WEB_PROPERTIES, { object: 'self', property: 'importScripts', message: FLEET_WEB_SW }, { object: 'globalThis', property: 'importScripts', message: FLEET_WEB_SW }],
      'no-restricted-syntax': ['error', COMPILED_POSTFIX, ...FLEET_WEB_SINKS, { selector: 'ImportExpression', message: FLEET_WEB_SW }],
    },
  },
  { files: ['apps/fleet-web/{test,e2e,deploy}/**/*.ts', 'apps/fleet-web/*.config.ts', 'apps/fleet-web/scripts/**/*.mjs'], languageOptions: { globals: globals.node } },
  // The suites' fixture scripts are plain browser scripts, not CommonJS.
  { files: ['apps/fleet-web/test/fixtures/**/*.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker } } },
  // Fleet View FV1 end
);
