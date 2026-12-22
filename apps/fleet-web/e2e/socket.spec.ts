// The rig's socket bridge (e2e/rig.ts), which M4's feed rides: what a page's WebSocket at the site's origin is sent, and
// the close the server's side makes, reach the page as they were made, a feed's 4403 among them. The hub's side here is
// the rig's test endpoint (e2e/hub.ts), a Worker in the same Miniflare.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { SITE } from './rig';

test.afterEach(({ rig }) => rig.upgradeTo(null));

/** Opens a socket at the site's own `wss://` origin, sends `lines` in turn, and answers what it heard and how it closed. */
const talk = (page: Page, lines: string[]) =>
  page.evaluate(
    (lines) =>
      new Promise<{ heard: string[]; closed: { code: number; reason: string } }>((done, fail) => {
        const socket = new WebSocket(`wss://${location.host}/rig/socket`);
        const heard: string[] = [];
        socket.onopen = () => lines.forEach((line) => socket.send(line));
        socket.onmessage = (event) => void heard.push(String(event.data));
        socket.onclose = (event) => done({ heard, closed: { code: event.code, reason: event.reason } });
        setTimeout(() => fail(new Error(`no close; heard ${JSON.stringify(heard)}`)), 10_000);
      }),
    lines,
  );

test('a server’s close code and reason reach the page through the rig, a 4403 among them, and a close with no code as one', async ({ page, rig }) => {
  rig.upgradeTo((request) => (request.path === '/rig/socket' ? rig.testSockets : null));
  await page.goto(`${SITE}/`);
  expect(await talk(page, ['hello', 'close 4403'])).toEqual({ heard: ['echo hello'], closed: { code: 4403, reason: 'closed by the test' } });
  expect(await talk(page, ['close'])).toEqual({ heard: [], closed: { code: 1005, reason: '' } });
});
