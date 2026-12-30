// RW9 F7: what e2e/remote-folder.spec.ts, the journey a gate runs, has no minutes for (docs/doperpowers/ledgers/
// 2026-12-30-rw9-f7-integrated-proof.md): the right to a folder taken away with everything open in it, what a machine's
// pages stored going with its owner and its enrollment, and each tool timed beside itself in a session, quiet and beside a
// large transfer. Run by hand, after scripts/e2e-build.sh plain:
//   MAWS_REMOTE_E2E=1 npx playwright test e2e/remote-folder-more.spec.ts
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { NativeRoute } from '../test/support/rw/route';
import { deskAt } from './support/remote-desk';
import { q, startScene, type Ground, type Held, type SceneOptions } from './support/remote-folder';
import { addressOf } from '../src/shared/machine/address';
import type { MachineRef } from '../src/shared/machine/ref';
import { startProfileDaemon, type ProfileDaemon } from './support/profile-daemon';
import { chooseMachine, composerOf, invoke, linesWith, machineOf, main, newChatInNoProject, placeItem, projectChip, quietPort, quoting } from './support/remote-page';
import { B_NAME } from './support/remote-scene';
import { showProjectList } from './support/sidebar';

test.skip(process.env.MAWS_REMOTE_E2E !== '1', 'run by hand, with MAWS_REMOTE_E2E=1');
test.setTimeout(900_000);

const REPLY = 'Going on there.';
const THEM = 'f7'.repeat(16); // another member
type Scene = Awaited<ReturnType<typeof startScene>>;
type OrgState = Parameters<Parameters<Scene['scene']['org']['amend']>[1]>[0];

/** The app over `carrier` and B with the repository `name` in its home, for `run`. */
async function play(carrier: 'relay' | 'direct', name: string, opts: Partial<SceneOptions>, run: (s: Scene, held: Held, aUserData: string) => Promise<void>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-fm-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-fm-'));
  const held: Held = { scene: null, a: null };
  const made = (bHome: string, ground: Ground) => {
    if (name === '~') return [{ folder: bHome, reply: REPLY }];
    ground.sh(`mkdir -p ${q(join(bHome, name))}; cd ${q(join(bHome, name))}; printf 'first line\n' > notes.txt; printf 'one\n' > other.txt
      git init -q -b main; git add .; git commit -qm First
      git update-ref refs/remotes/origin/main HEAD; git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main`);
    return [{ folder: join(bHome, name), reply: REPLY }];
  };
  try {
    await run(await startScene(carrier, made, held, { root, aUserData, shots: 'rw9-f7-more', ...opts }), held, aUserData);
  } finally {
    await held.a?.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit')).catch(() => {}); // or unsaved text keeps it
    await held.a?.cleanup();
    await held.scene?.stop();
    for (const dir of [aUserData, root]) rmSync(dir, { recursive: true, force: true });
  }
}

for (const replaced of [true, false]) test(`RW12: Send as the chosen project opens ${replaced ? 'does not start in its replacement' : 'starts once without another press'}`, async () => {
  await play('relay', 'studio', {}, async (s, held) => {
    const { page, b, bHome, said } = s;
    const folder = join(bHome, 'studio');
    await b.request('session.projects.add', { directory: folder });
    await newChatInNoProject(page);
    await chooseMachine(page, B_NAME);
    await s.write('Only in the original.');
    await projectChip(page, null).click();
    const app = held.a!.app;
    // Hold the actual answer, not the request: the host has identified the folder, but Send hasn't heard which one.
    await app.evaluate(({ ipcMain }, path) => {
      type Handler = (event: unknown, input: { path?: string }, ...rest: unknown[]) => Promise<{ ok: boolean; value?: { status: string } }>;
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
      const key = 'maws:cmd:folder.open';
      const open = handlers.get(key)!;
      handlers.set(key, async (event, input, ...rest) => {
        const answer = await open(event, input, ...rest);
        if (input.path === path && answer.ok && answer.value?.status === 'open') {
          await new Promise<void>((resolve) => {
            (globalThis as { releaseOpen?: () => void }).releaseOpen = resolve;
          });
        }
        return answer;
      });
    }, folder);
    await placeItem(page, 'studio').first().click({ timeout: 30_000 });
    await expect.poll(() => app.evaluate(() => 'releaseOpen' in globalThis), { timeout: 30_000 }).toBe(true);
    if (replaced) s.ground.sh(`mv ${q(folder)} ${q(folder + '-before')}; cp -R ${q(folder + '-before')} ${q(folder)}`);
    await composerOf(page).click();
    await page.keyboard.press('Enter');
    await expect(s.starting()).toBeVisible();
    await app.evaluate(() => (globalThis as { releaseOpen?: () => void }).releaseOpen!());
    if (replaced) {
      await quoting(expect(main(page).locator('[data-place-line="replaced"]')).toBeVisible({ timeout: 12_000 }), said);
      await expect(composerOf(page)).toContainText('Only in the original.');
      expect(await s.running()).toEqual([]);
    } else {
      const chat = await s.session(0);
      await s.moved(chat);
      await quoting(expect.poll(() => s.written(chat), { timeout: 60_000 }).toEqual([expect.stringContaining('Only in the original.')]), said);
      expect(await s.directory(chat)).toBe(folder);
      expect(await s.running()).toHaveLength(1);
    }
  });
});

