// The usage control and its accounts, the whole path in one launch (W6, E1; UX wave U7b, O-47, docs/doperpowers/plans/
// 2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M7 and M8): the title bar's ring reads ClaudeUsage's files, its
// popover's "Usage settings" opens the panel at Settings › Usage, and Route there asks, posts to ClaudeUsage's control
// route and shows its answer, a refusal included. The accounts' order and marks, the actions with and without the route,
// the hand-off and the empty state are UsageRing.test.tsx's and UsagePanel.test.tsx's; the files and their watcher
// claude-usage-reader.test.ts's; the route's client claude-usage-control.test.ts's.
// The built app on C5's stub scenario (`nine-sessions.json`, manual clock) with MAWS_CLAUDE_USAGE_DIR on this spec's own
// temporary copy of the committed ClaudeUsage fixture, every `recordedAt` and `resetsAt` moved by one offset so its newest
// reading is two minutes old (C7's recipe, e2e/statusline.spec.ts): five accounts `1@` to `5@example.test`, drain target
// `2aca3c4b…` = 3@ (not manual). The owner's ClaudeUsage directory is never read. The control route is a stub on a loopback
// port of this process (MAWS_CLAUDE_USAGE_CONTROL_URL); under MAWS_E2E main reaches no other port, so the owner's relay is
// never called, and main answers `/usr/bin/open` without running it, so nothing activates the owner's ClaudeUsage.
import { settingsDialog, usageRing } from './support/shell';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchMaws, REPO_ROOT } from './support/launch';

let scratch: string;
let usageDir: string;

