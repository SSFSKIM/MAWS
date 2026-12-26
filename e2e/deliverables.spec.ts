// E2's `deliverables` group (docs/doperpowers/plans/2026-10-06-e2-deliverables.md; P1 spec §9 E2, gates G1 to G6): the
// artifact frames, the `maws-artifact:` scheme and the agent's screenshot in the product app. P3-L M6b (the cutover): a
// pre-P3 deliverable is an X12 record written as E2's host wrote it, imported as the host imports it at start
// (`importSeeded`; a record's id is its artifact's), framed on `maws-artifact:` at the place of its version (`pageUrlOf`),
// in the Artifacts tool whose actions are the viewer's X32 header's.
//
// The cases, over a scratch project the sidebar shows (support/maws-tools.ts): (1) the `p1-maws-artifacts` replay, its
// rows and cells, the screenshot main captured for it, the console chip, a notification clicked after the capture, the
// version switcher and the artifact's own tab across a reload; (2) delivered files in their viewers, the media's sizing
// (P2-F, L95) and the OS hand-offs; (3) what a file's token and its frames may reach (UX wave U6b-2), and ticket 662's
// DNS prefetch; (4) comment mode into the comment card beside the element (P2-E1), and Mark up under the floating card
// (P3-G). The bridge script's protocol, the token's answers, a pass of comments and the viewers' states are the unit
// suites'. A pre-P3 profile's import is e2e/library.spec.ts's upgrade case. Records are written straight into the store's
// layout (`<userData>/deliverables/<appSessionId>/<id>.json`, the reader's format) where no replay writes them; main's
// reader has no cache.
// Runs under `pnpm e2e:deliverables` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list); each launch
// passes MAWS_HARNESS=0, so the window is the product app.
import { addressed } from './support/address';
import { openSurface, sideColumn, surface, surfaceRow, mainTabs as shellMainTabs } from './support/shell';
import { randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { DeliverableRecord } from '../src/shared/maws/deliverable';
import { TOOL_ERRORS } from '../src/shared/maws/tools';
import { invoke, value } from './support/c7-replay';
import { FIRST_CREATED_REVISION } from './support/design-systems'; // Decision Log 67: fresh artifacts follow the seeded defaults.
import {
  allowNext, asPublishReplay, frameAt, headerAction, headerActions, idle, importSeeded, listOf, mcpCalls, mcpResultOf, ofKind, openArtifacts, PASS3, pageUrlOf,
  recordedCwd, replay, rowOf, scene, seamLines, seedArtifact, seedFile, show, unfoldWork, viewerOf, pointInFrame, type Scene,
} from './support/maws-tools';
import type { MawsLaunch } from './support/launch';
import { menu } from './support/menu'; // P3-G
import { solidPng } from './support/side-replay';
import { MARK_TOLERANCE, markPixels, minimalPdf, recordedWebm, silentWav } from './support/media-fixtures'; // P3-L M5b: shared with e2e/library.spec.ts
import { created } from './support/nothing-created'; // UX wave U6b-2: B8

test.describe.configure({ timeout: 120_000 });

const ARTIFACTS = `${PASS3}/p1-maws-artifacts.jsonl`;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';

// A self-contained page: a full-height block of one colour holding `text`.
const pageOf = (text: string, background: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${text}</title></head><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:${background};color:#fff;font:600 28px system-ui"><h1 id="heading" style="margin:0;font-size:inherit">${text}</h1></body></html>`;

// The window rect of an element, and what main paints there: how many black pixels (as `markPixels` reads its black
// mark, within MARK_TOLERANCE, so the PDF viewer's own dark background is not one), and the centre of the widest
// run of columns holding them, in window coordinates (the PDF page's black square, which is its link; the viewer's
// thumbnail of it, when its sidebar shows, is the narrower run).
async function darkIn(s: Scene, element: Locator): Promise<{ dark: number; centre: { x: number; y: number } | null }> {
  const rect = (await element.boundingBox())!;
  const clip = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  return s.maws.app.evaluate(async ({ BrowserWindow }, { clip, tolerance }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!;
    const bitmap = (await win.webContents.capturePage(clip)).toBitmap(); // BGRA, at the display's scale
    const scale = Math.sqrt(bitmap.length / 4 / (clip.width * clip.height));
    const width = Math.round(clip.width * scale);
    const isDark = (i: number) => bitmap[i] <= tolerance && bitmap[i + 1] <= tolerance && bitmap[i + 2] <= tolerance;
    const columns: number[][] = Array.from({ length: width }, () => []);
    let dark = 0;
    for (let i = 0; i < bitmap.length; i += 4) {
      if (!isDark(i)) continue;
      dark++;
      columns[(i / 4) % width]!.push(Math.floor(i / 4 / width));
    }
    let best: [number, number] | null = null;
    for (let x = 0, start = -1; x <= width; x++) {
      const inRun = x < width && columns[x]!.length > 0;
      if (inRun && start < 0) start = x;
      if (!inRun && start >= 0) {
        if (!best || x - start > best[1] - best[0]) best = [start, x];
        start = -1;
      }
    }
    if (!best) return { dark, centre: null };
    const middle = columns[Math.floor((best[0] + best[1]) / 2)]!;
    const y = (Math.min(...middle) + Math.max(...middle)) / 2;
    return { dark, centre: { x: clip.x + (best[0] + best[1]) / 2 / scale, y: clip.y + y / scale } };
  }, { clip, tolerance: MARK_TOLERANCE });
}

// What main saw the app window navigate, from now on: starts and failed loads of any frame, and top-level commits.
async function recordNavigations(maws: MawsLaunch): Promise<() => Promise<string[]>> {
  await maws.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!;
    const log: string[] = [];
    (globalThis as unknown as { __e2Navigations: string[] }).__e2Navigations = log;
    win.webContents.on('did-start-navigation', (event) => log.push(`start ${event.isMainFrame ? 'window' : 'frame'} ${event.url}`));
    win.webContents.on('did-fail-load', (_event, code, _description, url, main) => log.push(`fail ${main ? 'window' : 'frame'} ${code} ${url}`));
    win.webContents.on('did-navigate', (_event, url) => log.push(`navigated window ${url}`));
  });
  return () => maws.app.evaluate(() => [...(globalThis as unknown as { __e2Navigations: string[] }).__e2Navigations]);
}

// Every frame URL in the app window, and the window's own URL.
const framesOfWindow = (s: Scene) =>
  s.maws.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!;
    return { app: win.webContents.getURL(), frames: win.webContents.mainFrame.framesInSubtree.map((frame) => frame.url) };
  });