// RW9 F10: a registered project's exact location can be outside home. The card sees it through the binding.
test('F10: Review trust in a registered checkout outside home', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-ft-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-ft-'));
  const held: Held = { scene: null, a: null };
  const folder = join(root, 'outside-home');
  try {
    const s = await startScene('relay', (_, ground) => {
      ground.sh(`mkdir -p ${q(folder)}; cd ${q(folder)}; printf 'first line\\n' > notes.txt; git init -q -b main; git add .; git commit -qm First`);
      writeFileSync(join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { testing: { command: 'echo' } } }));
      return [{ folder, reply: REPLY, trust: true }];
    }, held, { root, aUserData, untrusted: folder, shots: 'rw9-f10' });
    const { page, b, said } = s;
    await b.request('session.projects.add', { directory: folder });
    await newChatInNoProject(page);
    await chooseMachine(page, B_NAME);
    await projectChip(page, null).click();
    await quoting(placeItem(page, 'outside-home').first().click({ timeout: 30_000 }), said);
    await quoting(expect(main(page).locator('[data-place-line="here"]')).toBeVisible({ timeout: 30_000 }), said);
    await s.write('Check this project.');
    await page.keyboard.press('Enter');
    await quoting(s.starting().getByRole('button', { name: 'Review trust…' }).click({ timeout: 30_000 }), said);
    const card = page.getByRole('dialog', { name: `Trust this folder on ${B_NAME}?` });
    await quoting(expect(card).toContainText(folder, { timeout: 30_000 }), said);
    await expect(card).toContainText('testing');
    await s.shot('outside-home');
    expect(await s.running()).toHaveLength(0);
    await card.getByRole('button', { name: 'Trust and start' }).click();
    const app = await s.session(0);
    await s.moved(app);
    await quoting(expect.poll(() => s.written(app), { timeout: 60_000 }).toHaveLength(1), said);
    expect(await s.directory(app)).toBe(folder);
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    for (const dir of [aUserData, root]) rmSync(dir, { recursive: true, force: true });
  }
});

async function dropPDF(page: Scene['page'], bytes = 6 * 1024 * 1024) {
  await composerOf(page).evaluate((box, size) => {
    const data = new DataTransfer();
    const pdf = new Uint8Array(size).fill(32);
    pdf.set(new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n'));
    pdf.set(new TextEncoder().encode('\n%%EOF\n'), size - 7);
    data.items.add(new File([pdf], 'report.pdf', { type: 'application/pdf' }));
    const rect = box.getBoundingClientRect();
    box.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: rect.left + 5, clientY: rect.top + 5, bubbles: true, cancelable: true }));
  }, bytes);
  await expect(main(page).getByRole('list', { name: 'attachments' }).getByText('report.pdf')).toBeVisible();
}

