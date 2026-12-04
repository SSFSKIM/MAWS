// P5 O5 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §E): main's entry, out/main/index.js (package.json's
// `main`). It runs the bootstrap every mode of the binary shares, then loads the mode's root by a deferred import: the
// app's composition (./app, out/main/app.js), or with `--render-host <profile>` (M3) the render host's root
// (src/render-host/root.ts, a chunk of this build that nothing of the app's loads), which `mawsd` starts windowless to
// render. ESM imports hoist, so a branch inside one module could not run before the app's imports evaluate: the
// bootstrap's own imports are kept to what it calls, none of which opens a window, touches the profile or loads a host's
// native module.
import { writeSync } from 'node:fs';
import { app, webContents } from 'electron';
import { guardStdio } from './stdio-guard'; // cua board #97
import { appendStartupSwitches, disableChromiumFeatures, setBlinkSettings, STARTUP_BLINK_SETTINGS, STARTUP_DISABLED_FEATURES, STARTUP_SWITCHES } from './chromium-features'; // P3-F1 fix 3; ticket 662; the Task Board's B7
import { registerStoreSchemes } from '../render/scheme'; // P5 O5 M2: the scheme's Electron half
import { appProcesses, extensionPids, lineField, startLoadProbe } from '@shared/perf/load-probe'; // perf-under-load M0

// cua board #97: before any log line, so a launcher's closed pipe or terminal never turns a console call into a crash.
guardStdio([process.stdout, process.stderr]);
// Socket peer authentication (cua spec 2026-10-09-maws-socket-peer-auth-design.md, Decision Log 2026-10-10): without a
// listener, a same-user SIGUSR1 opens a Node inspector on 127.0.0.1:9229 whose code runs inside main, a route around the
// cua socket's peer check. A listener of its own keeps Node from starting one; `--inspect` still works (the e2e harness).
process.on('SIGUSR1', () => {});

// A fresh profile for the end-to-end smoke (and anyone else who wants one); must be set before the app is ready.
if (process.env.MAWS_USER_DATA) app.setPath('userData', process.env.MAWS_USER_DATA);
// The smoke runs unattended, so nothing may wait on a person: Chromium keeps its storage key in a mock keychain
// instead of asking the login keychain, whose access prompt an unsigned or re-signed build can raise.
if (process.env.MAWS_E2E) app.commandLine.appendSwitch('use-mock-keychain');
// P3-F1 fix 3: no mDNS responder on *:5353 when a frame gathers ICE candidates (see chromium-features.ts); one merged switch.
disableChromiumFeatures(app.commandLine, STARTUP_DISABLED_FEATURES);
// Ticket 662: Blink's DNS prefetching off for every renderer, so no page can send a name out in a prefetch (see
// chromium-features.ts, whose setBlinkSettings is the switch's one writer).
setBlinkSettings(app.commandLine, STARTUP_BLINK_SETTINGS);
// The Task Board's B7: QUIC off, so no page's WebTransport session sends a packet (see chromium-features.ts).
appendStartupSwitches(app.commandLine, STARTUP_SWITCHES);
// E2: the store's scheme is privileged before the app is ready (protocol.registerSchemesAsPrivileged); P3-A M7: the
// artifact store's; P3-L M6b: the deliverable store's no more
registerStoreSchemes();

// The render host's exit when it fails (src/render-host/host.ts's EXIT_FAILED, which index.test.ts holds this to): named
// here, not imported, so the entry loads nothing of the render host's graph before its root.
const RENDER_HOST_FAILED = 70;

// The root loads in this script's own turn, before Electron's `ready`. The app's root that throws while loading fails as
// it did when its code was this file's: an uncaught exception, never a quietly rejected promise. The render host's may
// not: Electron answers an uncaught exception in main with a modal dialog, which in a windowless process holds it (and,
// before `ready`, Chromium's start) with nothing said. A root chunk that is missing or throws while it loads, before the
// root's own failure handling exists (src/render-host/root.ts's `fatal`), is written to stderr synchronously and ends
// the process as that handling would.
// The render host is told this entry's directory, where mawsd.js is (its build id): its root is a chunk under chunks/,
// where `__dirname` names another directory, and neither `require.main` nor argv names the entry under every launcher.
const rendering = process.argv.includes('--render-host');
// perf-under-load M0 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §A): main's probe, nothing
// unless switched on; its line adds the app's processes. The render host starts its own in its root.
if (!rendering) {
  startLoadProbe('main', { profileDir: app.getPath('userData') });
  lineField('app', () => (app.isReady() ? appProcesses(app.getAppMetrics(), extensionPids(webContents.getAllWebContents())) : undefined)); // M17: extension processes marked
}
const root = rendering ? import('../render-host/root').then(({ runRenderHost }) => runRenderHost(__dirname)) : import('./app');
root.catch((error: unknown) => {
  if (rendering) {
    writeSync(2, `[render-host] failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    app.exit(RENDER_HOST_FAILED);
    return;
  }
  setImmediate(() => {
    throw error;
  });
});
