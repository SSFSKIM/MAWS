// RW9 F7: a folder on another machine from the pick to the chat, with every tool open in it at once
// (docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, "Parent-Level Acceptance"; the protocol is
// docs/protocol/folder-binding.md). e2e/remote.spec.ts plays each tool on its own; here one chat has a file with unsaved
// text, Source control, Review, a terminal, a page of its server and words in the box, and what goes wrong hits all of
// them together: the link, another folder in the place of this one, MAWS started again on either machine.
//
// The folder is a linked worktree with a space and letters beyond ASCII in its name. Its name holds MARK, which nothing
// that another member can read may hold before the chat starts: rosters, project lists, the hub's own files, both logs.
//
// B is a second machine on this computer, or on another one: MAWS_FAR (./support/rw/far-machine.ts), a Mac's app against a
// Linux host. MAWS_E2E_REAL_ENGINE=<path> has B run that engine in place of the recorded one: it starts through the
// folder's `enter`, and answers with nobody signed in, so no model is asked.
//
// Run by `pnpm e2e:remote` (MAWS_REMOTE_E2E=1), once a route. `[rw9-f7]` lines are its times.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { deskAt, ownPorts } from './support/remote-desk';
import { q, startScene, START_REPO, type Held } from './support/remote-folder';
import { chatText, composerOf, invoke, linesWith, quietPort, quoting } from './support/remote-page';
import { farMachine } from './support/rw/far-machine';
import { moveSideTab, sideColumn } from './support/shell';

test.skip(process.env.MAWS_REMOTE_E2E !== '1', 'the remote scenes run under pnpm e2e:remote (MAWS_REMOTE_E2E=1)');
test.setTimeout(900_000);

const MARK = 'f7zq';
const NAME = `Côté 작업 ${MARK}`;
const REPLY = 'Going on where everything is open.';
const ASKED = 'Go on with what is open here.';