// RW9 F10: the two cuts at which a second Enter and a shorter draft used to lose the identity of a start.
for (const carrier of ['relay', 'direct'] as const) {
  test(`F10: Enter in the remote home while the start is still out, ${carrier}`, async () => {
    await play(carrier, '~', { env: { MAWS_E2E_REPLAY_ROW_MS: '2000' }, shots: 'rw9-f10' }, async (s, held) => {
      const { b, said } = s;
      let page = s.page;
      await newChatInNoProject(page);
      await chooseMachine(page, B_NAME);
      await projectChip(page, null).click();
      await placeItem(page, 'No project').click();
      await s.write('Start once.');
      if (carrier === 'relay') await dropPDF(page);
      await page.keyboard.press('Enter');
      await quoting(expect.poll(async () => (await b.request<{ intents: unknown[] }>('session.intent.list')).intents.length, { timeout: 30_000, intervals: [50] }).toBe(1), said);
      s.ways.forEach((way) => way.cut());
      await quoting(expect(s.starting()).toContainText('It isn’t known yet', { timeout: 30_000 }), said);
      const app = await s.session(0);
      await composerOf(page).click();
      await page.keyboard.press('Enter');
      await s.shot('waiting');
      if (carrier === 'relay') {
        await page.waitForTimeout(900); // beyond the blocked Enter's draft debounce
        await held.a!.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit'));
        await held.a!.cleanup();
        held.a = null;
      }
      s.ways.forEach((way) => way.restore());
      if (carrier === 'relay') page = await s.launch();
      await s.moved(app);
      await quoting(expect(main(page).getByRole('status', { name: 'Your message' })).toContainText('wasn’t sent', { timeout: 30_000 }), said);
      await expect(composerOf(page)).toContainText('Start once.');
      if (carrier === 'relay') await expect(main(page).getByRole('list', { name: 'attachments' }).getByText('report.pdf')).toBeVisible();
      await s.shot('not-sent');
      expect(await s.written(app)).toHaveLength(0);
      expect(await s.running()).toHaveLength(1);
      expect((await b.request<{ intents: unknown[] }>('session.intent.list')).intents).toHaveLength(0);
      await composerOf(page).click();
      await page.keyboard.press('Enter');
      await quoting(expect.poll(() => s.written(app), { timeout: 60_000 }).toHaveLength(1), said);
      expect(await s.running()).toHaveLength(1);
    });
  });

  test(`F10: a cut after the upload, then a quit with only part of the draft on the machine, ${carrier}`, async () => {
    const route = new NativeRoute(`linux/${carrier}/impaired`);
    await play(carrier, 'first-file', { route, shots: 'rw9-f10' }, async (s, held, profile) => {
      const { page, b, said } = s;
      const bytes = 6 * 1024 * 1024;
      await s.openFolder('first-file');
      await s.write('Read the whole file.');
      await dropPDF(page, bytes);
      await page.keyboard.press('Enter');
      const app = await s.session(0);
      await s.moved(app);
      await expect.poll(() => invoke(page, 'session.drafts.get', { appSessionId: app }, b.ref).then((draft) => JSON.stringify(draft)), { timeout: 30_000 }).toContain('Read the whole file.');
      const remote = await invoke<{ updatedAt: string; doc: { attrs: { attachments: unknown[] } } }>(page, 'session.drafts.get', { appSessionId: app }, b.ref);
      expect(remote.doc.attrs.attachments).toEqual([]);
      // The durable record precedes the message on the wire. Cut within the route's propagation delay, before a reply.
      const file = join(profile, 'intents', 'intents.json');
      const record = () => (JSON.parse(readFileSync(file, 'utf8')) as { intents: { draft: string; stands: string; attempt?: { name: string } }[] }).intents.find((m) => m.draft === remote.updatedAt);
      const sending = () => {
        const message = record();
        return message?.stands === 'out' && message.attempt?.name === 'session.send';
      };
      await quoting(expect.poll(sending, { timeout: 60_000, intervals: [5] }).toBe(true), said);
      route.cut();
      await s.linkIs('not up');
      expect(await s.written(app)).toHaveLength(0);
      await held.a!.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit'));
      await held.a!.cleanup();
      held.a = null;
      // A cut between recording and transmitting the send can settle it as definitely not sent
      // before quit. Only an unresolved send keeps a record and recovers onto a message line.
      const onLine = record() !== undefined;
      route.restore();
      await s.launch();
      await s.moved(app);
      const copies = () => s.page.evaluate(async () => {
        type Saved = { doc?: { attrs?: { attachments?: { data: string }[] } } };
        const local = await window.maws.invoke('session.intent.list', undefined);
        const lines = await window.maws.invoke('intent.list', undefined);
        if (!local.ok || !lines.ok) return [];
        const size = (saved: unknown) => (saved as Saved | null)?.doc?.attrs?.attachments?.[0]?.data.length ?? 0;
        return [Math.max(0, ...local.value.intents.map((i) => size(i.draft))), Math.max(0, ...lines.value.intents.map((i) => size(i.doc)))];
      });
      const send = main(s.page).getByRole('button', { name: 'Send again', exact: true });
      if (onLine) {
        await quoting(expect.poll(copies, { timeout: 30_000, message: 'the local intent and the recovered message both have all the bytes' }).toEqual([bytes * 4 / 3, bytes * 4 / 3]), said);
        await expect(send).toBeVisible({ timeout: 30_000 });
      } else {
        await quoting(expect(main(s.page).getByRole('status', { name: 'Your message' })).toContainText('wasn’t sent', { timeout: 30_000 }), said);
        await expect(composerOf(s.page)).toHaveText('Read the whole file.');
        await expect(main(s.page).getByRole('list', { name: 'attachments' }).getByText('report.pdf')).toBeVisible();
        expect(await copies()).toEqual([bytes * 4 / 3, 0]);
      }
      await s.shot(onLine ? 'recovered' : 'returned');
      expect(await s.written(app)).toHaveLength(0);
      if (onLine) await send.click();
      else {
        await composerOf(s.page).click();
        await s.page.keyboard.press('Enter');
      }
      await quoting(expect.poll(async () => (await s.written(app)).length, { timeout: 60_000 }).toBe(1), said);
      const { journalPath } = await b.request<{ journalPath: string }>('session.status', { appSessionId: app });
      const sent = readFileSync(journalPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { direction: string; frame: { type: string; message?: { content: unknown } } }).filter((r) => r.direction === 'out' && r.frame.type === 'user');
      expect(sent).toHaveLength(1);
      const blocks = sent[0]!.frame.message!.content as { type: string; source?: { data: string }; text?: string }[];
      expect(blocks.map((block) => block.text).join('').match(/Read the whole file\./g)).toHaveLength(1);
      expect(blocks.filter((block) => block.type === 'document')).toHaveLength(1);
      const sentPdf = Buffer.from(blocks.find((block) => block.type === 'document')?.source?.data ?? '', 'base64');
      expect(sentPdf.length).toBe(bytes);
      expect(sentPdf.subarray(-7).toString()).toBe('\n%%EOF\n');
      await expect.poll(() => copies(), { timeout: 30_000 }).toEqual([0, 0]);
      expect(await s.running()).toHaveLength(1);
    });
  });
}

