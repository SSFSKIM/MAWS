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
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { B_NAME } from './support/remote-scene';
import { q, startScene, START_REPO, type Held } from './support/remote-folder';
import { chatText, composerOf, invoke, main, mainSaid, quietPort, quoting, shownTerminal, terminalRows, terminalSaid, typeInTerminal } from './support/remote-page';
import { farMachine } from './support/rw/far-machine';
import { moveSideTab, openSurface, sideColumn, surface } from './support/shell';

test.skip(process.env.MAWS_REMOTE_E2E !== '1', 'the remote scenes run under pnpm e2e:remote (MAWS_REMOTE_E2E=1)');
test.setTimeout(900_000);

const MARK = 'f7zq';
const NAME = `Côté 작업 ${MARK}`;
const REPLY = 'Going on where everything is open.';
const ASKED = 'Go on with what is open here.';
// Says where it stands and how it was asked; `/journey` tells its pages from any other in the app
const SERVER = `import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
const [, , port, asked] = process.argv;
createServer((req, res) => {
  appendFileSync(asked, req.url + '\\n');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<title>Dev server</title><h1>Served from ' + process.cwd() + '</h1>');
}).listen(Number(port), '127.0.0.1', () => console.log('ready-on-' + port));
`;

for (const carrier of ['relay', 'direct'] as const) {
  test(`a folder’s whole life with everything open in it, over the ${carrier} route: a cut link, another folder in its place, both sides started again, and the chat`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-fl-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-fl-'));
    const held: Held = { scene: null, a: null };
    const far = await farMachine();
    let decoy: Server | null = null;
    try {
      const engine = process.env.MAWS_E2E_REAL_ENGINE;
      const s = await startScene(carrier, (bHome, ground) => {
        const repo = join(bHome, START_REPO);
        ground.sh(`cd ${q(repo)}
          git config user.name e2e; git config user.email e2e@example.invalid; git config commit.gpgsign false
          printf 'one\\n' > other.txt; git add .; git commit -qm 'Second'
          git update-ref refs/remotes/origin/main HEAD; git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
          git worktree add -q -b side ${q(join(bHome, NAME))}`);
        return [{ folder: join(bHome, NAME), reply: REPLY }];
      }, held, { root, aUserData, shots: 'rw9-f7', ...(far && { far }), ...(engine !== undefined && { engine }) });
      const { b, bHome, ground, said: paneIs, ways } = s;
      const folder = join(bHome, NAME);
      const at = (name: string) => join(folder, name);
      const asked = join(ground.root, 'asked.log');
      const server = join(ground.root, 'server.mjs');
      ground.sh(`cat > ${q(server)} <<'END'\n${SERVER}END`);
      const port = await quietPort();
      if (far) {
        // this Mac's own port under the same number, which no page of B's may ever reach
        decoy = createServer((_req, res) => res.end('this Mac’s own port'));
        await new Promise<void>((done) => decoy!.listen(port, '127.0.0.1', done));
      }
      const took: Record<string, number> = {};
      const timed = async (what: string, wait: Promise<unknown>, from = Date.now()) => {
        await quoting(wait, said);
        took[what] = Date.now() - from;
      };

      // ---- what is open, on the page as it is now
      const tool = (id: string) => surface(s.page, id);
      const [files, scm, review, web] = ['files', 'source-control', 'review', 'browser'].map((id) => () => tool(id)) as [() => ReturnType<typeof tool>, () => ReturnType<typeof tool>, () => ReturnType<typeof tool>, () => ReturnType<typeof tool>];
      const viewer = () => s.page.locator(`[data-file-viewer][data-path="${at('notes.txt')}"]:visible`).first();
      const line = (is: string) => main(s.page).locator(`[data-place-line="${is}"]`);
      let terminal = '';
      const said = async () => {
        const of = async (id: string) => `${id}: ${(await tool(id).innerText({ timeout: 500 }).catch(() => 'not shown')).slice(0, 500)}`;
        return `${(await Promise.all(['files', 'source-control', 'review', 'terminal', 'browser'].map(of))).join('\n')}\n${terminal === '' ? '' : await terminalSaid(s.page, terminal)}\nthe file: ${(await viewer().innerText({ timeout: 500 }).catch(() => 'not shown')).slice(0, 300)}\n${await paneIs()}`;
      };
      const typed = async (text: string) => {
        await openSurface(s.page, 'Files');
        await viewer().locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
        await s.page.keyboard.press('Meta+ArrowLeft');
        await s.page.keyboard.type(text);
        await s.page.keyboard.press('Enter');
        await expect(viewer()).toHaveAttribute('data-dirty', 'true');
      };
      const save = () => viewer().locator('[data-editor-controls]').getByRole('button', { name: 'Save', exact: true }).click({ timeout: 60_000 });
      const saved = async (text: string) => {
        await quoting(expect.poll(() => ground.read(at('notes.txt')), { timeout: 60_000, message: 'the text is on B' }).toBe(text), said);
        await quoting(expect(viewer()).toHaveAttribute('data-dirty', 'false', { timeout: 30_000 }), said);
      };
      const shell = async (script: string) => {
        await openSurface(s.page, 'Terminal');
        terminal = await shownTerminal(s.page);
        await typeInTerminal(s.page, terminal, script);
      };
      const prompted = async () => {
        await openSurface(s.page, 'Terminal');
        terminal = await shownTerminal(s.page);
        await quoting(expect.poll(async () => (await terminalRows(s.page, terminal)).some((row) => row.trim() !== ''), { timeout: 60_000, message: 'the shell draws its prompt' }).toBe(true), said);
      };
      const says = (text: string, what: string) => quoting(expect.poll(async () => (await terminalRows(s.page, terminal)).join(''), { timeout: 60_000, message: what }).toContain(text), said);
      let marks = 0;
      const pidOf = async () => {
        const mark = `is${++marks}`;
        await shell(`echo ${mark}-$$-`);
        const found = async () => new RegExp(`${mark}-(\\d+)-`).exec((await terminalRows(s.page, terminal)).join(''))?.[1];
        await quoting(expect.poll(found, { timeout: 60_000, message: 'the shell says which it is' }).toBeDefined(), said);
        return (await found())!;
      };
      const commitRow = (subject: string) => scm().locator('[data-scm-commit]').filter({ hasText: subject });
      const committed = async (subject: string) => {
        await openSurface(s.page, 'Source control');
        await quoting(expect(commitRow(subject), `“${subject}” is in the log`).toBeVisible({ timeout: 90_000 }), said);
      };
      const changed = (name: string) => review().locator(`[data-review-file="${name}"]`);
      const reviewed = async (name: string, text: string) => {
        await openSurface(s.page, 'Review');
        await quoting(expect(changed(name).getByText(text)).toBeVisible({ timeout: 90_000 }), said);
      };
      const served = async () =>
        await held.a!.app.evaluate(async ({ webContents }) => {
          const view = webContents.getAllWebContents().find((w) => w.getURL().includes('/journey'));
          return view === undefined ? '' : ((await view.executeJavaScript('document.body ? document.body.innerText : ""', true)) as string);
        }).catch(() => '');
      const page = async (what: string) => quoting(expect.poll(served, { timeout: 60_000, message: what }).toContain(`Served from ${folder}`), said);
      const asks = () => (ground.read(asked) ?? '').split('\n').filter(Boolean).length;
      const reload = async () => {
        await openSurface(s.page, 'Browser');
        const before = asks();
        await web().getByRole('button', { name: 'Reload page' }).click();
        await quoting(expect.poll(asks, { timeout: 60_000, message: 'B’s server is asked again' }).toBeGreaterThan(before), said);
        await page('its page');
      };
      /** Every byte and every commit of what is at the path now. */
      const whole = () => ground.sh(`cd ${q(folder)} && find . -type f -print0 | sort -z | xargs -0 cksum; git log --format=%H -5; git status --porcelain`);

      await test.step('all of it opens in the folder: a file with unsaved text, a terminal, a commit made there in the log, the change in Review, a page, words in the box', async () => {
        const from = Date.now();
        await s.openFolder(NAME);
        took.folder = Date.now() - from;
        const row = (name: string) => files().locator(`[role="treeitem"][data-path="${name === '' ? folder : at(name)}"]`);
        await expect(async () => {
          if ((await row('').getAttribute('aria-expanded')) !== 'true') await row('').click();
          await expect(row('notes.txt')).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 30_000 });
        await row('notes.txt').click();
        await quoting(expect(viewer()).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
        await typed('typed on A');
        await prompted();
        await shell('pwd');
        await says(folder, 'the shell is in the folder');
        await shell("echo two > made.txt; git add made.txt; git commit -qm 'Made in the terminal'; echo changed there >> other.txt");
        await committed('Made in the terminal');
        await expect(scm().locator('[data-scm-where-branch]')).toContainText('side');
        await reviewed('other.txt', 'changed there');
        await shell(`${q(ground.node)} ${q(server)} ${port} ${q(asked)} &`);
        await says(`ready-on-${port}`, 'the server listens');
        await openSurface(s.page, 'Browser');
        await web().getByRole('combobox', { name: 'Address' }).click();
        await s.page.keyboard.type(`localhost:${port}/journey`);
        await s.page.keyboard.press('Enter');
        await page('B’s page');
        await s.write(ASKED);
        await openSurface(s.page, 'Files');
        await moveSideTab(s.page, 'Terminal', 'below').catch(() => {}); // both in the picture
        await s.shot('1-everything-open');
        expect((await s.running()).filter(Boolean), 'no session was made for any of it').toEqual([]);
      });
      const pid = await pidOf();

      await test.step('the link cut: each says so and keeps what it shows; back, each goes on by itself', async () => {
        for (const way of ways) way.cut();
        await s.linkIs('not up');
        await quoting(expect(line('away')).toBeVisible({ timeout: 90_000 }), said);
        await openSurface(s.page, 'Files');
        await save();
        await quoting(expect(viewer().getByRole('alert')).toBeVisible({ timeout: 90_000 }), said);
        await expect(viewer().locator('.cm-content .cm-line').first()).toHaveText('typed on A');
        await s.shot('2-away');
        ground.sh(`cd ${q(folder)} && git commit -q --allow-empty -m 'Made while A was away' && echo and again >> other.txt`);
        const back = Date.now();
        for (const way of ways) way.restore();
        await s.linkIs('up');
        await timed('backToHere', expect(line('here')).toBeVisible({ timeout: 90_000 }), back);
        await committed('Made while A was away');
        took.backToCommit = Date.now() - back;
        await reviewed('other.txt', 'and again');
        await openSurface(s.page, 'Files');
        await expect(viewer(), 'still unsaved').toHaveAttribute('data-dirty', 'true');
        await save();
        await saved('typed on A\nfirst line\n');
        await reload();
        expect(await pidOf(), 'the same shell').toBe(pid);
        await expect(composerOf(s.page)).toContainText(ASKED);
      });

      await test.step('another folder in its place, of the same bytes: nothing lands in it, every tool says it in the same words, and one press sets all of them right', async () => {
        await typed('typed before the swap');
        ground.sh(`cd ${q(bHome)} && cp -a ${q(NAME)} next && mv ${q(NAME)} ${q(join(ground.root, 'was'))} && mv next ${q(NAME)}`);
        const planted = whole();
        await quoting(expect(line('replaced')).toBeVisible({ timeout: 90_000 }), said);
        for (const name of ['Files', 'Source control', 'Review'] as const) {
          await openSurface(s.page, name);
          await quoting(expect(tool(name === 'Files' ? 'files' : name === 'Review' ? 'review' : 'source-control').getByText('Another folder is here now').first(), name).toBeVisible({ timeout: 90_000 }), said);
        }
        // each act a person may still try
        await openSurface(s.page, 'Files');
        await expect(viewer().locator('.cm-content .cm-line').first(), 'the text stays').toHaveText('typed before the swap');
        await save().catch(() => {});
        await composerOf(s.page).click();
        await s.page.keyboard.press('Enter');
        await openSurface(s.page, 'Terminal');
        await s.page.waitForTimeout(3_000);
        await openSurface(s.page, 'Files');
        await s.shot('3-another-folder');
        expect((await s.running()).filter(Boolean), 'no chat').toEqual([]);
        expect(whole(), 'nothing landed in it').toBe(planted);
        await expect(composerOf(s.page), 'the words stay').toContainText(ASKED);
        await sideColumn(s.page).getByRole('button', { name: 'Open this one', exact: true }).first().click();
        await quoting(expect(line('here')).toBeVisible({ timeout: 60_000 }), said);
        await committed('Made while A was away');
        await reviewed('other.txt', 'and again');
        await openSurface(s.page, 'Files');
        await quoting(expect(files().locator(`[role="treeitem"][data-path="${at('other.txt')}"]`)).toBeVisible({ timeout: 60_000 }), said);
        await quoting(expect(viewer().locator('[data-theirs-notice]'), 'the text is of the other folder’s file').toHaveText('Another folder is here now', { timeout: 60_000 }), said);
        await s.shot('4-this-one-opened');
        expect(whole(), 'opening it writes nothing either').toBe(planted);
        await save();
        await viewer().locator('[data-editor-controls]').getByRole('button', { name: 'Keep mine', exact: true }).click({ timeout: 60_000 });
        await save();
        await saved('typed before the swap\ntyped on A\nfirst line\n');
        await reload(); // its server runs on in the folder it was started in
        expect(await pidOf(), 'the same shell').toBe(pid);
      });

      await test.step('MAWS started again on B: unsaved text and all the rest are there, and work', async () => {
        await typed('typed before B started again');
        await b.restart();
        await s.linkIs('up');
        await quoting(expect(line('here')).toBeVisible({ timeout: 90_000 }), said);
        await expect(viewer()).toHaveAttribute('data-dirty', 'true');
        await save();
        await saved('typed before B started again\ntyped before the swap\ntyped on A\nfirst line\n');
        expect(await pidOf(), 'the same shell').toBe(pid);
        await shell("git commit -qam 'Made after B started again'");
        ground.sh(`cd ${q(folder)} && git commit -q --allow-empty -m 'And one in this folder'`); // the shell stands in the folder that was moved, of the same worktree
        await committed('And one in this folder');
        await reload();
      });

      await test.step('and on A: the same tools, the same shell, the page, the words', async () => {
        const tabs = await tabNames(s.page);
        await held.a!.cleanup();
        held.a = null;
        await s.launch();
        await quoting(expect(line('here')).toBeVisible({ timeout: 90_000 }), said);
        await quoting(expect.poll(() => tabNames(s.page), { timeout: 60_000 }).toEqual(tabs), said);
        await expect(composerOf(s.page)).toContainText(ASKED);
        await committed('And one in this folder');
        await openSurface(s.page, 'Files');
        await quoting(expect(viewer()).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
        expect(await pidOf(), 'the same shell').toBe(pid);
        await openSurface(s.page, 'Browser');
        const before = asks();
        await web().locator('[data-browser-page="suspended"]').getByRole('button').click();
        await quoting(expect.poll(asks, { timeout: 60_000 }).toBeGreaterThan(before), said);
        await page('B’s page after the restart');
      });

      await test.step('nothing of the folder is where another member could read it', async () => {
        const lists = JSON.stringify([await invoke(s.page, 'org.rows', undefined), await invoke(s.page, 'org.projects', undefined), await b.request('session.projects.list')]);
        expect(lists).not.toContain(MARK);
        expect(ground.sh(`grep -rlaF ${MARK} ${q(join(b.userData, 'mawsd'))} || true`).split('\n').filter((path) => /\.log$|listings\.json$/.test(path)), 'B’s log and what it lists at the hub').toEqual([]);
        const kept = (dir: string) => execFileSync('/bin/bash', ['-c', 'grep -rlaF "$1" "$2" || true', '-', MARK, dir], { encoding: 'utf8' }).split('\n').filter(Boolean);
        for (const hub of readdirSync(tmpdir()).filter((name) => name.startsWith('endpoint-hub-'))) expect(kept(join(tmpdir(), hub)), 'the hub’s own files').toEqual([]);
        expect(kept(join(aUserData, 'mawsd')).filter((path) => path.endsWith('.log')), 'A’s log').toEqual([]);
        expect(mainSaid(s.page)).not.toContain(MARK);
      });

      await test.step('Send: one chat in that folder, the words in it once, and all that was open goes on', async () => {
        await typed('typed before the chat');
        const loads = asks();
        await composerOf(s.page).click();
        const from = Date.now();
        await s.page.keyboard.press('Enter');
        const app = await s.session(0);
        await s.moved(app);
        took.sendToChat = Date.now() - from;
        await quoting(expect(chatText(s.page, ASKED).first()).toBeVisible({ timeout: 60_000 }), said);
        if (engine === undefined) await quoting(expect(chatText(s.page, REPLY).first()).toBeVisible({ timeout: 60_000 }), said);
        await quoting(expect.poll(() => s.written(app), { timeout: 60_000 }).toHaveLength(1), said);
        expect(await s.directory(app)).toBe(folder);
        expect((await s.running()).filter(Boolean)).toHaveLength(1);
        expect(await served(), 'the page stays').toContain(`Served from ${folder}`);
        expect(asks(), 'and is not loaded again').toBe(loads);
        await openSurface(s.page, 'Files');
        await expect(viewer()).toHaveAttribute('data-dirty', 'true');
        await s.shot('5-the-chat');
        const was = ground.read(at('notes.txt'));
        await save();
        await saved(`typed before the chat\n${was}`);
        expect(await pidOf(), 'the same shell').toBe(pid);
        ground.sh(`cd ${q(folder)} && git commit -q --allow-empty -m 'Made beside the chat'`);
        await committed('Made beside the chat');
        await reviewed('other.txt', 'and again').catch(async () => { await openSurface(s.page, 'Review'); await expect(review()).toBeVisible(); });
        await reload();
      });
      console.log(`[rw9-f7] ${carrier} on ${process.platform}${far ? ' against another computer' : ''}, ms: ${JSON.stringify(took)}`);
    } finally {
      await held.a?.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit')).catch(() => {}); // or unsaved text keeps it
      await held.a?.cleanup();
      await held.scene?.stop();
      far?.close();
      decoy?.close();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

const tabNames = (page: Page) => sideColumn(page).locator('[data-side-strip] [role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent ?? '').sort());