for (const carrier of ['relay', 'direct'] as const) {
  test(`a folder’s whole life with everything open in it, over the ${carrier} route: a cut link, another folder in its place, both sides started again, and the chat`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-fl-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-fl-'));
    const held: Held = { scene: null, a: null };
    const far = await farMachine();
    const leaks = linesWith(MARK); // what the app writes, over both its starts
    let own: Awaited<ReturnType<typeof ownPorts>> | null = null;
    try {
      const engine = process.env.MAWS_E2E_REAL_ENGINE;
      const s = await startScene(carrier, (bHome, ground) => {
        ground.sh(`cd ${q(join(bHome, START_REPO))}
          git config user.name e2e; git config user.email e2e@example.invalid; git config commit.gpgsign false
          printf 'one\n' > other.txt; git add .; git commit -qm 'Second'
          git update-ref refs/remotes/origin/main HEAD; git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
          git worktree add -q -b side ${q(join(bHome, NAME))}`);
        return [{ folder: join(bHome, NAME), reply: REPLY }];
      }, held, { root, aUserData, shots: 'rw9-f7', trusted: [START_REPO], onLaunch: leaks.watch, ...(far && { far }), ...(engine !== undefined && { engine }) });
      const { b, ground, ways } = s;
      const ports = [await quietPort(), await quietPort()] as const;
      own = await ownPorts(ports, far !== undefined);
      const d = deskAt(s, held, NAME, ...ports);
      const { folder, said } = d;
      const took: Record<string, number> = {};
      const since = async (what: string, from: number, wait: Promise<unknown>) => {
        await wait;
        took[what] = Date.now() - from;
      };
      const inFolder = (script: string) => ground.sh(`cd ${q(folder)} && ${script}`);
      const noChat = async () => expect((await s.running()).filter(Boolean), 'no session on B').toEqual([]);
      let pid = '';
      /** Every page so far was B's own, asked for by its own name. */
      const itsOwn = () => expect([own!.asked, d.misnamed()], 'this Mac’s own ports are never asked, nor B’s by another name').toEqual([[], []]);
      const sameShell = async () => expect(await d.pid(), 'the same shell').toBe(pid);

      await test.step('all of it opens in the folder: a file with unsaved text, a terminal, a commit made there in the log, the change in Review, a page with its API and its socket on another port and a sign-in, words in the box', async () => {
        const from = Date.now();
        await since('folder', from, s.openFolder(NAME));
        await d.openFile();
        await d.typed('typed on A');
        await d.prompted();
        await d.shell('pwd');
        await d.printed(folder, 'the shell is in the folder');
        await d.shell("echo two > made.txt; git add made.txt; git commit -qm 'Made in the terminal'; echo changed there >> other.txt");
        await d.committed('Made in the terminal');
        await expect(d.tool('source-control').locator('[data-scm-where-branch]')).toContainText('side');
        await d.reviewed('other.txt', 'changed there');
        await d.serve();
        await d.browse();
        await d.page('B’s page');
        await d.signIn();
        await s.shot('1-the-page');
        await s.write(ASKED);
        pid = await d.pid();
        await d.show('files');
        await moveSideTab(s.page, 'Terminal', 'below'); // both in the picture
        await s.shot('1-everything-open');
        await noChat();
      });

      await test.step('the link cut: each says so and keeps what it shows; back, each goes on by itself', async () => {
        for (const way of ways) way.cut();
        await s.linkIs('not up');
        await d.is('away');
        await d.show('files');
        await d.save();
        await quoting(expect(d.viewer().getByRole('alert').filter({ hasText: 'Not saved' })).toBeVisible({ timeout: 90_000 }), said);
        await expect(d.firstLine()).toHaveText('typed on A');
        await s.shot('2-away');
        inFolder("git commit -q --allow-empty -m 'Made while A was away' && echo and again >> other.txt");
        const back = Date.now();
        for (const way of ways) way.restore();
        await s.linkIs('up');
        await since('backToHere', back, d.is('here'));
        await since('backToCommit', back, d.committed('Made while A was away'));
        await d.reviewed('other.txt', 'and again');
        await d.show('files');
        await expect(d.viewer(), 'still unsaved').toHaveAttribute('data-dirty', 'true');
        await d.save();
        await d.saved('typed on A\nfirst line\n');
        await d.reload();
        itsOwn();
        await sameShell();
        await expect(composerOf(s.page)).toContainText(ASKED);
      });

      await test.step('another folder in its place, of the same bytes: nothing lands in it, every tool says it in the same words, and one press sets all of them right', async () => {
        await d.typed('typed before the swap');
        d.swap('was');
        const planted = d.whole();
        await d.is('replaced');
        for (const id of ['files', 'source-control', 'review'] as const) {
          await d.show(id);
          await quoting(expect(d.tool(id).getByText('Another folder is here now').first(), id).toBeVisible({ timeout: 90_000 }), said);
        }
        // each act a person may still try
        await d.show('files');
        await expect(d.firstLine(), 'the text stays').toHaveText('typed before the swap');
        await d.save();
        await quoting(expect(d.viewer().getByText('Not saved: Another folder is here now')).toBeVisible({ timeout: 60_000 }), said);
        await composerOf(s.page).click();
        await s.page.keyboard.press('Enter');
        await s.page.waitForTimeout(3_000);
        await s.shot('3-another-folder');
        await noChat();
        expect(d.whole(), 'nothing landed in it').toBe(planted);
        await expect(composerOf(s.page), 'the words stay').toContainText(ASKED);
        await sideColumn(s.page).getByRole('button', { name: 'Open this one', exact: true }).first().click();
        await d.is('here');
        await d.committed('Made while A was away');
        await d.reviewed('other.txt', 'and again');
        await d.show('files');
        await quoting(expect(d.row('other.txt')).toBeVisible({ timeout: 60_000 }), said);
        await quoting(expect(d.controls().locator('[data-theirs-notice]'), 'the text is of the other folder’s file').toHaveText('Another folder is here now', { timeout: 60_000 }), said);
        await s.shot('4-this-one-opened');
        expect(d.whole(), 'opening it writes nothing either').toBe(planted);
        await d.save();
        await s.page.waitForTimeout(2_000);
        expect(d.whole(), 'nor does a Save, until the person keeps theirs').toBe(planted);
        await d.controls().getByRole('button', { name: 'Keep mine', exact: true }).click({ timeout: 60_000 });
        await d.save();
        await d.saved('typed before the swap\ntyped on A\nfirst line\n');
        await sameShell(); // and its server: they run on in the folder they were started in
        await d.reload();
      });

      await test.step('MAWS started again on B: unsaved text and all the rest are there, and work', async () => {
        await d.typed('typed before B started again');
        await b.restart();
        await s.linkIs('up');
        await d.is('here');
        await d.show('files');
        await expect(d.viewer()).toHaveAttribute('data-dirty', 'true');
        await d.save();
        await d.saved('typed before B started again\ntyped before the swap\ntyped on A\nfirst line\n');
        await sameShell();
        inFolder("git commit -q --allow-empty -m 'Made after B started again'");
        await d.committed('Made after B started again');
        await d.reload();
      });

      await test.step('and on A: the same tools, the same shell, the page, the words', async () => {
        const [tabs, load] = [await d.tabs(), await d.load()];
        await held.a!.cleanup();
        held.a = null;
        await s.launch();
        await d.is('here');
        await quoting(expect.poll(d.tabs, { timeout: 60_000 }).toEqual(tabs), said);
        await expect(composerOf(s.page)).toContainText(ASKED);
        await d.committed('Made after B started again');
        await d.show('files');
        await quoting(expect(d.viewer()).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
        await sameShell();
        await d.show('browser');
        await d.tool('browser').locator('[data-browser-page="suspended"]').getByRole('button').click();
        await d.loaded(load);
        itsOwn();
      });

      await test.step('nothing of the folder is where another member could read it', async () => {
        const lists = JSON.stringify([await invoke(s.page, 'org.rows', undefined), await invoke(s.page, 'org.projects', undefined), await b.request('session.projects.list')]);
        expect(lists).not.toContain(MARK);
        expect(ground.sh(`grep -rlaF ${MARK} ${q(join(b.userData, 'mawsd'))} || true`).split('\n').filter((path) => /\.log$|listings\.json$/.test(path)), 'B’s log, and what it lists at the hub').toEqual([]);
        const hold = (dir: string) => execFileSync('/bin/bash', ['-c', 'grep -rlaF "$1" "$2" || true', '-', MARK, dir], { encoding: 'utf8' }).split('\n').filter(Boolean);
        for (const hub of readdirSync(tmpdir()).filter((name) => name.startsWith('endpoint-hub-'))) expect(hold(join(tmpdir(), hub)), 'the hub’s own files').toEqual([]);
        expect(hold(join(aUserData, 'mawsd')).filter((path) => path.endsWith('.log')), 'A’s log').toEqual([]);
        expect(leaks.said, 'and what the app wrote since its first start').toEqual([]);
      });

      await test.step('Send: one chat in that folder, the words in it once, and all that was open goes on', async () => {
        await d.typed('typed before the chat');
        const [loads, load] = [d.asks(), await d.load()];
        await composerOf(s.page).click();
        const from = Date.now();
        await s.page.keyboard.press('Enter');
        const app = await s.session(0);
        await since('sendToChat', from, s.moved(app));
        await quoting(expect(chatText(s.page, ASKED).first()).toBeVisible({ timeout: 60_000 }), said);
        if (engine !== undefined) {
          const pid = (await b.request<{ appSessionId: string; pid: number | null }[]>('engine.sessions')).find((one) => one.appSessionId === app)?.pid;
          const [stands, is] = inFolder(`stat -Lc %i /proc/${pid}/cwd 2>/dev/null || lsof -a -p ${pid} -d cwd -Fi | sed -n 's/^i//p'; ls -di . | awk '{ print $1 }'`).split('\n');
          expect(stands, 'the engine’s own process stands in the folder').toBe(is);
        }
        if (engine === undefined) await quoting(expect(chatText(s.page, REPLY).first()).toBeVisible({ timeout: 60_000 }), said);
        await quoting(expect.poll(() => s.written(app), { timeout: 60_000 }).toHaveLength(1), said);
        expect(await s.directory(app)).toBe(folder);
        expect(await s.registered(), 'the worktree is registered nowhere').not.toContain(folder);
        expect((await s.running()).filter(Boolean)).toHaveLength(1);
        expect([d.asks(), await d.load()], 'the page is not loaded again').toEqual([loads, load]);
        await d.show('files');
        await expect(d.viewer()).toHaveAttribute('data-dirty', 'true');
        await s.shot('5-the-chat');
        const was = ground.read(d.at('notes.txt'));
        await d.save();
        await d.saved(`typed before the chat\n${was}`);
        await sameShell();
        inFolder("git commit -q --allow-empty -m 'Made beside the chat'");
        await d.committed('Made beside the chat');
        await d.reload();
        itsOwn();
      });
      console.log(`[rw9-f7] ${carrier} on ${process.platform}${far ? ' against another computer' : ''}, ms: ${JSON.stringify(took)}`);
    } finally {
      await held.a?.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit')).catch(() => {}); // or unsaved text keeps it
      await held.a?.cleanup();
      await held.scene?.stop();
      far?.close();
      own?.close();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}