/** B handed to `owner` in the org's state. */
const handedTo = (s: Scene, owner: string) => s.scene.org.amend(`B is ${owner}’s`, (state: OrgState) => {
  if (!state.members.some((m) => m.id === owner)) state.members.push({ id: owner, email: 'them@example.invalid', role: 'member', devices: [] });
  state.machines.find((m) => m.ref === s.b.ref)!.owners = [owner];
});

test('the right to B taken away with everything open: each tool ends and says it in the same words, nothing more is written, run or asked there; given back, coming back to the chat and one press go on', async () => {
  const leaks = linesWith('f7zq');
  await play('relay', 'rights-f7zq', { onLaunch: leaks.watch }, async (s, held) => {
    const d = deskAt(s, held, 'rights-f7zq', await quietPort(), await quietPort());
    const ran = join(s.ground.root, 'ran.log');
    await s.openFolder('rights-f7zq');
    await d.openFile();
    await d.typed('typed on A');
    await d.prompted();
    await d.serve();
    await d.browse();
    await d.page('the page');
    await d.shell(`echo before >> ${q(ran)}`);
    await expect.poll(() => s.ground.read(ran), { timeout: 30_000 }).toBe('before\n');
    await d.committed('First');
    await s.write('Go on here.');
    const [asks, whole] = [d.asks(), d.whole()];

    await handedTo(s, THEM);
    await d.is('owners-only');
    for (const id of ['files', 'source-control', 'review'] as const) {
      await d.show(id);
      await quoting(expect(d.tool(id).getByText(`Only ${B_NAME}’s owners can open a folder there`).first(), id).toBeVisible({ timeout: 60_000 }), d.said);
    }
    await d.show('terminal');
    await quoting(expect(d.tool('terminal').getByText('Terminal lost')).toBeVisible({ timeout: 60_000 }), d.said);
    await d.shell(`echo after >> ${q(ran)}`);
    await d.show('browser');
    await d.tool('browser').getByRole('button', { name: 'Reload page' }).click();
    await quoting(expect(d.tool('browser').getByText(`This Mac isn’t allowed to open ports on ${B_NAME}`)).toBeVisible({ timeout: 60_000 }), d.said);
    await d.show('files');
    await d.save();
    await quoting(expect(d.viewer().getByText(/^Not saved:/)).toBeVisible({ timeout: 60_000 }), d.said);
    await composerOf(s.page).click();
    await s.page.keyboard.press('Enter');
    await s.page.waitForTimeout(3_000);
    await s.shot('rights-gone');
    expect([d.whole(), s.ground.read(ran), d.asks()], 'nothing written, no key run, no page served').toEqual([whole, 'before\n', asks]);
    expect((await s.running()).filter(Boolean)).toEqual([]);

    const lists = JSON.stringify([await invoke(s.page, 'org.rows', undefined), await invoke(s.page, 'org.projects', undefined), await s.b.request('session.projects.list')]);
    expect([lists.includes('f7zq'), s.b.log().includes('f7zq'), leaks.said], 'no list and no log names the folder').toEqual([false, false, []]);

    // nothing asks again while the chat is in front; coming back to it does
    await handedTo(s, s.scene.member);
    await newChatInNoProject(s.page);
    await showProjectList(s.page);
    const sidebar = s.page.locator('[data-region="sidebar"]');
    const row = sidebar.getByRole('treeitem', { name: /Go on here/ }).first();
    if (!(await row.isVisible())) await sidebar.getByRole('treeitem', { name: 'No project' }).first().click();
    await row.click();
    await d.is('enrollment');
    await d.show('files');
    await expect(d.firstLine(), 'the text is still there').toHaveText('typed on A');
    await s.page.getByRole('button', { name: 'Open again', exact: true }).first().click();
    await d.is('here');
    await d.save();
    await d.saved('typed on A\nfirst line\n');
  });
});

