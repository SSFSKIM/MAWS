import { mkdirSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, session } from 'electron';
import type { WindowState } from '@shared/ipc/schema/layout';
import { buildCsp } from './csp';
import { appWindows, registerAppWindow } from './windows'; // E2
import { recordImeTrace } from './ime-trace'; // P2-F S ime-trace, temporary
import { forwardPageLog } from './page-log'; // the local read again (2026-12-02)
import { showAppWindow } from './window-show';
// E2 start
import { attributeConsole, guardFrames, guardWindowNavigation, isCspExempt } from '../render/policies';
import { emit } from './ipc/events';
// E2 end
import type { ResolvedTheme } from './client/settings-store'; // P5 O3-A: the client half's
import { localMachineArgument } from '@shared/machine/page-argument'; // P5 O6 M2
import { localMachine } from './machine/local'; // P5 O6 M2
import { openAt, trafficLightsAt } from './zoom'; // UX wave U6b-5b

// Each theme's `--bg` (X7), so the window's first frame and any area the page has not painted match the page.
export const THEME_BACKGROUND: Record<ResolvedTheme, string> = { light: '#fdfcf9', dark: '#20201f' };

// electron-vite sets ELECTRON_RENDERER_URL under `electron-vite dev`; a build loads the page from disk.
const devServerUrl = process.env.ELECTRON_RENDERER_URL ?? null;
const rendererFile = join(__dirname, '../renderer/index.html');

// What the app window loads; the IPC router accepts invokes only from a top frame at this URL's origin.
export const appUrl = devServerUrl ?? pathToFileURL(rendererFile).href;

// C6: under MAWS_HARNESS=1 the window loads the development harness (harness.html, same origin) instead of the app.
const harness = process.env.MAWS_HARNESS === '1';
const pageFile = harness ? join(__dirname, '../renderer/harness.html') : rendererFile;
const pageUrl = devServerUrl && harness ? new URL('harness.html', devServerUrl).href : devServerUrl;
// end C6

// C9 block begin: the fixed directories of the harness's fake sessions (Interfaces *Harness*), created here because
// the sandboxed page cannot. (The harness needed no CSP additions once ghostty-web was discarded at the M1 verdict.)
export const HARNESS_SESSION_DIRS = ['/tmp/maws-harness/a', '/tmp/maws-harness/b'] as const;
export function prepareHarness(): void {
  for (const dir of HARNESS_SESSION_DIRS) mkdirSync(dir, { recursive: true });
}
// C9 block end

export function installContentSecurityPolicy(): void {
  if (devServerUrl && __MAWS_DEV_CSP_NONCE__ === null) {
    throw new Error('ELECTRON_RENDERER_URL is set but main was built without the dev CSP nonce');
  }
  const csp = buildCsp(devServerUrl ? { nonce: __MAWS_DEV_CSP_NONCE__!, devServerUrl } : null);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (isCspExempt(details.url)) return callback({}); // E2: a store frame's answer carries its own policy (Design §3)
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
  });
}

// ---- C5: window chrome and restored placement ---------------------------------------------------------------------
// The toolbar is the title bar (C5 execution document, "Window state"): the traffic lights are centred in its 44 px
// (`--toolbar-h`), and the window opens where it was left (`window-state.ts` validates the saved bounds against the
// displays before they get here). Maximized is applied just before the first show, so the window never flashes small.
// UX wave U6b-5b (placement 5): the toolbar is 44 CSS pixels, so the lights' place follows the window's zoom
// (`trafficLightsAt`, { x: 16, y: 15 } at 100 %), here at the window's making and in `layout.zoom` after.

function placementOptions(placement: WindowState | null) {
  if (!placement) return {};
  return { ...placement.bounds, fullscreen: placement.fullscreen };
}
// ---- end C5 -----------------------------------------------------------------------------------------------------------

// A window for a developer: any build not packaged, and the end-to-end harness's. A packaged app offers no
// `DEVELOPER_ACTIONS` (its menu here, its page by the address).
export const isDeveloperApp = (): boolean => !app.isPackaged || process.env.MAWS_E2E === '1';

export function createWindow(theme: ResolvedTheme, placement: WindowState | null = null): BrowserWindow {
  // UX wave U6b-5b (P7; M1's rows c, f): the page's zoom is its own (isolated), at the stored factor from its first show
  const zoom = openAt();
  const win = new BrowserWindow({
    title: 'MAWS',
    width: 1440,
    height: 900,
    minWidth: 600,
    minHeight: 600,
    show: false,
    backgroundColor: THEME_BACKGROUND[theme],
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: trafficLightsAt(zoom.zoomFactor), // C5; UX wave U6b-5b
    ...placementOptions(placement), // C5
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      plugins: true, // E2: Chromium's own PDF viewer, for a delivered PDF's frame (Design §3); Chromium ships no other plugin
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: [localMachineArgument(localMachine())], // P5 O6 M2: window.maws.localMachine, read by the preload
      ...zoom, // UX wave U6b-5b: zoomMode and zoomFactor
    },
  });
  // E2 start: an app window (a capture window is not one), its store frames guarded and their console attributed
  registerAppWindow(win);
  guardFrames(win.webContents, process.env);
  attributeConsole(win.webContents, emit);
  // E2 end
  forwardPageLog(win.webContents); // the local read again (2026-12-02): the page's own lines for main.log

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // refused, and on the seam log as a frame's; the dev server's page may reload itself (P4 W2-C)
  guardWindowNavigation(win.webContents, process.env, { reloads: devServerUrl !== null });
  win.once('ready-to-show', () => {
    if (placement?.maximized) win.maximize(); // C5
    showAppWindow(win, process.env); // quiet under MAWS_E2E unless MAWS_E2E_QUIET=0 (owner's rulings 2026-10-06, 2026-10-10)
  });

  // P2-F S ime-trace, temporary: the page learns the flag from its own URL (renderer/src/terminal/ime-trace.ts)
  const traced = process.env.MAWS_IME_TRACE === '1';
  if (traced) {
    mkdirSync(app.getPath('logs'), { recursive: true });
    recordImeTrace(win.webContents, (line) => appendFile(join(app.getPath('logs'), 'ime-trace.log'), line));
  }
  // P3-A M4: under MAWS_E2E=1 the page learns it serves the e2e harness from its URL too (`e2e=1`: the artifact store's
  // seam, renderer/src/artifacts/e2e-seam.ts)
  const query: Record<string, string> = { ...(traced ? { imeTrace: '1' } : {}), ...(process.env.MAWS_E2E === '1' ? { e2e: '1' } : {}), ...(isDeveloperApp() ? { developer: '1' } : {}) };
  const search = new URLSearchParams(query).toString();
  if (pageUrl) void win.loadURL(search ? `${pageUrl}${pageUrl.includes('?') ? '&' : '?'}${search}` : pageUrl);
  else void win.loadFile(pageFile, { query });
  return win;
}

let own: string = THEME_BACKGROUND.light;
let look: string | null = null; // mod client repair, U6: the page colour of the look the page wears (`layout.ground`)
const paintWindows = () => {
  for (const win of appWindows()) win.setBackgroundColor(look ?? own); // E2
};
export function applyWindowBackground(theme: ResolvedTheme): void {
  own = THEME_BACKGROUND[theme];
  paintWindows();
}
export function applyLookGround(color: string | null): void {
  look = color;
  paintWindows();
}