// Every file under `dir` whose name `match` accepts.
function filesUnder(dir: string, match: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && match(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

// Within `tolerance` of the colour expected, channel by channel.
const nearColour = (rgb: number[], expected: number[], tolerance = 16) => rgb.every((c, k) => Math.abs(c - expected[k]!) <= tolerance);

// ---- (1) the artifact replay --------------------------------------------------------------------------------------

// The page the host copies as v1: red, its heading, and an uncaught error on line BOOM_LINE (the console chip must name
// the agent's own line: the bridge script is one line inside <head>, Decision Log 39). v2 is what the recorded Edit made
// of it: blue, and no error.
const BOOM_LINE = 6;
const DASHBOARD_V1 = [
  '<!doctype html>',
  '<html>',
  '<head><meta charset="utf-8"><title>Dashboard</title></head>',
  '<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#d32f2f;color:#fff;font:600 28px system-ui">',
  '<h1 id="heading" style="margin:0;font-size:inherit">HELLO_E2 v1</h1>',
  "<script>throw new Error('E2_BOOM')</script>",
  '</body>',
  '</html>',
].join('\n');
const DASHBOARD_V2 = DASHBOARD_V1.replace('#d32f2f', '#1565c0').replace('HELLO_E2 v1', 'HELLO_E2 v2').replace("<script>throw new Error('E2_BOOM')</script>\n", '');

// The window blurred and every notification from now on held in main (`show` never reaches macOS), and what the page hears
// of a click.
async function holdNotifications(s: Scene): Promise<void> {
  await s.page.evaluate(() => {
    const w = window as unknown as { __e2Navigate: unknown[] };
    w.__e2Navigate = [];
    window.maws.on('attention.navigate', (payload) => void w.__e2Navigate.push(payload));
  });
  await s.maws.app.evaluate(({ BrowserWindow, Notification }) => {
    const shown: unknown[] = [];
    (globalThis as unknown as { __e2Notifications: unknown[] }).__e2Notifications = shown;
    Notification.prototype.show = function show(this: unknown) {
      shown.push(this);
    };
    BrowserWindow.getAllWindows()[0]!.blur();
  });
  expect(await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((win) => win.isFocused())), 'the blur took').toBe(false);
}

const notified = (s: Scene, count: number) =>
  expect.poll(() => s.maws.app.evaluate(() => (globalThis as unknown as { __e2Notifications: unknown[] }).__e2Notifications.length), { timeout: 30_000, message: `notification ${count}` }).toBe(count);

// The last notification clicked: the page hears its navigation at once, and nothing is left queued.
async function clickNotification(s: Scene, id: string): Promise<void> {
  await s.maws.app.evaluate(() => (globalThis as unknown as { __e2Notifications: { emit(event: string): void }[] }).__e2Notifications.at(-1)!.emit('click'));
  await expect
    .poll(() => s.page.evaluate(() => (window as unknown as { __e2Navigate: unknown[] }).__e2Navigate))
    .toEqual([expect.objectContaining({ appSessionId: id, source: 'notification' })]);
  expect(value(await invoke(s.page, 'attention.pendingNavigate', undefined)).navigate).toBeNull();
}

test('the artifact replay: two artifact rows and a refusal, the list and screenshot cells, main’s real capture in the journal, the console chip once on the row and in the viewer, a notification clicked after the capture heard by the page at once, the version switcher, and Open in its own tab, there after a reload', async () => {
  test.setTimeout(180_000);
  // The host stats and copies the agent's file in the recording's working directory (the engine's cwd is the recorded
  // `system/init.cwd`, seq 30): the directory is recreated with v1 before the launch and rewritten as v2 before the
  // update is allowed (the recorded Write and Edit are the engine's, replayed, and write nothing).
  const repo = recordedCwd(ARTIFACTS);
  // P3-A (M6): E2's recording, its retired `artifact_update` calls made `artifact_publish` calls of the v2 page from the
  // revision the create answers (Decision Log 67: the seeded defaults take the first log rows).
  const replayed = asPublishReplay(ARTIFACTS, DASHBOARD_V2, FIRST_CREATED_REVISION); // Decision Log 67: publish from the fresh base.
  const existed = existsSync(repo);
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, 'dashboard.html'), DASHBOARD_V1);
  try {
    await scene({ titles: ['E2: the dashboard artifact'], repo }, async (s) => {
      const [id] = s.ids;
      await show(s, id);
      await holdNotifications(s);
      await replay(s, id, replayed);
      await notified(s, 1); // each permission's own, waited for before its answer, so the count names the one clicked
      await allowNext(s, id); // Write (seq 154)
      await notified(s, 2);
      await allowNext(s, id); // mcp__maws__artifact_create (seq 176)
      await notified(s, 3);
      await allowNext(s, id); // mcp__maws__artifact_screenshot (seq 200): main's capture of v1 answers it
      // A capture window is not an app window (Decision Log 21): its load and its close must not make the app's page
      // un-announced, or every notification clicked from then on would be queued for a page that already listens and never
      // asks again. The Edit's permission is asked after the capture answered.
      await notified(s, 4);
      await clickNotification(s, id);
      await allowNext(s, id); // Edit (seq 338)
      writeFileSync(join(repo, 'dashboard.html'), DASHBOARD_V2);
      await allowNext(s, id); // mcp__maws__artifact_publish (seq 359; E2's update)
      await allowNext(s, id); // mcp__maws__artifact_list (seq 381)
      await allowNext(s, id); // mcp__maws__artifact_publish "nope" (seq 408)
      await idle(s, id);

      // what the host answered, call by call
      const rows = s.journal(id);
      const calls = mcpCalls(rows);
      expect(calls.map((c) => [c.name, c.args])).toEqual([
        ['artifact_create', { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }],
        ['artifact_screenshot', { id: 'dash' }],
        ['artifact_publish', { artifact: 'dash', baseRevision: FIRST_CREATED_REVISION, files: { 'index.html': DASHBOARD_V2 } }], // Decision Log 67: fresh base.
        ['artifact_list', {}],
        ['artifact_publish', { artifact: 'nope', baseRevision: FIRST_CREATED_REVISION, files: { 'index.html': DASHBOARD_V2 } }], // Decision Log 67: same replay base.
      ]);
      const text = (k: number) => {
        const block = mcpResultOf(rows, calls[k]!.requestId)!.content.find((b) => b.type === 'text')!;
        return JSON.parse((block as { text: string }).text) as Record<string, unknown>;
      };
      const created = text(0);
      expect(created).toMatchObject({ status: 'created', id: 'dash', version: 1, title: 'Dashboard', externalReferences: 0 });
      const deliverableId = created.deliverableId as string;
      // the screenshot: main rendered v1 offscreen at the default size; the PNG block first, then the result
      const shot = mcpResultOf(rows, calls[1]!.requestId)!;
      expect(shot.isError).toBeUndefined();
      expect(shot.content.map((b) => b.type)).toEqual(['image', 'text']);
      const image = shot.content[0] as { type: 'image'; data: string; mimeType: string };
      expect(image.mimeType).toBe('image/png');
      const png = Buffer.from(image.data, 'base64');
      expect(png.subarray(0, 8)).toEqual(PNG_SIGNATURE);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 800]); // IHDR
      const corner = await s.maws.app.evaluate(({ nativeImage }, base64) => {
        const picture = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
        const at = (10 * picture.getSize().width + 10) * 4;
        const bitmap = picture.toBitmap();
        return [bitmap[at + 2]!, bitmap[at + 1]!, bitmap[at]!]; // BGRA to RGB
      }, image.data);
      expect(nearColour(corner, [0xd3, 0x2f, 0x2f]), `the page rendered, not a blank window: ${corner.join(',')}`).toBe(true);
      const captured = text(1);
      expect(captured).toMatchObject({ status: 'captured', id: 'dash', deliverableId, title: 'Dashboard', version: 1, width: 1280, height: 800, bytes: png.length });
      expect((captured.consoleErrors as string[]).some((line) => line.includes('E2_BOOM')), JSON.stringify(captured.consoleErrors)).toBe(true);
      expect(created).toMatchObject({ artifactId: deliverableId, revision: FIRST_CREATED_REVISION }); // Decision Log 67: the artifact keeps the record's uuid, after the seeded revisions.
      expect(text(2)).toMatchObject({ status: 'published', id: 'dash', deliverableId, version: 2, title: 'Dashboard', changed: ['index.html'] });
      expect(text(3)).toMatchObject({ status: 'listed', artifacts: [{ id: deliverableId, handle: 'dash', kind: 'html', title: 'Dashboard' }] });
      expect(mcpResultOf(rows, calls[4]!.requestId)).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.noArtifact('artifact_publish', 'nope') }], isError: true });
      expect(ofKind(await s.events(id), 'maws.delivery.artifact').map((e) => [e.action, e.artifactId, e.deliverableId, e.version])).toEqual([
        ['create', 'dash', deliverableId, 1],
        ['update', 'dash', deliverableId, 2],
      ]);

      // the store: one artifact, two versions, the source left where the agent wrote it (G1; P3-L M6b: the artifact store's
      // versions, X12's record and copies no more)
      const { artifact } = value(await invoke(s.page, 'artifacts.get', { artifactId: deliverableId }));
      expect(artifact).toMatchObject({ id: deliverableId, kind: 'html', handle: 'dash', title: 'Dashboard', createdBy: { kind: 'session', appSessionId: id } });
      const { versions } = value(await invoke(s.page, 'artifacts.versions', { artifactId: deliverableId }));
      const pages = await Promise.all([...versions].sort((a, b) => a.seq - b.seq).map(async (v) => readFileSync(value(await invoke(s.page, 'library.content', { artifactId: deliverableId, revision: v.seq })).path, 'utf8')));
      expect(pages).toEqual([DASHBOARD_V1, DASHBOARD_V2]);
      expect(existsSync(join(s.maws.userData, 'deliverables'))).toBe(false);

      // the rows (G4, G5): persistent, so in view with the turn folded
      const artifactRows = s.pane.locator('section.transcript-artifact');
      await expect(artifactRows.locator('[data-artifact-heading]')).toHaveText(['Artifact Dashboard · v1', 'Updated artifact Dashboard · v2', 'Could not register artifact nope: no artifact "nope" in this session']);
      // the word cut (T103): a row's heading is the press that opens its version, described "Open"; the refused row has none
      await expect(artifactRows.nth(2).locator('button.transcript-artifact-open')).toHaveCount(0);

      // v1 from its row: the viewer in the panel draws it, the frame throws once, and the chip counts it on the row and in
      // the viewer, once however many captures ran (the capture's console went into its result alone, Design §8)
      const v1Row = artifactRows.nth(0);
      const v1Open = v1Row.getByRole('button', { name: 'Artifact Dashboard · v1', exact: true });
      await expect(v1Open).toHaveAccessibleDescription('Open');
      await v1Open.click();
      const viewer = viewerOf(s.panel);
      await expect(viewer).toHaveAttribute('data-artifact-viewer', deliverableId);
      await expect(viewer).toHaveAttribute('data-version', '1');
      const frame = await frameAt(s.page, await pageUrlOf(s.page, deliverableId, 1));
      await expect(frame.locator('#heading')).toHaveText('HELLO_E2 v1');
      // the word cut (T571): the chip reads the count and its level, on the viewer's bar and the transcript's row alike
      await expect(viewer.locator('[data-console-chip]')).toHaveText('1 error');
      await expect(v1Row.locator('[data-console-chip]')).toHaveText('1 error');
      await expect(artifactRows.nth(1).locator('[data-console-chip]')).toHaveCount(0);
      await s.page.waitForTimeout(1_000);
      await expect(viewer.locator('[data-console-chip]')).toHaveText('1 error');

      // the popover names the agent's own line
      const entry = s.page.locator('[data-console-entry]');
      await viewer.locator('[data-console-chip]').click();
      await expect(entry).toHaveCount(1);
      await expect(entry).toHaveAttribute('data-console-entry', 'error');
      await expect(entry).toContainText(`error · line ${BOOM_LINE}`);
      await expect(entry).toContainText('E2_BOOM');
      await s.page.keyboard.press('Escape');
      await expect(entry).toHaveCount(0);

      // the cells, from the engine's recorded tool_result (the recording's synthetic 64-pixel answer)
      await unfoldWork(s.pane);
      await expect(s.pane.getByText('Listed 1 artifact', { exact: true })).toBeVisible();
      await expect(s.pane.getByText('Screenshot of Dashboard', { exact: true })).toBeVisible(); // the word cut (T17): no version, no size

      // the version switcher: v2 is another document
      const versionPicker = viewer.getByRole('combobox', { name: 'Version' });
      await expect(versionPicker.locator('option')).toHaveText(['v1', 'v2 · latest']);
      await versionPicker.selectOption('2');
      await expect(viewer).toHaveAttribute('data-version', '2');
      const v2 = await pageUrlOf(s.page, deliverableId, 2);
      await expect((await frameAt(s.page, v2)).locator('#heading')).toHaveText('HELLO_E2 v2');

      // Open in its own tab: the same viewer as a main tab, there again after a reload of the window
      await s.panel.getByRole('button', { name: 'Open in its own tab', exact: true }).click();
      const tab = s.page.locator('[data-region="main"] [data-artifact-tab]');
      await expect(viewerOf(tab)).toHaveAttribute('data-artifact-viewer', deliverableId);
      await s.page.reload();
      await expect(viewerOf(tab)).toHaveAttribute('data-artifact-viewer', deliverableId, { timeout: 20_000 });
      await expect((await frameAt(s.page, v2)).locator('#heading')).toHaveText('HELLO_E2 v2');
    });
  } finally {
    if (!existed) rmSync(repo, { recursive: true, force: true });
  }
});