// Three profiles on one computer: Studio and B can even have the same absolute path.
for (const way of ['relay', 'direct'] as const) {
  test(`F9: a terminal on Studio and a web tab of this Mac through Send on B, a restart and a new shell, ${way}`, async () => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'f9-')));
    const requireFirst = join(scratch, 'web.cjs');
    writeFileSync(requireFirst, "require('electron').app.commandLine.appendSwitch('host-resolver-rules', 'MAP site.test 127.0.0.1');\n");
    const port = await quietPort();
    const asked: string[] = [];
    const site = createServer((req, res) => { asked.push(req.url!); res.end('A page'); });
    const peers: ProfileDaemon[] = [];
    try {
      await new Promise<void>((resolve, reject) => site.once('error', reject).listen(port, '127.0.0.1', resolve));
      const peer: SceneOptions['peer'] = async (org, dir) => {
        const host = await startProfileDaemon({ userData: join(scratch, 'studio'), env: { HOME: join(dir, '..', 'b-home'), MAWS_MACHINE_NAME: 'Studio', MAWS_ENDPOINT_DIRECT: '0' } });
        peers.push(host);
        await org.enroll('Studio', (code) => host.cli(['enroll', '--name', 'Studio', '--wait', '60', '--json'], code + '\n'));
        return (await host.request<{ ref: MachineRef }>('machine.identity')).ref;
      };
      await play(way, 'project', { peer, requireFirst, shots: 'rw9-f9' }, async (s, held) => {
        const d = deskAt(s, held, 'project', port, 0);
        const { page } = s;
        await newChatInNoProject(page);
        await d.browse(`http://site.test:${port}/web`);
        await expect.poll(() => asked).toContain('/web');
        await expect.poll(async () => (await machineOf(page, s.scene.silent!))?.state, { timeout: 60_000 }).toBe('up');
        await chooseMachine(page, 'Studio');
        const folder = async (machine: string, name: string) => {
          await projectChip(page, null).click();
          await placeItem(page, 'Open folder').click();
          const sheet = page.getByRole('dialog', { name: `Open a folder on ${machine}` });
          await sheet.getByRole('list', { name: `Folders on ${machine}` }).getByRole('button', { name, exact: true }).click();
          await sheet.getByRole('button', { name: 'Open', exact: true }).click();
          await expect(projectChip(page, name)).toBeVisible();
        };
        await folder('Studio', way === 'direct' ? 'project' : 'start-repo');
        await d.prompted();
        const pid = await d.pid();
        await page.getByRole('button', { name: 'Machine Studio' }).click();
        await page.getByRole('menu', { name: 'Choose a machine' }).getByRole('menuitem', { name: 'Studio', exact: true }).click();
        await page.getByRole('menu', { name: 'Machines' }).getByRole('menuitemradio', { name: B_NAME, exact: true }).click();
        await folder(B_NAME, 'project');
        await s.write('Go on here.');
        await page.keyboard.press('Enter');
        const app = await s.session(0);
        await s.moved(app);
        await d.show('terminal');
        const notice = () => d.tool('terminal').getByRole('status', { name: 'worktree warning' });
        await expect(notice()).toContainText('on Studio');
        await expect(notice()).toContainText('on B');
        expect(await d.pid()).toBe(pid);
        await s.shot('terminal-on-studio');
        await held.a!.cleanup();
        held.a = null;
        await s.launch();
        await s.moved(app);
        expect(await d.pid()).toBe(pid);
        await expect(notice()).toContainText('on Studio');
        await d.shell('exit');
        await d.tool('terminal').getByRole('button', { name: 'New terminal', exact: true }).click();
        await d.prompted();
        const after = await d.pid();
        expect((await s.b.request<{ ptys: { appSessionId: string; pid: number; cwd: string }[] }>('pty.list')).ptys).toContainEqual(expect.objectContaining({ appSessionId: app, pid: Number(after), cwd: d.folder }));
        await expect(notice()).toHaveCount(0);
        const tab = async () => (await invoke<{ tabs: { machine: string; url: string }[] }>(s.page, 'browser.tabs.list', { appSessionId: app }, s.b.ref)).tabs[0];
        expect(await tab()).toMatchObject({ url: `http://site.test:${port}/web`, machine: await s.page.evaluate(() => window.maws.localMachine) });
        await d.browse(`localhost:${port}/local`);
        await expect.poll(() => asked).toContain('/local');
        await expect(d.tool('browser').locator('[data-forward-mark]')).toContainText('this Mac', { ignoreCase: true });
        await s.shot('browser-on-this-mac');
      });
    } finally {
      site.close();
      site.closeAllConnections();
      for (const host of peers) await host.stop();
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}

