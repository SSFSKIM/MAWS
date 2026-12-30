// RW10 G10, P4. Side threads beside a chat MAWS runs on B, used from A: a comment with its picture, a `/btw` taken
// further. The real app, B's real daemon and engine host, and replayed engines, each fork the next journal's. What A
// follows of B is read from main's own word on it (`remote.view`, null once main let the session go).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { NativeRoute } from '../test/support/rw/route';
import { startBrowserServer } from './support/browser-server';
import { launchMaws, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { chatText, composerOf, keepMainLines, main, mainSaid, quoting } from './support/remote-page';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { hideSideColumn, mainTabById, openSurface, sessionCards } from './support/shell';
import { SIDE_QUESTION, SIDE_QUESTION_ROWS, SideJournal } from './support/side-replay';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';

const CHAT = 'b0c0d0e0-0000-4000-8000-0000000000d1';
const COMMENTED = 'b0c0d0e0-0000-4000-8000-0000000000d2';
const PROMOTED = 'b0c0d0e0-0000-4000-8000-0000000000d3';
const LABEL = 'button “Increment”'; // the element commented on, on browser-server.ts's `/comment.html`
const COMMENT = 'Make this the primary button.';
const COMMENTED_REPLY = 'It is the primary button now.';
const GO_ON = 'And its focus ring?';
const HALF = 'The focus ring follows';
const WHOLE = 'The focus ring follows the primary colour too.';
const PROMOTED_REPLY = 'Continuing from the side question: the word was ZEBRA.';
const LINGER_MS = 10_000; // how long main keeps what no surface shows any more (UNSUBSCRIBE_LINGER_MS)

for (const carrier of ['direct', 'relay'] as const) {
  test(`RW10 G10: from A, side threads beside B’s chat, ${carrier}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-side-')));
    const aUserData = join(root, 'a');
    const cwd = join(root, 'checkout');
    for (const dir of [aUserData, cwd]) mkdirSync(dir);
    const site = await startBrowserServer();
    const pageUrl = site.url('/comment.html').replace('127.0.0.1', 'localhost');

    const chat = new SideJournal(CHAT, cwd);
    chat.turn(`ZEBRA it is. The [form](${pageUrl}) is up.`);
    chat.sideQuestions(SIDE_QUESTION_ROWS);
    const commented = new SideJournal(COMMENTED, cwd);
    const first = commented.prompt();
    commented.rename(LABEL); // a comment's thread is named by what it is about
    commented.reply(first, COMMENTED_REPLY);
    commented.completed(first);
    const second = commented.prompt();
    commented.reply(second, WHOLE, [HALF], () => commented.holdAtContextUsage()); // it writes on only when B is asked for its context
    commented.completed(second);
    const promoted = new SideJournal(PROMOTED, cwd);
    const third = promoted.prompt();
    promoted.rename('Side question');
    promoted.reply(third, PROMOTED_REPLY);
    promoted.completed(third);

    const route = new NativeRoute(`macos/${carrier}/quick`);
    let scene: RemoteScene | undefined;
    let client: MawsLaunch | undefined;
    try {
      const fixtures = [chat.write(root, 'chat'), commented.write(root, 'commented'), promoted.write(root, 'promoted')];
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { root: '/tmp', env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixtures.join(','), DISABLE_AUTOUPDATER: '1' }, prepare: trust(cwd) } });
      const { b } = scene;
      const env = { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A' };
      route.bindTarget(b.ref);
      await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
      const project = await b.request<{ id: string }>('session.projects.add', { directory: cwd });
      const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
      await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
      await b.request('session.start', { appSessionId: app, message: { content: 'Remember the word ZEBRA.', display: 'Remember the word ZEBRA.' }, options: {} });
      const status = (id: string) => b.request<{ process: string; turn: unknown; journalPath: string }>('session.status', { appSessionId: id }).catch(() => null);
      await expect.poll(async () => { const s = await status(app); return s && [s.process, s.turn]; }, { timeout: 60_000, message: b.log().slice(-3000) }).toEqual(['ready', null]);
      const inHand = (id: string) => expect.poll(async () => (await status(id))?.process, { timeout: 60_000 }).toBe('ready');
      // sminos on B says of a session, as it does once its engine has started, whose it is; until then nobody else may see it
      const listed = (engine: string, id: string, title: string) => scene!.sminos.list({ engine, app: id, owners: [scene!.member], project: 'notes', title, cwd });
      await listed(CHAT, app, 'Remember the word');

      let page!: Page;
      const said = () => `${mainSaid(page)}\nB:\n${b.log().slice(-3000)}`;
      const start = async () => {
        client = await launchMaws({ userData: aUserData, env });
        keepMainLines(client);
        page = client.page;
        await page.evaluate(() => {
          const w = window as unknown as { __held: Record<string, boolean>; __letGo: string[] };
          [w.__held, w.__letGo] = [{}, []];
          window.maws.on('remote.view', ({ appSessionId, view }) => {
            w.__held[appSessionId] = view !== null;
            if (view === null) w.__letGo.push(appSessionId);
          });
        });
        await expect.poll(async () => (await linkOf(page, b.ref))?.carrier, { timeout: 60_000 }).toBe(carrier);
      };
      const held = (id: string) => page.evaluate((bare) => (window as unknown as { __held: Record<string, boolean> }).__held[bare] ?? null, id); // the bridge says a machine's own ids
      const letGo = (id: string) => page.evaluate((bare) => (window as unknown as { __letGo: string[] }).__letGo.filter((each) => each === bare).length, id);
      const threadsOf = async (openedBy: string) => (await b.request<{ sessions: { appId: string; lineage?: { kind: string; parentAppSessionId: string; openedBy: string } }[] }>('session.list', {})).sessions.filter((r) => r.lineage?.parentAppSessionId === app && r.lineage.openedBy === openedBy).map((r) => r.appId);
      const written = async (id: string) => readFileSync((await status(id))!.journalPath, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { direction: string; frame: { type: string; message?: { content: unknown } } }).filter((row) => row.direction === 'out' && row.frame.type === 'user').map((row) => row.frame.message!.content);

      await start();
      await showProjectList(page);
      const group = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
      await expect(group).toBeVisible({ timeout: 60_000 });
      if ((await group.getAttribute('aria-expanded')) !== 'true') await group.locator('[data-project-line]').click();
      await openFolds(page, group);
      await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, app)}"]`).click({ timeout: 60_000 });
      await quoting(expect(chatText(page, 'ZEBRA it is.').first()).toBeVisible({ timeout: 60_000 }), said);
      const theme = carrier === 'relay' ? 'dark' : 'light';
      await page.evaluate<unknown, typeof theme>((t) => window.maws.invoke('settings.set', { theme: t }), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const picture = (what: string) => page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `side-${what}-${theme}.png`) });
      const panel = () => page.locator('[data-region="panel"]');
      const threadIn = (id: string) => page.locator(`[data-region="panel"] [data-side-thread-view="${addressOf(b.ref, id)}"]`);
      const pick = async () => {
        let view: Page | undefined;
        await expect.poll(() => (view = client!.app.windows().find((w) => w !== page && !w.isClosed() && w.url() === pageUrl)) !== undefined, { timeout: 30_000, message: said() }).toBe(true);
        await expect(view!.locator('#increment')).toBeVisible({ timeout: 30_000 }); // a load ends the pick
        await panel().locator('[data-browser-comment]').click();
        await expect(view!.locator('maws-comment-shield')).toBeAttached({ timeout: 15_000 });
        const box = await view!.locator('#increment').evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        await view!.mouse.move(box.x, box.y);
        await view!.mouse.down();
        await view!.mouse.up();
        const card = page.getByRole('dialog', { name: `Comment on ${LABEL}` });
        await expect(card).toBeVisible();
        return card;
      };

      let thread = '';
      await test.step('a comment with its picture opens a side thread there, in the card', async () => {
        await chatText(page, 'form').getByRole('link').or(main(page).getByRole('link', { name: 'form' })).first().click();
        await expect(panel().locator('[data-browser-chip] [data-forward-mark]')).toHaveText('forwarded from B', { timeout: 60_000 });
        const card = await pick();
        await quoting(expect(card.getByRole('img', { name: /^Screenshot · / })).toBeVisible({ timeout: 30_000 }), said);
        await expect(card.getByRole('checkbox', { name: 'Send to main' })).not.toBeChecked();
        await card.getByRole('textbox', { name: 'Comment' }).fill(COMMENT);
        await picture('comment');
        await card.getByRole('button', { name: 'Send' }).dblclick(); // pressed twice, one thread
        await expect.poll(async () => (thread = (await threadsOf('comment'))[0] ?? ''), { timeout: 60_000 }).not.toBe('');
        await inHand(thread);
        await listed(COMMENTED, thread, LABEL);
        await quoting(expect(card.getByText(COMMENTED_REPLY)).toBeVisible({ timeout: 60_000 }), said);
        await picture('card');
        expect(await threadsOf('comment')).toHaveLength(1);
        const [blocks] = (await written(thread)) as { type: string; text?: string; source?: { data: string } }[][];
        const crops = join(aUserData, 'browser', 'crops');
        expect(readdirSync(crops).map((name) => readFileSync(join(crops, name)).toString('base64'))).toContain(blocks![0]!.source!.data);
        expect(blocks![1]!.text).toContain(COMMENT);
        expect(JSON.stringify(blocks)).not.toContain(aUserData);
        expect(await held(thread)).toBe(true);
      });

      await test.step('beside the chat and in a tab it is held once, and stays held when either goes', async () => {
        const card = page.getByRole('dialog', { name: `Comment on ${LABEL}` });
        await card.getByRole('button', { name: 'Close' }).click();
        await main(page).locator(`[data-side-thread="${addressOf(b.ref, thread)}"]`).getByRole('button', { name: 'Open' }).click();
        await quoting(expect(threadIn(thread).getByText(COMMENTED_REPLY)).toBeVisible({ timeout: 30_000 }), said);
        await picture('pane');
        await threadIn(thread).getByRole('button', { name: 'Open as tab' }).click();
        const tab = mainTabById(page, `session:${addressOf(b.ref, thread)}`);
        await expect(tab).toBeVisible();
        await page.waitForTimeout(LINGER_MS + 2_000); // the pane draws it no more
        await menu(client!.app, 'tab.close');
        await expect(tab).toHaveCount(0);
        await expect(threadIn(thread).getByText(COMMENTED_REPLY)).toBeVisible();
        await page.waitForTimeout(LINGER_MS + 2_000); // no tab holds it any more
        expect([await held(thread), await letGo(thread)]).toEqual([true, 0]);
      });

      await test.step('a cut link while it runs: what it wrote meanwhile is there again, and nothing is asked twice', async () => {
        await threadIn(thread).getByRole('textbox', { name: 'Message' }).click();
        await page.keyboard.type(GO_ON);
        await page.keyboard.press('Enter');
        await quoting(expect(threadIn(thread).getByText(HALF)).toBeVisible({ timeout: 60_000 }), said);
        route.cut();
        await expect.poll(async () => (await linkOf(page, b.ref))?.state, { timeout: 60_000 }).not.toBe('up');
        await b.request('session.getContextUsage', { appSessionId: thread, detail: 'summary' });
        await expect.poll(async () => (await status(thread))?.turn, { timeout: 30_000 }).toBeNull();
        await picture('cut');
        route.restore();
        await quoting(expect(threadIn(thread).getByText(WHOLE)).toBeVisible({ timeout: 90_000 }), said);
        expect(await written(thread)).toHaveLength(2);
        expect(await letGo(thread)).toBe(0);
      });

      let taken = '';
      await test.step('a /btw taken further opens another, and the pane lets go of the first', async () => {
        await composerOf(page).click();
        await page.keyboard.type(`/btw ${SIDE_QUESTION}`);
        await page.keyboard.press('Enter');
        const card = sessionCards(page).locator('[data-btw-card="foot"]').or(main(page).locator('[data-btw-card="corner"]'));
        await quoting(expect(card.locator('[data-side-exchange="answered"]').first()).toContainText('ZEBRA', { timeout: 60_000 }), said);
        await card.getByRole('button', { name: 'Continue as thread' }).click();
        await expect.poll(async () => (taken = (await threadsOf('btw'))[0] ?? ''), { timeout: 60_000 }).not.toBe('');
        await inHand(taken);
        await listed(PROMOTED, taken, 'Side question');
        await quoting(expect(threadIn(taken).getByText(PROMOTED_REPLY)).toBeVisible({ timeout: 60_000 }), said);
        await picture('promoted');
        await expect.poll(() => letGo(thread), { timeout: LINGER_MS + 20_000 }).toBe(1);
        expect(await held(taken)).toBe(true);
      });

      await test.step('MAWS started again with the pane open: the thread is drawn and followed as before', async () => {
        await client!.cleanup();
        await start();
        await quoting(expect(threadIn(taken).getByText(PROMOTED_REPLY)).toBeVisible({ timeout: 90_000 }), said);
        await expect(panel().locator('[data-side-chip]')).toHaveCount(2, { timeout: 30_000 });
        await panel().locator(`[data-side-chip="${addressOf(b.ref, thread)}"]`).click();
        await quoting(expect(threadIn(thread).getByText(WHOLE)).toBeVisible({ timeout: 60_000 }), said);
        await quoting(expect(threadIn(thread).locator('[data-chip="anchor"]').first()).toBeVisible({ timeout: 60_000 }), said); // B's own word, past the copy kept here
        await picture('again');
        await hideSideColumn(page);
        await expect.poll(async () => [await held(thread), await held(taken)], { timeout: LINGER_MS + 20_000 }).toEqual([false, false]);
        expect(await held(app)).toBe(true);
      });

      if (carrier === 'direct') await test.step('B from before: it says to update it, and the comment goes to the chat', async () => {
        await b.restart({ env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.side-threads' } });
        await expect.poll(async () => { const link = await linkOf(page, b.ref); return link?.state === 'up' && link.capabilities?.includes('rl2.side-threads') === false; }, { timeout: 60_000 }).toBe(true);
        await openSurface(page, 'Browser');
        await panel().getByRole('button', { name: 'Load', exact: true }).click(); // a tab kept from before waits to be looked at
        const card = await pick();
        const box = card.getByRole('checkbox', { name: 'Send to main' });
        await expect(box).toBeChecked();
        await expect(box).toHaveAttribute('aria-disabled', 'true');
        await expect(box).toHaveAccessibleDescription('Can’t open a side thread on B yet. Update MAWS on B and try again.');
        await box.hover();
        await picture('older');
      });
    } catch (error) {
      if (client) {
        await client.page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `side-failed-${carrier}.png`) }).catch(() => undefined);
        console.log(await client.page.locator('body').ariaSnapshot().catch(() => ''));
      }
      throw error;
    } finally {
      await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => site.close(), () => rmSync(root, { recursive: true, force: true })]);
    }
  });
}