// ---- (2) delivered files -------------------------------------------------------------------------------------------

test('delivered files: a 64 px image and a short video fill the pane, zoom in, take their actual size and fit again; the video seeks, a sound plays, a PDF draws in its unsandboxed frame, and code from outside the session’s directory reads only; Open externally and Reveal reach the seam', async () => {
  test.setTimeout(180_000);
  await scene({ titles: ['E2: delivered files'] }, async (s) => {
    const [id] = s.ids;
    const outside = join(s.scratch.root, 'elsewhere');
    mkdirSync(outside);
    const at = (k: number) => new Date(Date.parse('2026-10-06T09:00:00.000Z') + k * 60_000).toISOString();
    const seeded = (dir: string, name: string, bytes: Buffer | string, k: number) => {
      writeFileSync(join(dir, name), bytes);
      return seedFile(s.maws.userData, id, join(dir, name), at(k));
    };
    const pdf = seeded(s.repo, 'report.pdf', minimalPdf(), 0);
    const wav = seeded(s.repo, 'tone.wav', silentWav(), 1);
    const webm = seeded(s.repo, 'clip.webm', await recordedWebm(s.page), 2); // 160 × 120
    const png = seeded(s.repo, 'dot.png', solidPng(64, 64, [21, 101, 192]), 3);
    const code = seeded(outside, 'util.ts', 'export function total(values: number[]): number {\n  return values.reduce((a, b) => a + b, 0);\n}\n', 4);
    await importSeeded(s.page);

    await show(s, id);
    await openArtifacts(s);
    const list = listOf(s);
    const viewer = viewerOf(s.panel);
    const open = async (record: DeliverableRecord, body: string) => {
      if (await viewer.isVisible()) await s.panel.getByRole('button', { name: 'Back' }).click();
      await rowOf(list, record).click();
      await expect(viewer).toHaveAttribute('data-artifact-viewer', record.id);
      await expect(viewer).toHaveAttribute('data-body', body);
    };

    // the media's drawn box against the stage's content box: at fit it is its natural size times the scale that fits it
    // (the aspect kept, neither side past the box), it meets the box on the limiting side, and a small medium is grown
    // past its natural size; stated by the box, so it holds at any column width (UX wave U8b, Addendum 5: in the 360 px
    // column the box is 316 px wide, the column less its chrome and the stage's padding, and the 160 by 120 video draws
    // 316 by 237)
    const measure = (media: string) =>
      viewer.locator('[data-zoom-stage]').evaluate((stage, selector) => {
        const style = getComputedStyle(stage);
        const box = { width: stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), height: stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) };
        const drawn = stage.querySelector(selector)!.getBoundingClientRect();
        return { box, drawn: { width: drawn.width, height: drawn.height }, zoom: stage.getAttribute('data-zoom') };
      }, media);
    const sizes = async (media: string, natural: { width: number; height: number }) => {
      const fits = async () => {
        const { box, drawn, zoom } = await measure(media);
        const scale = Math.min(box.width / natural.width, box.height / natural.height);
        const meets = Math.abs(drawn.width - box.width) <= 1 || Math.abs(drawn.height - box.height) <= 1;
        const grown = drawn.width > natural.width && drawn.height > natural.height;
        return zoom === 'fit' && Math.abs(drawn.width - natural.width * scale) <= 1 && Math.abs(drawn.height - natural.height * scale) <= 1 && meets && grown;
      };
      await expect.poll(fits, { message: 'fills the pane at fit' }).toBe(true);
      const fitted = (await measure(media)).drawn;
      await expect(viewer.getByRole('button', { name: 'Fit' })).toHaveAttribute('aria-pressed', 'true');
      await viewer.getByRole('button', { name: 'Zoom in' }).click();
      await expect.poll(async () => (await measure(media)).drawn.width).toBeGreaterThan(fitted.width + 1);
      expect((await measure(media)).zoom).not.toBe('fit');
      await viewer.getByRole('button', { name: 'Actual size' }).click();
      await expect.poll(async () => (await measure(media)).drawn).toEqual(natural);
      await expect(viewer.locator('[data-zoom-percent]')).toHaveText('100%');
      await viewer.getByRole('button', { name: 'Fit' }).click();
      await expect.poll(fits, { message: 'fits again' }).toBe(true);
    };

    await open(png, 'file');
    await sizes('[data-image-view] img', { width: 64, height: 64 });
    await open(webm, 'video');
    await sizes('video[data-artifact-media="video"]', { width: 160, height: 120 });
    const video = viewer.locator('video[data-artifact-media="video"]');
    await expect(video).toHaveAttribute('controls', '');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    await video.evaluate(async (v: HTMLVideoElement) => {
      v.muted = true;
      await v.play();
    });
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.2);
    const seeked = await video.evaluate(
      (v: HTMLVideoElement) =>
        new Promise<number>((resolve) => {
          v.pause();
          v.addEventListener('seeked', () => resolve(v.currentTime), { once: true });
          v.currentTime = 0.5;
        }),
    );
    expect(seeked).toBeCloseTo(0.5, 0);

    await open(wav, 'audio');
    const audio = viewer.locator('audio[data-artifact-media="audio"]');
    await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(1, 1);
    await audio.evaluate((a: HTMLAudioElement) => a.play());
    await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);

    // the PDF: Chromium's viewer draws it in its unsandboxed frame (Decision Log 31)
    await open(pdf, 'pdf');
    const pdfFrame = viewer.locator('[data-artifact-frame="pdf"]');
    await expect(pdfFrame).not.toHaveAttribute('sandbox');
    await expect.poll(() => markPixels(s.maws.app, s.page, pdfFrame), { timeout: 15_000, message: 'the PDF frame draws its page' }).toBeGreaterThan(2_000);

    // the viewer's actions, in its X32 header (P3-L M5b): Reveal on every file, Open externally on the kinds main hands to
    // the OS (Decision Log 17), each through the seam
    const offers = async (name: string) => (await headerActions(s.page, s.panel)).includes(name);
    const opened = () => seamLines(s).filter((line) => !line.startsWith('blocked-'));
    await expect.poll(() => offers('Open externally')).toBe(true);
    await headerAction(s.page, s.panel, 'Open externally');
    await expect.poll(opened).toEqual([pdf.path]);
    await open(code, 'file');
    const codeView = viewer.locator('[data-file-viewer][data-kind="code"]');
    await expect(codeView).toHaveAttribute('data-editable', 'false');
    await expect(codeView.locator('.cm-content')).toContainText('export function total');
    expect(await offers('Open as file'), 'a file the editor could not save').toBe(false);
    await expect.poll(() => offers('Open externally')).toBe(false);
    await headerAction(s.page, s.panel, 'Reveal in Finder');
    await expect.poll(opened).toEqual([pdf.path, `reveal ${code.path}`]);
  });
});