test('F9: a saved start for a chat B no longer has leaves the original draft, folder and terminal together', async () => {
  await play('relay', 'recovery', { shots: 'rw9-f9' }, async (s, held, profile) => {
    const d = deskAt(s, held, 'recovery', 0, 0);
    await s.openFolder('recovery');
    await d.prompted();
    const pid = await d.pid();
    const words = 'Keep this draft here';
    await s.write(words);
    const tab = await s.page.locator('[data-composer]:visible').first().getAttribute('data-composer');
    expect(tab).toBeTruthy();
    await expect.poll(async () => JSON.stringify(await invoke(s.page, 'session.intent.list', undefined))).toContain(words);
    await held.a!.cleanup();
    held.a = null;
    // Recreate the local receipt of a successful spawn, but no session at that address on B.
    const stamp = new Date();
    const start = { tab, machine: s.b.ref, name: B_NAME, message: crypto.randomUUID(), pressedAt: stamp.getTime(), stands: 'started', session: addressOf(s.b.ref, crypto.randomUUID()), why: null, op: { opId: crypto.randomUUID(), opCreated: stamp.toISOString(), ledger: null } };
    mkdirSync(join(profile, 'intents'), { recursive: true });
    writeFileSync(join(profile, 'intents', 'intents.json'), JSON.stringify({ version: 1, intents: [], starts: [start] }));
    await s.launch();
    await quoting(expect(s.page.getByText('Can’t open the chat on B. Your draft is still in New chat.').first()).toBeVisible({ timeout: 60_000 }), s.said);
    await s.shot('recovery');
    await expect(composerOf(s.page)).toContainText(words);
    await expect(projectChip(s.page, 'recovery')).toBeVisible();
    expect(await d.pid()).toBe(pid);
    expect(await s.running()).toEqual([]);
  });
});

test('F9: a machine’s unseen page does not follow its address to new owners', async () => {
  await play('relay', 'unseen', { appEnv: { MAWS_E2E_BROWSER_IDLE_SUSPEND_MS: '100' }, shots: 'rw9-f9' }, async (s, held) => {
    const d = deskAt(s, held, 'unseen', await quietPort(), await quietPort());
    await s.openFolder('unseen');
    await d.prompted();
    await d.serve();
    await d.browse();
    await d.page('the original page');
    const before = d.asks();
    await d.show('terminal');
    const tab = async () => (await invoke<{ tabs: { suspended: boolean; url: string }[] }>(s.page, 'browser.tabs.list', {})).tabs[0];
    await expect.poll(async () => (await tab())?.suspended, { timeout: 60_000 }).toBe(true);
    await s.scene.org.amend('B has another owner as well', (state) => {
      state.members.push({ id: THEM, email: 'them@example.invalid', role: 'member', devices: [] });
      state.machines.find((m) => m.ref === s.b.ref)!.owners = [s.scene.member, THEM].sort();
    });
    for (const way of s.ways) way.cut();
    await s.linkIs('not up');
    for (const way of s.ways) way.restore();
    await s.linkIs('up');
    await expect.poll(async () => (await tab())?.url, { timeout: 30_000 }).toBe('');
    await d.show('browser');
    await expect(d.tool('browser').getByRole('combobox', { name: 'Address' })).toHaveValue('');
    expect(d.asks()).toBe(before);
    await s.shot('retired-page');
    await d.browse();
    await d.page('an explicit new visit');
    expect(d.asks()).toBe(before + 1);
  });
});

