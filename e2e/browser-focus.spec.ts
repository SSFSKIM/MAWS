// UX wave U6b-3b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3b-go-to-file.md, §G, scene G6's native half; acceptance
// B4; Decision Log 18): scenes of the in-app browser that read main's focused contents, which exist only while the
// app's window is the key window. They run in the foreground: this file is claimed by no group of its own, so the bare
// `pnpm e2e` runs it, under its MAWS_E2E_FOREGROUND=1 (gate-offload Decision Log 76: the foreground is opt-in per group,
// and e2e:browser, where G6's page-level reads stay, runs quiet). `pnpm e2e:packaged` runs the same whole suite on the
// packaged app and sets the flag too (board ticket 825): without it `activateForScene` does nothing, the window is
// never made key, and both scenes stop at their first expectation. The product app over the replay, as e2e:browser's
// scenes (support/browser-scene.ts); its launch passes MAWS_HARNESS=0, so either build serves it.
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { AppSessionId } from '@shared/graph/ids';
import { address, browserScene, expectOnPane, openBrowser, pageAt, paneIn, tabAt } from './support/browser-scene';
import { invoke, value } from './support/c7-replay';
import { activateForScene } from './support/foreground-trace';
import { goToFile } from './support/go-to-file';
import { show, type Scene } from './support/maws-tools';

// G6's native half. With the keyboard in Page A, the menu row's own click (what ⌘P does) moves main's focused contents
// from the page to the app's page. The window is activated first (`activateForScene`, which acts under the foreground
// alone) and waited on being focused, failing with that message when macOS does not give it the focus. Then waits on the
// page's own witness and on main's focused contents being the page's; after Go to file, on the field being the active
// element of the app's page, and on main's focused contents being the app's page. Each read of main's focused contents
// names what it found (Page A, the app's page, other contents, none), so no contents at all fails a wait.
test('G6, the native half: with the keyboard in a page of the in-app browser, Go to file moves main’s focused contents from the page to the app’s page', async () => {
  await browserScene(['U6b-3b: Go to file from a page, in the foreground'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    const pageA = await pageAt(s, A);
    await expectOnPane(s, t, paneIn(panel), 'panel');
    const focused = () =>
      s.maws.app.evaluate(({ BrowserWindow, webContents }, url) => {
        const contents = webContents.getFocusedWebContents();
        if (!contents) return 'no focused contents';
        if (contents.getURL() === url) return 'Page A';
        return BrowserWindow.getAllWindows().some((win) => win.webContents.id === contents.id) ? 'the app’s page' : `other contents, ${contents.getURL()}`;
      }, A);

    await activateForScene(s.maws.app, 'G6 native');
    await expect
      .poll(() => s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => win.isVisible())?.isFocused() ?? false), {
        message: 'the app’s window is the key window (when this fails the run is not in the foreground, or macOS did not give the window the focus, and main can have no focused contents)',
      })
      .toBe(true);
    await s.maws.app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((contents) => contents.getURL() === url)!.focus(), A);
    await expect.poll(() => pageA.evaluate(() => document.hasFocus()), { message: 'the page’s own witness: its document has the keyboard' }).toBe(true);
    await expect.poll(focused, { message: 'main’s focused contents are the page’s' }).toBe('Page A');

    await goToFile(s.maws.app);
    await expect.poll(() => s.page.evaluate(() => document.hasFocus() && (document.activeElement?.matches('[data-files-filter]') ?? false)), { message: 'the field is the active element of the app’s page, which has the keyboard' }).toBe(true);
    await expect.poll(focused, { message: 'main’s focused contents are the app’s page, no longer Page A’s' }).toBe('the app’s page');
  });
});

// Ticket 979: a session shown in the main column beside a page of the in-app browser that holds the keyboard is still the
// one being read. The keyboard is put in Page A as G6 puts it, and the witnesses are read first: the page's document has
// the focus, main's focused contents are the page's, the window is key and the app's document reports no focus.
// (Playwright emulates the focus of every page it attaches to, which would hide the misread, so the app's page has that
// taken off: a second CDP session sets it and unsets it, the state being the page's, not the session's.) Then a row lands
// in both sessions' transcripts: the one shown is marked seen at that row and never unread, the other goes unread, which
// says the rows were read. The signals themselves are counted where main receives them (`ipcMain._invokeHandlers`, as
// support/prestart.ts's tap): the keyboard passing to the page and back sends neither `session.setVisible` nor
// `attention.viewing`, and the control, the window losing the focus while the page holds the keyboard, sends both.
type FocusSignal = { visible: boolean; id: string } | { viewing: string | null };
function tapFocusSignals(s: Scene): Promise<void> {
  return s.maws.app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, ...args: unknown[]) => unknown;
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, Handler> })._invokeHandlers;
    if (!handlers) throw new Error('ipcMain keeps no _invokeHandlers map: the tap cannot wrap main’s handlers');
    const heard: unknown[] = [];
    (globalThis as unknown as { __focusSignals: unknown[] }).__focusSignals = heard;
    const tap = (channel: string, read: (input: { appSessionId: string | null; visible?: boolean }) => unknown) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`main has no handler on ${channel}`);
      handlers.set(channel, (event, ...args) => {
        heard.push(read(args[0] as { appSessionId: string | null; visible?: boolean }));
        return handler(event, ...args);
      });
    };
    tap('maws:cmd:session.setVisible', ({ appSessionId, visible }) => ({ id: appSessionId, visible }));
    tap('maws:cmd:attention.viewing', ({ appSessionId }) => ({ viewing: appSessionId }));
  });
}
const focusSignals = (s: Scene) => s.maws.app.evaluate(() => (globalThis as unknown as { __focusSignals: unknown[] }).__focusSignals) as Promise<FocusSignal[]>;