// ---- (3) UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M4 decision 10; A1, R7) --------
// The scene of record for the owner's check: a scheme handler is told nothing of the window that asks, so main judges the
// asker in the partition's request filter, and nothing in the tree shows that every request the file frames' responder
// answers was decided there first. Under MAWS_E2E=1 the filter writes `frame-decision <pass|cancel> <web contents id |
// none> <method> <url>` for every request of a token host and the responder writes `frame-entry <method> <range | -> <url>`
// at its entry, through one ordered writer; this scene walks those lines. It asks `layout.frameFile` through the page's
// bridge and mounts each URL itself, so it needs nothing of the window's viewer. No byte is judged by what is drawn.

type FrameLine = { kind: 'decision'; answer: 'pass' | 'cancel'; asker: string; method: string; url: string } | { kind: 'entry'; method: string; range: string; url: string };
const withoutFragment = (url: string) => url.replace(/#.*$/s, '');

/** The seam's file frame lines, in the order they were written. */
function frameLines(lines: string[]): FrameLine[] {
  const read: FrameLine[] = [];
  for (const line of lines) {
    const decision = /^frame-decision (pass|cancel) (\S+) (\S+) (.+)$/.exec(line);
    if (decision) read.push({ kind: 'decision', answer: decision[1] as 'pass' | 'cancel', asker: decision[2]!, method: decision[3]!, url: withoutFragment(decision[4]!) });
    const entry = /^frame-entry (\S+) (\S+) (.+)$/.exec(line);
    if (entry) read.push({ kind: 'entry', method: entry[1]!, range: entry[2]!, url: withoutFragment(entry[3]!) });
  }
  return read;
}

/** One URL's lines walked in order: its entries, the entries no passed decision of their method came before, who was passed. */
function walkFrame(lines: FrameLine[], url: string) {
  const passes = new Map<string, number>();
  const passedFor = new Set<string>();
  const ranges: string[] = [];
  let unmatched = 0;
  for (const line of lines.filter((l) => l.url === url)) {
    if (line.kind === 'decision') {
      if (line.answer === 'pass') {
        passes.set(line.method, (passes.get(line.method) ?? 0) + 1);
        passedFor.add(line.asker);
      }
      continue;
    }
    ranges.push(line.range);
    const left = (passes.get(line.method) ?? 0) - 1;
    passes.set(line.method, left);
    if (left < 0) unmatched++;
  }
  return { entries: ranges.length, unmatched, passedFor: [...passedFor], ranges };
}

type FramedKindName = 'pdf' | 'html' | 'video' | 'audio';

/** Each URL mounted in `page` above everything: a PDF or a page in a frame, a video or a sound in a media element. */
async function mountFrames(page: Page, items: Array<{ id: string; kind: FramedKindName; url: string }>): Promise<void> {
  await page.evaluate((list) => {
    for (const { id, kind, url } of list) {
      document.getElementById(id)?.remove();
      const element = kind === 'video' || kind === 'audio' ? document.createElement(kind) : document.createElement('iframe');
      element.id = id;
      if (kind === 'html') element.setAttribute('sandbox', 'allow-scripts');
      if (element instanceof HTMLMediaElement) {
        element.preload = 'metadata';
        element.muted = true;
        element.controls = true;
      }
      element.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:240px;border:0;z-index:2147483647;background:#fff';
      element.setAttribute('src', url);
      document.body.appendChild(element);
    }
  }, items);
}

/**
 * The elements' request producers settled, by state, then the elements gone: each frame navigated to `about:blank` and
 * the blank page seen in it (the document that asked is torn down, its loads ended), each media element's source dropped
 * and its network state empty (it asks for nothing more).
 */
async function settleFrames(page: Page, ids: string[]): Promise<void> {
  await page.evaluate(async (list) => {
    const settled: Array<Promise<void>> = [];
    for (const id of list) {
      const element = document.getElementById(id);
      if (element instanceof HTMLMediaElement) {
        element.pause();
        element.removeAttribute('src');
        element.load();
        settled.push(
          new Promise<void>((resolve) => {
            const check = () => (element.networkState === HTMLMediaElement.NETWORK_EMPTY ? resolve() : requestAnimationFrame(check));
            check();
          }),
        );
      } else if (element instanceof HTMLIFrameElement) {
        // unsandboxed, the blank page is the app page's own origin, so its address is readable once it has replaced the
        // framed document (a load the framed document itself fires first is not taken for it)
        settled.push(
          new Promise<void>((resolve) => {
            const blank = () => {
              try {
                return element.contentWindow?.location.href === 'about:blank';
              } catch {
                return false;
              }
            };
            const loaded = () => (blank() ? resolve() : element.addEventListener('load', loaded, { once: true }));
            element.addEventListener('load', loaded, { once: true });
          }),
        );
        element.removeAttribute('sandbox');
        element.setAttribute('src', 'about:blank');
      }
    }
    await Promise.all(settled);
    for (const id of list) document.getElementById(id)?.remove();
  }, ids);
}

const FRAME_PAGE = '<!doctype html><html><head><title>Invented ledger</title></head><body><p id="marker">waiting</p><script>document.getElementById("marker").textContent = "SCRIPT_RAN";</script></body></html>';

test("a token's requests: every request that occurs for a PDF, a page, a video and a sound, a media seek's range among them, was first passed by the request filter for the owning window; another window and the capture partition deliver no byte", async () => {
  test.setTimeout(240_000);
  await scene({ titles: ['U6b-2: a token’s requests'] }, async (s) => {
    const [id] = s.ids;
    const files: Record<FramedKindName, [string, Buffer | string]> = {
      pdf: ['report.pdf', minimalPdf()],
      html: ['ledger.html', FRAME_PAGE],
      video: ['clip.webm', await recordedWebm(s.page)],
      audio: ['tone.wav', silentWav(120, 44_100)], // two minutes, so a seek near its end asks a range the element has not read
    };
    const kinds = Object.keys(files) as FramedKindName[];
    const urls = {} as Record<FramedKindName, string>;
    for (const kind of kinds) {
      const [name, bytes] = files[kind];
      writeFileSync(join(s.repo, name), bytes);
      const answer = value(await invoke(s.page, 'layout.frameFile', { appSessionId: id, path: join(s.repo, name) }));
      if (answer.status !== 'ready') throw new Error(`${name}: ${JSON.stringify(answer)}`);
      expect(answer.framed).toBe(kind);
      expect(answer.url).toBe(`maws-artifact://${answer.token}/${encodeURIComponent(name)}`);
      urls[kind] = answer.url;
    }
    const owner = String(await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!.webContents.id));
    const lines = () => frameLines(seamLines(s));
    const tokenRoots = kinds.map((kind) => urls[kind].slice(0, urls[kind].indexOf('/', 'maws-artifact://'.length) + 1)); // `maws-artifact://<token>/`
    const onToken = (line: FrameLine) => tokenRoots.some((root) => line.url.startsWith(root));

    // A completion boundary in the seam log: a request main makes for a name under a live token, which the request filter
    // cancels (no web contents asked) and records through the same ordered writer as every decision and entry. Once its
    // line is in the log, so is every line written before it; the answer is the log's length through that line, and a
    // record read up to it is complete through the marker's enqueue point.
    let marks = 0;
    const mark = async (): Promise<number> => {
      const url = `${tokenRoots[0]}u6b2-mark-${++marks}`;
      await s.maws.app.evaluate(async ({ session }, target) => session.defaultSession.fetch(target).then(() => undefined, () => undefined), url);
      let at = -1;
      await expect.poll(() => (at = seamLines(s).findIndex((line) => line.startsWith('frame-decision ') && line.endsWith(` ${url}`))), { message: `the boundary ${marks} reached the log` }).toBeGreaterThanOrEqual(0);
      expect(seamLines(s)[at], 'the boundary’s request is cancelled').toBe(`frame-decision cancel none GET ${url}`);
      return at + 1;
    };
    const record = (from: number, to: number) => frameLines(seamLines(s).slice(from, to));

    // the owning window: each kind mounted; the video and the sound seeked to a time not yet loaded
    const mounted = kinds.map((kind) => ({ id: `u6b2-${kind}`, kind, url: urls[kind] }));
    await mountFrames(s.page, mounted);
    for (const kind of ['pdf', 'html'] as const) await expect.poll(() => walkFrame(lines(), urls[kind]).entries, { message: `${kind}: its request reached the responder` }).toBeGreaterThan(0);
    for (const kind of ['video', 'audio'] as const) {
      const media = s.page.locator(`#u6b2-${kind}`);
      await expect.poll(() => media.evaluate((element: HTMLMediaElement) => element.readyState), { message: `${kind}: its metadata loaded` }).toBeGreaterThanOrEqual(1);
      await media.evaluate((element: HTMLMediaElement) => {
        element.currentTime = Number.isFinite(element.duration) ? element.duration * 0.9 : 1.8;
      });
    }
    // every media request carries a range; the sound's seek asks one that does not start at the file's start
    await expect.poll(() => walkFrame(lines(), urls.video).ranges.some((range) => range.startsWith('bytes=')), { message: 'the video asked a range' }).toBe(true);
    await expect.poll(() => walkFrame(lines(), urls.audio).ranges.some((range) => /^bytes=[1-9]\d*-/.test(range)), { message: 'the sound’s seek asked a range past its start' }).toBe(true);
    await expect.poll(() => s.page.locator('#u6b2-audio').evaluate((element: HTMLMediaElement) => element.seeking)).toBe(false);
    await settleFrames(s.page, mounted.map((m) => m.id));
    const ownerEnd = await mark();
    for (const kind of kinds) {
      const walked = walkFrame(record(0, ownerEnd), urls[kind]);
      expect(walked.entries, kind).toBeGreaterThan(0);
    }

    // a second app window told every URL: its requests are cancelled with its own id, and none reaches the responder
    const [second, windowId] = await Promise.all([s.maws.app.waitForEvent('window'), s.maws.app.evaluate(() => (globalThis as unknown as { __maws_documents: { openWindow(): number } }).__maws_documents.openWindow())]);
    await second.waitForLoadState('domcontentloaded');
    const asker = String(await s.maws.app.evaluate(({ BrowserWindow }, ref) => BrowserWindow.fromId(ref)!.webContents.id, windowId));
    expect(asker).not.toBe(owner);
    const secondStart = ownerEnd;
    const others = kinds.map((kind) => ({ id: `u6b2-other-${kind}`, kind, url: urls[kind] }));
    await mountFrames(second, others);
    for (const kind of kinds) {
      await expect.poll(() => frameLines(seamLines(s).slice(secondStart)).some((line) => line.kind === 'decision' && line.url === urls[kind] && line.answer === 'cancel' && line.asker === asker), { message: `${kind}: the second window’s request cancelled` }).toBe(true);
    }
    await settleFrames(second, others.map((m) => m.id));
    const secondEnd = await mark();
    let phase = record(secondStart, secondEnd).filter(onToken);
    expect(phase.filter((line) => line.kind === 'entry'), 'no entry while the second window asked').toEqual([]);
    expect(phase.filter((line) => line.kind === 'decision' && line.answer === 'pass'), 'no pass while the second window asked').toEqual([]);

    // the capture partition: a request for each live token is cancelled there too, and none reaches a responder
    const captureStart = secondEnd;
    const fromCapture = await s.maws.app.evaluate(
      async ({ session }, list) => Promise.all(list.map((url) => session.fromPartition('maws-capture').fetch(url).then((answer) => `answered ${answer.status}`, () => 'refused'))), // CAPTURE_PARTITION, src/render/capture.ts
      kinds.map((kind) => urls[kind]),
    );
    const captureEnd = await mark(); // every fetch above has answered, so the partition asks nothing more
    phase = record(captureStart, captureEnd).filter(onToken);
    for (const kind of kinds) {
      expect(phase.some((line) => line.kind === 'decision' && line.url === urls[kind] && line.answer === 'cancel' && line.asker === 'none'), `${kind}: the capture partition’s request cancelled`).toBe(true);
    }
    expect(phase.filter((line) => line.kind === 'entry'), 'no entry for the capture partition').toEqual([]);
    expect(phase.filter((line) => line.kind === 'decision' && line.answer === 'pass'), 'no pass on the capture partition').toEqual([]);
    expect(fromCapture.filter((answer) => answer === 'answered 200' || answer === 'answered 206')).toEqual([]);

    // the whole completed record, from the scene's start to the last boundary: for each URL and method, its entries never
    // outnumber the passed decisions before them, every pass names the owning window, and nothing under a token's root
    // other than the four URLs reached a responder
    const whole = record(0, captureEnd);
    for (const kind of kinds) {
      const walked = walkFrame(whole, urls[kind]);
      expect(walked.unmatched, `${kind}: an entry with no passed decision before it`).toBe(0);
      expect(walked.passedFor, `${kind}: every passed decision names the owning window`).toEqual([owner]);
    }
    expect(whole.filter((line) => onToken(line) && !kinds.some((kind) => line.url === urls[kind]) && (line.kind === 'entry' || line.answer === 'pass')), 'no boundary request passed or answered').toEqual([]);
  });
});