test('what B’s pages stored goes with its owner and with its enrollment', async () => {
  await play('direct', 'stored-one', {}, async (s, held, aUserData) => {
    const d = deskAt(s, held, 'stored-one', await quietPort(), await quietPort());
    /** The storages A's file names, and those with a directory. */
    const named = () => (JSON.parse(readFileSync(join(aUserData, 'browser', 'machines.json'), 'utf8')) as { storages: { key: string }[] }).storages.map(({ key }) => key);
    const kept = () => readdirSync(join(aUserData, 'Partitions')).filter((name) => name.startsWith('maws-machine-')).map((name) => name.slice('maws-machine-'.length));
    // A's development session reads the org's state as its link shakes hands, and a start of A what is written for it
    const relink = async () => {
      for (const way of s.ways) way.cut();
      await s.linkIs('not up');
      for (const way of s.ways) way.restore();
      await s.linkIs('up');
    };
    const dirOf = s.scene.devOrgDir;
    let chainNow = '';
    s.scene.devOrgDir = (...args: Parameters<typeof dirOf>) => {
      const dir = dirOf(...args);
      if (chainNow !== '') writeFileSync(join(dir, 'chain.json'), chainNow);
      return dir;
    };
    const startAgain = async (withB: boolean) => {
      const { chain, transitions, certificates } = await s.scene.org.chain();
      chainNow = JSON.stringify({ chain, transitions, certificates });
      await held.a!.cleanup();
      held.a = null;
      await s.launch().catch((error: unknown) => { if (withB) throw error; }); // without B there is no link to wait for
    };
    await s.openFolder('stored-one');
    await d.prompted();
    await d.serve();
    await d.browse();
    await d.page('the page');
    await d.signIn();
    const [first] = named();
    expect(kept()).toEqual([first]);

    await handedTo(s, THEM);
    await relink();
    await expect.poll(named, { timeout: 30_000, message: 'B is another’s: what it stored here is no more' }).toEqual([]);
    await handedTo(s, s.scene.member);
    await relink();
    await d.browse();
    await d.page('mine again', 'nobody');
    const [second] = named();
    expect(second).not.toBe(first);
    await d.signIn();
    await startAgain(true);
    expect([named(), kept()], 'the next start deletes what the first left, and keeps the second').toEqual([[second], [second]]);

    // enrolled again, with a new key
    await s.scene.org.enroll(B_NAME, (code) => s.b.cli(['enroll', '--replace', '--name', B_NAME, '--wait', '60', '--json'], `${code}\n`), 'again');
    await startAgain(true);
    await d.browse();
    await d.page('enrolled again', 'nobody');
    expect(named()).not.toContain(second);
    // and out of the org, its key revoked
    const { pub } = (await s.scene.org.chain()).chain.at(-1)!.state.machines.find((m) => m.ref === s.b.ref) as unknown as { pub: string };
    const keyId = createHash('sha256').update(Buffer.from(pub, 'base64url')).digest().subarray(0, 16).toString('base64url');
    await s.scene.org.amend('B is removed', (state) => {
      state.machines = state.machines.filter((m) => m.ref !== s.b.ref);
      state.revoked.push({ keyId, holder: { machine: s.b.ref } });
    });
    await startAgain(false);
    await expect.poll(named, { timeout: 30_000, message: 'nor of a machine that left' }).toEqual([]);
  });
});