// A reply appended to a seeded session's transcript, as its engine would; the row's uuid.
function appendReply(s: Scene, engineId: string): string {
  const path = join(s.scratch.config, 'projects', s.repo.replace(/[^a-zA-Z0-9]/g, '-'), `${engineId}.jsonl`);
  const parentUuid = (JSON.parse(readFileSync(path, 'utf8').trim().split('\n').at(-1)!) as { uuid: string }).uuid;
  const uuid = randomUUID();
  const message = { id: `msg_${uuid.slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text: 'A reply.' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } };
  appendFileSync(path, `${JSON.stringify({ parentUuid, isSidechain: false, type: 'assistant', message, uuid, timestamp: new Date().toISOString(), cwd: s.repo, sessionId: engineId, version: '2.1.291' })}\n`);
  return uuid;
}

test('ticket 979: with the keyboard in a page of the in-app browser, the session shown beside it stays visible and viewed, and gets no unread mark', async () => {
  await browserScene(['979: the session read beside a page', '979: a session in no pane'], async (s) => {
    const [shown, other] = s.ids as [AppSessionId, AppSessionId];
    await tapFocusSignals(s);
    await show(s, shown);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, shown, A);
    const pageA = await pageAt(s, A);
    await expectOnPane(s, t, paneIn(panel), 'panel');
    const standing = async () => {
      const heard = await focusSignals(s);
      return { visible: heard.findLast((signal) => 'id' in signal && signal.id === shown), viewing: heard.findLast((signal) => 'viewing' in signal) };
    };
    await expect.poll(standing, { message: 'the session shown is visible and viewed' }).toEqual({ visible: { id: shown, visible: true }, viewing: { viewing: shown } });

    await activateForScene(s.maws.app, 'ticket 979');
    const key = () => s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => win.isVisible())?.isFocused() ?? false);
    await expect.poll(key, { message: 'the app’s window is the key window (when this fails the run is not in the foreground, or macOS did not give the window the focus)' }).toBe(true);
    const cdp = await s.page.context().newCDPSession(s.page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const before = (await focusSignals(s)).length;

    const focused = () => s.maws.app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL() ?? null);
    const appFocused = () => s.page.evaluate(() => document.hasFocus());
    const intoPageA = async () => {
      await s.maws.app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((contents) => contents.getURL() === url)!.focus(), A);
      await expect.poll(() => pageA.evaluate(() => document.hasFocus()), { message: 'the page’s own witness: its document has the keyboard' }).toBe(true);
      await expect.poll(focused, { message: 'main’s focused contents are the page’s' }).toBe(A);
      await expect.poll(appFocused, { message: 'the app’s document reports no focus' }).toBe(false);
      expect(await key(), 'the window is still the key window').toBe(true);
    };
    await intoPageA();

    const rowOf = async (id: AppSessionId) => {
      const record = value(await invoke(s.page, 'session.list', {})).sessions.find((session) => session.appId === id)!;
      return { unread: record.unread, seen: record.lastSeen.messageUuid as string | null };
    };
    const [seen] = [appendReply(s, s.scratch.engineIds[0]!), appendReply(s, s.scratch.engineIds[1]!)];
    await expect.poll(async () => (await rowOf(other)).unread, { timeout: 20_000, message: 'the session in no pane goes unread' }).toBe(true);
    await expect.poll(() => rowOf(shown), { timeout: 20_000, message: 'the session shown is seen at the new row, with no unread mark' }).toEqual({ unread: false, seen });

    await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => win.isVisible())!.webContents.focus());
    await expect.poll(appFocused, { message: 'the keyboard is back in the app’s page' }).toBe(true);
    await intoPageA();
    expect((await focusSignals(s)).slice(before), 'the keyboard passing to the page and back said nothing').toEqual([]);

    // the control: the window itself loses the focus, the keyboard being the page's
    await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => win.isVisible())!.blur());
    await expect.poll(async () => (await focusSignals(s)).slice(before, before + 2), { message: 'the window behind: neither visible nor viewed' }).toEqual([{ id: shown, visible: false }, { viewing: null }]);
  });
});