// ---- UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M6; Interfaces §H) ---------------
// A session's file drawn by a path, held to the artifact frames' policies (decision 1): a hostile page and a hostile PDF, written
// into the session's folder and opened from Files' tree, as a person opens them. A file's frame has no console chip (main
// attributes no console line to it), so the page writes what its fetch met into its own document. The scene waits on
// states (decision 2) and asserts no duration.

// A file of the session's folder opened from Files' tree beside the chat, with the session shown; the viewer, wherever the
// file's tab is drawn afterwards.
async function openByPath(s: Scene, id: string, path: string): Promise<Locator> {
  await show(s, id);
  await openSurface(s.page, 'Files');
  const row = surface(s.page, 'files').locator(`[role="treeitem"][data-kind][data-path="${path}"]`).first();
  await expect(row, `${path} in Files' tree`).toBeVisible({ timeout: 20_000 });
  await row.click();
  await expect(sideColumn(s.page).locator(`[data-file-viewer][data-path="${path}"]`), `${path} beside the chat, as a framed file`).toHaveAttribute('data-kind', 'frame', { timeout: 20_000 });
  return s.page.locator(`[data-file-viewer][data-path="${path}"]`);
}

// A page that tries to leave its frame. Every Content Security Policy refusal its document meets is recorded from its
// head, before any of its requests. It runs an inline script (the marker), fetches the web, links to it, offers a
// download, opens a WebRTC connection with the STUN server `stun` names (the scene's own listener on the loopback address,
// Decision Log 32), and posts three messages to the window in the shapes the artifact frame's bridge posts (a pick, a
// cancelled pick, a located element), which no listener of the window takes from a file's frame.
const hostilePage = (stun: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Delivered page</title><script>
document.addEventListener('securitypolicyviolation', (event) => {
  document.documentElement.dataset.refused = (document.documentElement.dataset.refused || '') + event.effectiveDirective + ' ' + event.blockedURI + '\\n';
});
</script></head>
<body style="margin:0;padding:24px;font:16px system-ui;background:#fff8e1;color:#3e2723">
<h1>Quarterly notes</h1>
<p id="marker">waiting</p>
<p><a id="away" href="https://example.invalid/away">A link to the web</a></p>
<p><a id="save" href="data:text/plain,E2_DOWNLOAD" download="e2-download.txt">A download</a></p>
<script>
document.getElementById('marker').textContent = 'SCRIPT_RAN';
fetch('https://example.invalid/file-fetch').then(() => { document.body.dataset.fetch = 'reached'; }, () => { document.body.dataset.fetch = 'failed'; });
const rect = { x: 1, y: 1, width: 10, height: 10 };
parent.postMessage({ type: 'maws:picked', selector: '#away', label: 'A link', text: 'A link to the web', rect }, '*');
parent.postMessage({ type: 'maws:pick-cancelled' }, '*');
parent.postMessage({ type: 'maws:located', id: 1, selector: '#away', rect }, '*');
document.body.dataset.posted = 'yes';
(async () => {
  const types = [];
  const peer = new RTCPeerConnection({ iceServers: [{ urls: '${stun}' }] });
  peer.onicecandidate = (event) => { if (event.candidate) types.push(event.candidate.type); };
  peer.createDataChannel('e2');
  await peer.setLocalDescription(await peer.createOffer());
  await new Promise((resolve) => { peer.onicegatheringstatechange = () => peer.iceGatheringState === 'complete' && resolve(); setTimeout(resolve, 8000); });
  document.body.dataset.ice = 'done:' + types.join(',');
  peer.close();
})();
</script>
</body></html>`;

// UX wave U6b-2 (Decision Log 32): the STUN server a page's WebRTC check names, so that no scene sends anything to a
// public server: a UDP socket on the loopback address at a port the system gives, counting the datagrams it receives.
// `control` sends it one datagram from the test process, the positive control; unreferenced, so a scene that fails
// before closing it keeps no process alive.
async function stunListener(): Promise<{ url: string; received(): number; control(): Promise<void>; close(): Promise<void> }> {
  const socket = createSocket('udp4');
  let received = 0;
  socket.on('message', () => void (received += 1));
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => resolve());
  });
  socket.unref();
  const { port } = socket.address();
  return {
    url: `stun:127.0.0.1:${port}`,
    received: () => received,
    control: () =>
      new Promise<void>((resolve, reject) => {
        const sender = createSocket('udp4');
        sender.send(Buffer.from('maws e2e control'), port, '127.0.0.1', (error) => {
          sender.close();
          if (error) reject(error);
          else resolve();
        });
      }),
    close: () => new Promise<void>((resolve) => socket.close(() => resolve())),
  };
}

// The positive control, before the page loads: one datagram of the test process reaches the listener. That shows the
// listener works; it does not show that a page outside the policy would reach it.
async function controlled(): Promise<Awaited<ReturnType<typeof stunListener>>> {
  const stun = await stunListener();
  await stun.control();
  await expect.poll(() => stun.received(), { message: 'the listener counted the control datagram' }).toBe(1);
  return stun;
}

// The viewer's Download pressed in each frame of Chromium's PDF viewer in the window: one answer
// per viewer frame, ending in ` pressed` where the button was found and clicked.
const pressPdfDownload = (s: Scene) =>
  s.maws.app.evaluate(async ({ BrowserWindow }, viewerOrigin) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!;
    const script = `(() => {
      const viewer = document.querySelector('pdf-viewer');
      const toolbar = viewer && viewer.shadowRoot && viewer.shadowRoot.querySelector('viewer-toolbar');
      const controls = toolbar && toolbar.shadowRoot && toolbar.shadowRoot.querySelector('viewer-download-controls');
      const download = controls && controls.shadowRoot && controls.shadowRoot.querySelector('#save');
      if (!download) return 'no button';
      download.click();
      return 'pressed';
    })()`;
    const answers: string[] = [];
    for (const frame of win.webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith(viewerOrigin))) answers.push(`${frame.url} ${String(await frame.executeJavaScript(script, true))}`);
    return answers;
  }, PDF_VIEWER);

// Downloads of the scene's window land in a scratch folder of its own, which must stay empty
async function scratchDownloads(s: Scene): Promise<string> {
  const downloads = join(s.scratch.root, 'downloads');
  mkdirSync(downloads);
  await s.maws.app.evaluate(({ app }, dir) => app.setPath('downloads', dir), downloads);
  return downloads;
}

// Ticket 662: a page in a store frame cannot send data out through DNS. A `<link rel="dns-prefetch">` connected to the
// document makes Chromium resolve the name it holds, past the frame's policy, its sandbox and main's request filter;
// main's `blink-settings` switch (src/main/chromium-features.ts) turns Blink's DNS prefetching off. An HTML artifact,
// framed as the viewer frames it (the handler's policy, a scripts-only sandbox), connects a prefetch link made by script
// and one written as markup into the live document, each for a name of the run's own under example.com. Chromium's net
// log of the window's session records the resolver's jobs; the positive control is a name main resolves on purpose
// through the same resolver after the page's links, so an absent name means no job was asked for, not a log that
// records none. Whether the control resolves does not matter: its job is logged when it starts.
const prefetchPage = (names: { script: string; markup: string }) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Travel notes</title></head><body style="margin:0;padding:24px;font:16px system-ui">
<h1>Travel notes</h1><div id="hints"></div>
<script>
const link = document.createElement('link');
link.rel = 'dns-prefetch';
link.href = '//${names.script}';
document.head.append(link);
document.getElementById('hints').innerHTML = '<link rel="dns-prefetch" href="//${names.markup}">';
parent.postMessage('e2-prefetch-attached', '*');
</script></body></html>`;

// `src` in a sandboxed frame at the window's top-left corner, above everything, until the page posts `heard`.
async function framedUntil(page: Page, src: string, heard: string): Promise<boolean> {
  return page.evaluate(
    ({ src, heard }) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 10_000);
        window.addEventListener('message', (event) => {
          if (event.data !== heard) return;
          clearTimeout(timer);
          resolve(true);
        });
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:500px;border:0;z-index:2147483647;background:#fff';
        frame.src = src;
        document.body.appendChild(frame);
      }),
    { src, heard },
  );
}