test.beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-w6-usage-'));
  usageDir = join(scratch, 'claude-usage');
  cpSync(join(REPO_ROOT, 'test/fixtures/claude-usage'), usageDir, { recursive: true });
  const history = join(usageDir, 'history');
  const files = readdirSync(history).map((name) => join(history, name));
  const rows = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
  const newest = Math.max(...files.flatMap((file) => rows(file).map((row) => Date.parse(row.recordedAt as string))));
  const offset = Date.now() - 2 * 60_000 - newest;
  const shift = (at: unknown) => new Date(Date.parse(at as string) + offset).toISOString().replace('.000Z', 'Z');
  for (const file of files) writeFileSync(file, rows(file).map((row) => JSON.stringify({ ...row, recordedAt: shift(row.recordedAt), resetsAt: shift(row.resetsAt) })).join('\n') + '\n');
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const popoverOf = (page: Page) => page.getByRole('dialog', { name: 'Usage', exact: true });
// Settings › Usage: the whole panel, in the Settings dialog
const panelOf = (page: Page) => settingsDialog(page).locator('[data-usage-panel]');
const accountIn = (scope: Locator, email: string) => scope.locator(`[data-account][aria-label="${email}"]`);
// The popover's link opens Settings at Usage and closes the popover.
async function usageSettings(page: Page): Promise<Locator> {
  await popoverOf(page).getByRole('button', { name: 'Usage settings', exact: true }).click();
  await expect(popoverOf(page)).toHaveCount(0);
  await expect(settingsDialog(page)).toBeVisible();
  await expect(settingsDialog(page).getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Usage', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(panelOf(page)).toBeVisible();
  return panelOf(page);
}

// W6 route executor: ClaudeUsage's control route, as a stub of its contract on a loopback port of this process, with a
// token in this test's own copy of the fixture. It answers the state with routing ready, accepts a route and answers its
// drain target (writing nothing, so what the panel shows at once comes from that answer), refuses a route to 4@ as at
// its limit, and toggles the panel; it records every request. UX wave U7b (O-47): the actions are Settings › Usage's,
// reached from the ring's popover; a confirmation's sheet opens over the Settings dialog, which stays when it closes.
test('usage: with ClaudeUsage’s control route (a stub), the actions enable, Route asks and posts, and a refusal shows its message', async () => {
  test.setTimeout(120_000);
  writeFileSync(join(usageDir, 'control-token'), 'e2e-control-token\n');
  const accounts = JSON.parse(readFileSync(join(usageDir, 'accounts.json'), 'utf8')) as { uuid: string; email: string }[];
  const uuidOf = (email: string) => accounts.find((a) => a.email === email)!.uuid;
  const seen: { method: string; path: string; authorization: string | undefined; body: unknown }[] = [];
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (text += chunk));
    req.on('end', () => {
      const body = (text ? JSON.parse(text) : null) as { uuid?: string } | null;
      seen.push({ method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization, body });
      if (req.headers.authorization !== 'Bearer e2e-control-token') return send(res, 401, { ok: false, reason: 'unauthorized', message: 'wrong token' });
      const key = `${req.method} ${req.url}`;
      if (key === 'GET /claudeusage/state') {
        return send(res, 200, {
          version: 1,
          updatedAt: new Date().toISOString(),
          routing: { enabled: true, ready: true, port: 8641, drainTarget: uuidOf('3@example.test'), drainTargetIsManual: false },
          accounts: accounts.map((a) => ({
            uuid: a.uuid,
            email: a.email,
            status: 'ready',
            statusMessage: 'Ready',
            isActive: false,
            isRoutingHere: a.email === '3@example.test',
            canRoute: a.email !== '3@example.test' && a.email !== '2@example.test', // ClaudeUsage's own word: 2@ may not take requests
            needsReconnect: false,
            canReconnect: false,
            canRemove: true,
          })),
          codex: [],
        });
      }
      if (key === 'POST /claudeusage/route') {
        if (body?.uuid === uuidOf('4@example.test')) return send(res, 409, { ok: false, reason: 'unusable', message: '4@example.test is at its limit until its five-hour window resets' });
        return send(res, 200, { ok: true, drainTarget: body?.uuid, drainTargetIsManual: true });
      }
      if (key === 'POST /claudeusage/panel') return send(res, 200, { ok: true, shown: true });
      send(res, 404, { error: 'not_found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const maws = await launchMaws({ env: { MAWS_SESSION_SOURCE: `stub:${join(REPO_ROOT, 'test/fixtures/shell/nine-sessions.json')}`, MAWS_SCENARIO_CLOCK: 'manual', MAWS_CLAUDE_USAGE_DIR: usageDir, MAWS_CLAUDE_USAGE_CONTROL_URL: url } });
  const { page } = maws;
  try {
    // the fixture's files, read by main: 3@ routes, its most binding limit the Fable week at 82 %, its five hours at 53 %
    await expect(usageRing(page)).toHaveAttribute('data-usage-ring', '82');
    await usageRing(page).click();
    await expect(popoverOf(page)).toBeVisible();
    const panel = await usageSettings(page); // the panel, in Settings › Usage
    await expect(accountIn(panel, '3@example.test').getByRole('meter', { name: 'Five-hour usage', exact: true })).toHaveAttribute('aria-valuenow', '53');

    // The actions enable once main has the state, under no hint, each account's as ClaudeUsage says: not 2@'s Route.
    for (const email of ['1@example.test', '4@example.test', '5@example.test']) await expect(accountIn(panel, email).getByRole('button', { name: 'Route requests here' })).toBeEnabled();
    await expect(accountIn(panel, '2@example.test').getByRole('button', { name: 'Route requests here' })).toBeDisabled();
    for (const button of await panel.getByRole('button', { name: 'Remove account…', exact: true }).all()) await expect(button).toBeEnabled();
    await expect(panel.getByRole('button', { name: 'Add account…', exact: true })).toBeEnabled();
    await expect(panel.locator('[data-controls-hint]')).toHaveCount(0);
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect([s.method, s.path, s.authorization]).toEqual(['GET', '/claudeusage/state', 'Bearer e2e-control-token']);

    // Route asks first, with the panel's warning; confirmed, it posts, and Settings is still open with 1@ routing.
    await accountIn(panel, '1@example.test').getByRole('button', { name: 'Route requests here' }).click();
    const sheet = page.getByRole('dialog', { name: 'Route requests to 1@example.test?' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Existing sessions move at their next request, which rebuilds their prompt cache.');
    expect(seen.some((s) => s.method === 'POST')).toBe(false);
    await sheet.getByRole('button', { name: 'Route requests here' }).click();
    await expect(sheet).toBeHidden();
    await expect(settingsDialog(page), 'the sheet closed over Settings, which stays').toBeVisible();
    await expect(panel).toBeVisible();
    await expect(accountIn(panel, '1@example.test')).toContainText('Routing here · chosen in ClaudeUsage');
    await expect(accountIn(panel, '3@example.test')).not.toContainText('Routing here');
    expect(seen.filter((s) => s.method === 'POST')).toEqual([{ method: 'POST', path: '/claudeusage/route', authorization: 'Bearer e2e-control-token', body: { uuid: uuidOf('1@example.test') } }]);

    // A refusal: the panel's notice is ClaudeUsage's message, and 1@ still routes.
    await accountIn(panel, '4@example.test').getByRole('button', { name: 'Route requests here' }).click();
    await page.getByRole('dialog', { name: 'Route requests to 4@example.test?' }).getByRole('button', { name: 'Route requests here' }).click();
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-controls-hint]')).toHaveText('4@example.test is at its limit until its five-hour window resets');
    await expect(accountIn(panel, '1@example.test')).toContainText('Routing here');

    // Open ClaudeUsage opens ClaudeUsage's own panel through the route: no activation and no instruction.
    await panel.getByRole('button', { name: 'Open ClaudeUsage ↗' }).click();
    await expect.poll(() => seen.filter((s) => s.path === '/claudeusage/panel').length).toBe(1);
    await expect(panel.getByRole('status')).toHaveText('Waiting for ClaudeUsage…');
    await expect(page.getByText('ClaudeUsage is in the menu bar · click its icon', { exact: true })).toHaveCount(0);
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