for (const [way, path] of [['relay', 'macos/relay/impaired'], ['direct', 'macos/direct/quick']] as const)
  test(`each tool of a folder takes as long as in a session there, quiet and beside a large transfer, ${way}`, async () => {
    await play(way, 'timed', { route: new NativeRoute(path) }, async (s, held) => {
      const { page, b, ground } = s;
      const port = await quietPort();
      const folder = join(s.bHome, 'timed');
      const at = (name: string) => join(folder, name);
      ground.sh(`cd ${q(folder)}; seq 1 400 > notes.txt; head -c 10000 /dev/zero | tr '\\0' x > read.txt; printf x > save.txt; git add .; git commit -qm Files; seq 2 401 > notes.txt`);
      await s.openFolder('timed');
      await s.write('Start here.');
      await page.keyboard.press('Enter');
      const app = await s.session(0);
      await s.moved(app);
      const { binding } = await invoke<{ binding: string }>(page, 'folder.open', { path: folder }, b.ref);
      const session = { machine: b.ref, session: app } as unknown as typeof b.ref;
      await expect(async () => void (await invoke(page, 'git.diff', { scope: 'all', directory: folder }, session)), 'A may read the session’s checkout, once it is listed').toPass({ timeout: 60_000 });
      const opened = await invoke<{ hash: string; checkout: string }>(page, 'folder.read', { binding, path: at('save.txt'), hash: true }, b.ref);
      const { checkout } = opened;
      let { hash } = opened;
      const text = () => `${Math.random()}\n`;
      // the folder's first, the session's second
      const acts: Record<string, [() => Promise<unknown>, () => Promise<unknown>]> = {
        list: [() => invoke(page, 'folder.list', { binding }, b.ref), () => invoke(page, 'files.list', { appSessionId: app, path: folder }, b.ref)],
        read: [() => invoke(page, 'folder.read', { binding, path: at('read.txt'), hash: true }, b.ref), () => invoke(page, 'files.read', { appSessionId: app, path: at('read.txt'), hash: true }, b.ref)],
        save: [
          async () => void ({ hash } = await invoke<{ hash: string }>(page, 'folder.write', { binding, path: at('save.txt'), content: text(), expectedHash: hash, checkout }, b.ref)),
          async () => void ({ hash } = await invoke<{ hash: string }>(page, 'files.write', { appSessionId: app, path: at('save.txt'), content: text(), expectedHash: hash, checkout }, b.ref)),
        ],
        diff: [() => invoke(page, 'folder.git.diff', { binding, scope: 'all' }, b.ref), () => invoke(page, 'git.diff', { scope: 'all', directory: folder }, session)],
        log: [() => invoke(page, 'folder.git.branchCommits', { binding, limit: 50 }, b.ref), () => invoke(page, 'git.branchCommits', { limit: 50, directory: folder }, session)],
      };
      const timed = async (what: string, count: number) => {
        const all = Object.fromEntries(Object.keys(acts).map((name) => [name, [[], []] as [number[], number[]]]));
        for (let i = 0; i < count; i++)
          for (const [name, pair] of Object.entries(acts))
            for (const which of i % 2 === 0 ? ([0, 1] as const) : ([1, 0] as const)) {
              const from = performance.now();
              await pair[which]();
              all[name]![which].push(performance.now() - from);
            }
        const said = Object.fromEntries(Object.entries(all).map(([name, pair]) => [name, pair.map((ms) => {
          ms.sort((x, y) => x - y);
          return [ms[Math.floor(ms.length / 2)]!, ms[Math.ceil(ms.length * 0.95) - 1]!].map(Math.round);
        })]));
        console.log(`[rw9-f7] ${way} on ${process.platform}, ${what}: ms in the folder, then in a session, median and 95th: ${JSON.stringify(said)}`);
        for (const [name, [there, inSession]] of Object.entries(said)) expect(there![0]! - inSession![0]!, `${name}, ${what}: what a person would notice`).toBeLessThan(100);
      };
      await timed('unwarmed', 3);
      await timed('quiet', 40);
      const pour = join(ground.root, 'pour.mjs');
      ground.sh(`cat > ${q(pour)} <<'END'
import { createServer } from 'node:http';
createServer((_req, res) => res.end(Buffer.alloc(8 << 20, 7))).listen(${port}, '127.0.0.1');
END
nohup ${q(ground.node)} ${q(pour)} > /dev/null 2>&1 & echo $! > ${q(`${pour}.pid`)}; sleep 1`);
      const { localPort } = await invoke<{ localPort: number }>(page, 'remote.forward.open', { machine: b.ref, port });
      type Poured = { bytes: number; over: boolean };
      await held.a!.app.evaluate((_electron, url) => {
        const poured: Poured = ((globalThis as unknown as { __poured: Poured }).__poured = { bytes: 0, over: false });
        void (async () => {
          while (!poured.over)
            for await (const chunk of (await fetch(url)).body as unknown as AsyncIterable<Uint8Array>) {
              poured.bytes += chunk.byteLength;
              if (poured.over) break;
            }
        })().catch(() => {});
      }, `http://127.0.0.1:${localPort}/`);
      const bytes = () => held.a!.app.evaluate(() => (globalThis as unknown as { __poured: Poured }).__poured.bytes);
      await expect.poll(bytes, { timeout: 30_000, message: 'the transfer runs' }).toBeGreaterThan(0);
      const before = await bytes();
      await timed('beside a transfer', 25);
      expect(await bytes(), 'and ran all along').toBeGreaterThan(before);
      await held.a!.app.evaluate(() => void ((globalThis as unknown as { __poured: Poured }).__poured.over = true));
      ground.sh(`kill $(cat ${q(`${pour}.pid`)})`);
    });
  });