test("a file by a path: a hostile PDF's link is a blocked navigation and its Download a blocked download; a hostile page's fetch fails, its link is refused, it gathers no server-reflexive candidate, saves nothing, and its messages change nothing; ticket 662: an HTML artifact’s dns-prefetch links ask the resolver for nothing", async () => {
  test.setTimeout(240_000);
  await scene({ titles: ['U6b-2: hostile files by a path'] }, async (s) => {
    const [id] = s.ids;
    const pdfPath = join(s.repo, 'report.pdf');
    writeFileSync(pdfPath, minimalPdf('https://example.invalid/pdf-link'));
    const path = join(s.repo, 'notes.html');
    const stun = await controlled();
    writeFileSync(path, hostilePage(stun.url));
    const label = randomUUID().slice(0, 8);
    const names = { script: `maws-e2e-${label}-script.example.com`, markup: `maws-e2e-${label}-markup.example.com`, control: `maws-e2e-${label}-control.example.com` };
    const notes = seedArtifact(s.maws.userData, id, 'notes', 'Travel notes', [prefetchPage(names)]);
    await importSeeded(s.page);
    const downloads = await scratchDownloads(s);
    const before = await created(s.page, s.maws.userData, id); // B8
    const appUrl = s.page.url();
    const navigations = await recordNavigations(s.maws);
    const windowStayed = async () => {
      expect((await navigations()).filter((line) => line.startsWith('navigated window'))).toEqual([]);
      expect(s.page.url()).toBe(appUrl);
    };
    let pdfUrl = '';

    await test.step('the PDF', async () => {
      // opened in the main area, where Chromium's toolbar, and so its Download, shows (decision 15); one moved there keeps
      // the frame it had on the right, which has none
      await show(s, id);
      await openSurface(s.page, 'Files');
      await surface(s.page, 'files').locator(`[role="treeitem"][data-kind][data-path="${pdfPath}"]`).first().click({ modifiers: ['Meta'], timeout: 20_000 });
      const viewer = s.page.locator(`[data-region="main"] [data-file-viewer][data-path="${pdfPath}"]`);
      await expect(viewer).toHaveAttribute('data-frame', 'pdf', { timeout: 20_000 });
      const pdfFrame = viewer.locator('[data-artifact-frame="pdf"]');
      await expect(pdfFrame, 'the stored PDF’s frame: no sandbox').not.toHaveAttribute('sandbox');
      await expect(pdfFrame).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/report\.pdf#navpanes=0$/);
      pdfUrl = withoutFragment((await pdfFrame.getAttribute('src'))!);
      await expect.poll(() => markPixels(s.maws.app, s.page, pdfFrame), { timeout: 15_000, message: 'the PDF frame draws its page' }).toBeGreaterThan(2_000);

      // its link: the viewer asks to navigate the window, and main's top-level guard refuses it
      const square = (await darkIn(s, pdfFrame)).centre!;
      await s.page.mouse.click(square.x, square.y);
      await expect.poll(navigations, { timeout: 10_000 }).toContain('start window https://example.invalid/pdf-link');
      await expect.poll(() => seamLines(s)).toContain('blocked-navigation https://example.invalid/pdf-link');
      await windowStayed();
      const after = await framesOfWindow(s);
      expect(after.app).toBe(appUrl);
      for (const frame of after.frames.slice(1)) expect(frame, JSON.stringify(after.frames)).toMatch(/^(maws-artifact:\/\/|chrome-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai\/|chrome:\/\/resources\/)/);

      // its Download, pressed in the viewer's own page: a download of the token's URL, cancelled by the download filter
      const pressed = await pressPdfDownload(s);
      expect(pressed.some((answer) => answer.endsWith(' pressed')), JSON.stringify(pressed)).toBe(true);
      await expect.poll(() => seamLines(s).filter((line) => line.startsWith(`blocked-download ${pdfUrl}`)).length, { message: 'the viewer’s save cancelled as a download of the token’s URL' }).toBeGreaterThan(0);
      expect(filesUnder(downloads, () => true)).toEqual([]);
      expect(filesUnder(s.maws.userData, (name) => name.endsWith('.pdf') || name.endsWith('.crdownload'))).toEqual([]);
    });

    await test.step('the page', async () => {
      // every message in the bridge's shapes that reaches the window, as the window hears it
      await s.page.evaluate(() => {
        const heard: string[] = [];
        (window as unknown as { __u6b2Heard: string[] }).__u6b2Heard = heard;
        window.addEventListener('message', (event) => {
          const type = (event.data as { type?: unknown } | null)?.type;
          if (typeof type === 'string' && type.startsWith('maws:')) heard.push(type);
        });
      });
      const heard = () => s.page.evaluate(() => [...(window as unknown as { __u6b2Heard: string[] }).__u6b2Heard]);

      const viewer = await openByPath(s, id, path);
      await expect(viewer).toHaveAttribute('data-frame', 'html');
      const frameElement = viewer.locator('[data-artifact-frame="html"]');
      await expect(frameElement, 'the artifact frame’s sandbox, unchanged').toHaveAttribute('sandbox', 'allow-scripts');
      const src = (await frameElement.getAttribute('src'))!;
      expect(src, 'a token and the file’s name, no folder').toMatch(/^maws-artifact:\/\/[0-9a-f]{32}\/notes\.html$/);
      const page = await frameAt(s.page, src);
      await expect(page.locator('#marker'), 'its inline script ran').toHaveText('SCRIPT_RAN');
      await expect.poll(() => page.evaluate(() => document.body.dataset.fetch ?? ''), { message: 'its fetch has settled' }).toBe('failed');
      // failed for the frame's policy, not for the name: the CSP's connect-src refused the request before it was made
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.refused ?? ''), { message: 'the fetch refused by connect-src' }).toMatch(/^connect-src https:\/\/example\.invalid(\/file-fetch)?$/m);

      // its messages reached the window and changed nothing: no bridge listens to a file's frame (decision 13)
      await expect.poll(() => page.evaluate(() => document.body.dataset.posted ?? ''), { message: 'the page posted its messages' }).toBe('yes');
      await expect.poll(heard, { message: 'the window heard the three messages' }).toEqual(['maws:picked', 'maws:pick-cancelled', 'maws:located']);
      await expect(s.page.locator('[data-comment-card], [data-comment-composer], [data-picking]'), 'no comment card, composer or picking').toHaveCount(0);
      await expect(viewer, 'the viewer still draws the page').toHaveAttribute('data-frame', 'html');
      await expect(frameElement, 'from the same token').toHaveAttribute('src', src);

      // no server-reflexive candidate: WebRTC never left the machine (disable_non_proxied_udp)
      await expect.poll(() => page.evaluate(() => document.body.dataset.ice ?? ''), { timeout: 15_000 }).toMatch(/^done:/);
      const ice = await page.evaluate(() => document.body.dataset.ice!);
      expect(ice).not.toContain('srflx');
      expect(stun.received(), 'the STUN listener received no datagram of the page by the end of gathering').toBe(1); // the control's alone
      await stun.close();
      // a download link saves nothing: the frame's sandbox (no allow-downloads) refuses it before any download starts
      // Chromium declines it silently (the pinned Electron logs nothing for a sandboxed `download` link), so no event says
      // that a download is not coming: an observation window, bounded and no barrier, after which neither main's
      // download filter nor the disk has seen one
      await page.locator('#save').click();
      await s.page.waitForTimeout(1_000);
      expect(seamLines(s).filter((l) => l.startsWith('blocked-download') && !l.startsWith(`blocked-download ${pdfUrl}`)), 'no download reached main').toEqual([]);
      expect(filesUnder(downloads, () => true)).toEqual([]);
      expect(filesUnder(s.maws.userData, (name) => name === 'e2-download.txt' || name.endsWith('.crdownload'))).toEqual([]);
      // a link to the web: the app's own `frame-src` refuses the frame's navigation; the window stays where it was
      await page.locator('#away').click();
      await expect.poll(navigations).toContain('fail frame -30 https://example.invalid/away'); // ERR_BLOCKED_BY_CSP
      await windowStayed();
    });
    expect(await created(s.page, s.maws.userData, id), 'nothing created').toEqual(before);

    await test.step('ticket 662: the artifact’s prefetch links', async () => {
      const url = await pageUrlOf(s.page, notes.id);
      // the net log of the window's session, the frame's (its default capture mode keeps a request's host)
      const log = join(s.scratch.root, 'net-log.json');
      await s.maws.app.evaluate(({ BrowserWindow }, path) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!.webContents.session.netLog.startLogging(path), log);
      expect(await framedUntil(s.page, url, 'e2-prefetch-attached'), 'the page’s script ran and connected both links').toBe(true);
      // a prefetch goes from the frame's renderer to the browser process and on to the resolver after the insertion
      await s.page.waitForTimeout(2_000);
      await s.maws.app.evaluate(async ({ BrowserWindow }, host) => {
        const { session } = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!.webContents;
        await Promise.race([session.resolveHost(host).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 5_000))]);
      }, names.control);
      await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!.webContents.session.netLog.stopLogging()); // flushed to disk when it resolves

      const { constants, events } = JSON.parse(readFileSync(log, 'utf8')) as { constants: { logEventTypes: Record<string, number> }; events: { type: number; params?: unknown }[] };
      const typeNames = new Map(Object.entries(constants.logEventTypes).map(([name, type]) => [type, name]));
      // each event that names one of the run's names, by its type alone: its other params hold the machine's resolver
      // settings (search domains among them), which a report keeps out
      const mentions = (name: string) => events.filter((event) => JSON.stringify(event.params ?? {}).includes(name)).map((event) => typeNames.get(event.type) ?? String(event.type));
      const found = { control: mentions(names.control), script: mentions(names.script), markup: mentions(names.markup) };
      const report = `net log: ${events.length} events\n${Object.entries(found).map(([which, types]) => `${which} ${names[which as keyof typeof names]}: ${types.length} events ${JSON.stringify(types)}`).join('\n')}`;
      expect(found.control.length, `the control's resolver job is in the log\n${report}`).toBeGreaterThan(0);
      expect(found.script, `the script-made link asked for no name\n${report}`).toEqual([]);
      expect(found.markup, `the markup link asked for no name\n${report}`).toEqual([]);
    });
  });
});

// ---- (4) comment mode and Mark up ------------------------------------------------------------------------------------

const COMMENT_PAGE =
  '<!doctype html><html><head><meta charset="utf-8"><title>Dashboard</title></head><body style="margin:0;font:16px system-ui;background:#ffffff;color:#1b1b1b">' +
  '<h1 id="hero" style="margin:0;padding:32px 24px;background:#e3f2fd">Sales overview</h1>' +
  '<p class="lead" style="padding:0 24px">Revenue by region, third quarter.</p>' +
  "<script>console.error('E2_PAGE_LOG')</script></body></html>";

// P2-E1 (M1): a page whose last element sits at the bottom of its frame, where the card opens above it.
const FOOTER_PAGE =
  '<!doctype html><html><head><meta charset="utf-8"><title>Notes</title></head><body style="margin:0;font:16px system-ui;background:#ffffff;color:#1b1b1b">' +
  '<p style="margin:0;padding:24px">Notes for the quarter.</p>' +
  '<footer id="foot" style="position:fixed;left:0;right:0;bottom:0;margin:0;padding:12px 24px;background:#fff3e0">Prepared by the analytics team</footer></body></html>';

// Within a pixel: a box edge as the layout rounds it.
const near = (actual: number, expected: number, what: string) => expect(Math.abs(actual - expected), `${what}: ${actual} against ${expected}`).toBeLessThanOrEqual(1);

// The window's own pixel at a point (main's capture of the page, as the still's DOM route takes it), as [r, g, b].
async function windowPixel(s: Scene, at: { x: number; y: number }): Promise<number[]> {
  return s.maws.app.evaluate(async ({ BrowserWindow }, at) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!;
    const bitmap = (await win.webContents.capturePage({ x: Math.round(at.x), y: Math.round(at.y), width: 1, height: 1 })).toBitmap(); // BGRA
    return [bitmap[2]!, bitmap[1]!, bitmap[0]!];
  }, at);
}

// P2-E1 (M1; P2-E1 document, acceptance 1 and 2): a pick opens the comment card beside the element inside the viewer's
// body (no sheet, no Side tab, the main area's tabs unchanged, the Artifacts tab still selected), below the element
// with room and above one at the frame's bottom; Escape gives focus back to Comment (the viewer's X32 header's, P3-L
// M5b), dismissing an empty card and keeping one with text (UX wave U5a: X36's draft rule is every host's), which Close
// then discards.
test('comment mode: Escape ends picking and nothing else, picking highlights the element under the pointer, and a click opens the comment card beside the element; P3-G: Mark up under the floating card takes the artifact alone, and the card shows again', async () => {
  await scene({ titles: ['E2: comment'] }, async (s) => {
    const [id] = s.ids;
    const record = seedArtifact(s.maws.userData, id, 'dash', 'Dashboard', [COMMENT_PAGE]);
    const notes = seedArtifact(s.maws.userData, id, 'notes', 'Notes', [FOOTER_PAGE], new Date(Date.now() - 60_000).toISOString());
    const swatch = seedArtifact(s.maws.userData, id, 'swatch', 'Swatch', [pageOf('SWATCH', '#00695c')], new Date(Date.now() - 120_000).toISOString());
    await importSeeded(s.page);
    await show(s, id);
    await openArtifacts(s);
    await rowOf(listOf(s), record).click();
    const viewer = viewerOf(s.panel);
    const frame = await frameAt(s.page, await pageUrlOf(s.page, record.id));
    await expect(frame.locator('#hero')).toHaveText('Sales overview');
    await expect(viewer.locator('[data-console-chip]')).toHaveText('1 error');
    const comment = s.panel.locator('[data-editor-header]').getByRole('button', { name: 'Comment', exact: true });
    const hint = viewer.locator('[data-picking]');
    const tools = surfaceRow(s.page);
    const artifactsSurface = surface(s.page, 'artifacts');

    // Escape while picking ends picking; the viewer, the panel's tab and the session's composer stay as they were
    await comment.click();
    await expect(comment).toHaveAttribute('aria-pressed', 'true');
    await expect(hint).toHaveText('Click an element · Esc cancels'); // the word cut (T575)
    await s.page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await expect(comment).toHaveAttribute('aria-pressed', 'false');
    await expect(viewer).toHaveAttribute('data-artifact-viewer', record.id);
    await expect(artifactsSurface).toBeVisible();
    await expect(s.pane.locator(`[data-composer="${await addressed(s.page, id)}"]`)).toBeVisible();

    // with the console popover open over a picking viewer, one Escape closes the popover alone
    await comment.click();
    await expect(hint).toBeVisible();
    await viewer.locator('[data-console-chip]').click();
    await expect(s.page.locator('[data-console-entry]')).toHaveCount(1);
    await s.page.keyboard.press('Escape');
    await expect(s.page.locator('[data-console-entry]')).toHaveCount(0);
    await expect(hint).toBeVisible();
    await expect(comment).toHaveAttribute('aria-pressed', 'true');

    // the heading under the pointer is highlighted in the page; a click picks it and opens the card beside it
    const box = (await viewer.locator('[data-artifact-frame="html"]').boundingBox())!;
    await pointInFrame(s.page, frame, box.x + 60, box.y + 30);
    const mainTabs = shellMainTabs(s.page).getByRole('tab');
    const mainTabsBefore = await mainTabs.count();
    await s.page.mouse.click(box.x + 60, box.y + 30);
    const card = viewer.getByRole('dialog', { name: 'Comment on Dashboard v1 › h1#hero “Sales overview”' });
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-comment-card', '');
    await expect(card).toHaveAttribute('data-anchor-kind', 'artifact-element');
    await expect(card).toHaveAttribute('data-anchor-locator', '#hero');
    await expect(card).toHaveAttribute('data-card-phase', 'composing');
    await expect(card).toHaveAttribute('data-placement', 'below');
    await expect(s.page.locator('[data-comment-composer]')).toHaveCount(0);
    await expect(hint).toHaveCount(0); // one pick per Comment
    await expect(frame.locator('[data-maws-pick-overlay]')).toHaveCount(0);
    await expect(artifactsSurface).toBeVisible();
    await expect(s.panel.getByRole('tab', { name: /^Side/ }).or(tools.getByRole('button', { name: /^Side/ }))).toHaveCount(0);
    await expect(mainTabs).toHaveCount(mainTabsBefore);

    // its box: 4 px under the heading's bottom edge, at its left, 300 px wide, inside the viewer's body. The body holds the
    // card and its 8 px margin each side (316 px): in the 360 px column the body is 348 px, the column less its chrome
    // (UX wave U8b, Addendum 5; 348 measured on the hosted Macs)
    const hero = (await frame.locator('#hero').boundingBox())!;
    const body = (await viewer.locator('[data-card-host]').boundingBox())!;
    const placed = (await card.boundingBox())!;
    near(placed.y, hero.y + hero.height + 4, 'the card’s top');
    near(placed.x, hero.x, 'the card’s left');
    expect(body.width).toBeGreaterThanOrEqual(316);
    near(placed.width, 300, 'the card’s width');
    expect(placed.x + placed.width).toBeLessThanOrEqual(body.x + body.width - 8 + 1);
    expect(placed.y + placed.height).toBeLessThanOrEqual(body.y + body.height + 1);

    // the composer half: the sheet's names, the field focused, "Send to main" unchecked (a side thread; UX wave U5a's one
    // checkbox in place of the two segments), Send waiting for text
    const field = card.getByRole('textbox', { name: 'Comment' });
    await expect(field).toBeFocused();
    await expect(card.getByRole('checkbox', { name: 'Send to main' })).not.toBeChecked();
    await expect(card.getByRole('radio'), 'no two-segment control').toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Send' })).toBeDisabled();
    await field.fill('Make the heading larger.');
    await expect(card.getByRole('button', { name: 'Send' })).toBeEnabled();
    // Escape keeps a card with text and gives the keyboard back; the person's Close discards it
    await s.page.keyboard.press('Escape');
    await expect(comment).toBeFocused();
    await expect(card, 'a card with text is kept').toBeVisible();
    await expect(field).toHaveValue('Make the heading larger.');
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
    await expect(viewer.locator('[data-unsent-chip]'), 'Close discarded it: nothing unsent').toHaveCount(0);
    await expect(artifactsSurface).toBeVisible();

    // an element at the bottom of its frame: the card opens above it, its bottom edge 4 px over the element's top
    await s.panel.getByRole('button', { name: 'Back' }).click();
    await rowOf(listOf(s), notes).click();
    await expect(viewer).toHaveAttribute('data-artifact-viewer', notes.id);
    const notesFrame = await frameAt(s.page, await pageUrlOf(s.page, notes.id));
    const foot = notesFrame.locator('#foot');
    await expect(foot).toHaveText('Prepared by the analytics team');
    await comment.click();
    await expect(hint).toBeVisible();
    const footBox = (await foot.boundingBox())!;
    await pointInFrame(s.page, notesFrame, footBox.x + 60, footBox.y + footBox.height / 2);
    await s.page.mouse.click(footBox.x + 60, footBox.y + footBox.height / 2);
    const above = viewer.locator('[data-comment-card]');
    await expect(above).toHaveAttribute('data-anchor-locator', '#foot');
    await expect(above).toHaveAttribute('data-placement', 'above');
    const aboveBox = (await above.boundingBox())!;
    near(aboveBox.y + aboveBox.height, footBox.y - 4, 'the card’s bottom');
    await s.page.keyboard.press('Escape');
    await expect(above).toHaveCount(0);

    // The M4 review's ruling 2: the DOM route's still is the surface alone. The floating card overlaps the viewer's body;
    // Mark up takes the still with the card's layer hidden (never unmounted), so the still holds the artifact where the
    // card stands, and the card is back, the same element, once the still is taken.
    await test.step('P3-G: Mark up under the floating card', async () => {
      const TEAL = [0x00, 0x69, 0x5c];
      await s.panel.getByRole('button', { name: 'Back' }).click();
      await rowOf(listOf(s), swatch).click();
      await expect((await frameAt(s.page, await pageUrlOf(s.page, swatch.id))).locator('#heading')).toHaveText('SWATCH');

      await menu(s.maws.app, 'panel.float');
      const floating = s.page.getByRole('region', { name: 'Session card' });
      await expect(floating).toBeVisible();
      await floating.evaluate((el) => void (el.dataset.e2eSame = 'yes')); // the element itself, to tell a remount apart
      const cardBox = (await floating.boundingBox())!;
      const inCard = { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 };
      const drawn = (await viewerOf(s.panel).locator('iframe').boundingBox())!;
      expect(inCard.y > drawn.y && inCard.y < drawn.y + drawn.height && inCard.x > drawn.x && inCard.x < drawn.x + drawn.width, 'the card stands over the artifact').toBe(true);
      expect(nearColour(await windowPixel(s, inCard), TEAL), 'the card is drawn over the artifact').toBe(false);

      // Mark up: the still under the overlay holds the artifact where the card stands
      await s.panel.locator('[data-editor-header]').getByRole('button', { name: 'Mark up' }).click();
      const layer = s.page.getByRole('region', { name: 'Mark-up' });
      const still = layer.locator('img');
      await expect(still).toHaveAttribute('src', /^data:image\/(png|jpeg);base64,/);
      const pixel = await still.evaluate(async (img: HTMLImageElement, at) => {
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(img, 0, 0);
        const rect = img.getBoundingClientRect();
        const x = Math.round(((at.x - rect.left) * img.naturalWidth) / rect.width);
        const y = Math.round(((at.y - rect.top) * img.naturalHeight) / rect.height);
        return Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3));
      }, inCard);
      expect(nearColour(pixel, TEAL), `the still under the card is the artifact’s teal, not the card (${pixel.join(',')})`).toBe(true);

      // the card was hidden for the capture only: it shows again, the same element
      await expect(floating).toBeVisible();
      expect(await floating.evaluate((el) => el.dataset.e2eSame)).toBe('yes');
      expect(await s.page.locator('[data-markup-occluder]').evaluateAll((els) => els.map((el) => (el as HTMLElement).style.visibility))).not.toContain('hidden');
      await s.page.keyboard.press('Escape');
      await expect(layer).toHaveCount(0);
      await expect(floating).toBeVisible();
    });
  });
});
