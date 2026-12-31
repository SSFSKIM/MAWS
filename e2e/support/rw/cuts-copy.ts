// RW12 6–7. remote.spec.ts already checks the saved reader's place, handover, unsent work and re-enrollment.
// Here both devices see the same marked rows and lose the copy for different reasons. Keep all evidence in scratch:
// a failure names the surface, not its contents. Restore the cache and old tab layout, never authority or a real backup.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { build } from 'esbuild';
import type { AppSessionId } from '../../../src/shared/graph/ids';
import type { CommandOutput } from '../../../src/shared/ipc/schema';
import { prepareApp } from '../../../test/support/rw/app-host';
import { watchContent } from '../../../test/support/rw/paint';
import { onLaunched, quitForRestart, REPO_ROOT, type MawsLaunch } from '../launch';
import { menu } from '../menu';
import { invoke, machineOf } from '../remote-page';
import { create, main, message, tape } from './app-session';
import type { Session, TwoMachines } from './two-machines';
import { painted } from './native';
import { openWarm } from './warm';

const within = { timeout: 60_000 };
const retained = 'RW12retainedReply';
const attachments = ['RW12omitOriginal', 'RW12omitChanged'];
const data = attachments.map((mark) => Buffer.from('%PDF-1.4\n%' + mark + '\n%%EOF\n').toString('base64'));
const onWire = ['Command', 'Input', 'Result', 'Details', 'Fence'].map((kind) => 'RW12omit' + kind).concat(data);
const excluded = [...onWire, ...attachments];
const privateWords = [...excluded, retained];
type Copy = NonNullable<CommandOutput<'remote.saved'>['copy']>;

export function copyEnv(scratch: string): Record<string, string> {
  const local = join(scratch, 'local');
  mkdirSync(local);
  return prepareApp(local).env;
}

function clean(value: string, where: string, marks = privateWords): void {
  if (marks.some((mark) => value.includes(mark))) throw new Error('private conversation content in ' + where);
}

// Includes rotated logs, local databases and their side files, any backup beside a store, and Chromium's own profile.
// Never follow a link out of scratch. A live cache can unlink a temporary file between listing and reading it.
function scan(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    try {
      if (entry.isDirectory()) scan(file);
      if (!entry.isFile()) continue;
      const bytes = readFileSync(file);
      if (privateWords.some((word) => bytes.includes(word) || bytes.includes(word, 'utf16le'))) {
        throw new Error('private conversation content in a client file: ' + file);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

// The restore itself can log a leak before the first window is ready. Attach at Electron launch and
// keep the pipes separate so a line on stderr can't split a marker across two stdout chunks.
function capture(app: ElectronApplication) {
  const child = app.process();
  const pipes = [child.stdout, child.stderr].map((stream) => {
    if (!stream) throw new Error('missing client output pipe');
    const chunks: string[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
    return chunks;
  });
  const consoleLines: string[] = [];
  app.context().on('console', (line) => consoleLines.push(line.text()));
  return () => {
    for (const chunks of pipes) clean(chunks.join(''), 'client process output');
    clean(consoleLines.join('\n'), 'renderer console');
  };
}

async function observe(client: MawsLaunch, home: string, checkOutput: () => void) {
  // Playwright also buffers messages from before our listener was registered. Overlap is fine for a leak scan.
  for (const line of await client.page.consoleMessages({ filter: 'all' })) clean(line.text(), 'startup console');
  return () => {
    checkOutput();
    clean(client.consoleErrors().join('\n'), 'client errors');
    scan(client.userData);
    scan(client.sminosHome);
    scan(home);
  };
}

async function diagnostics(client: MawsLaunch) {
  await menu(client.app, 'diagnostics.open');
  const region = client.page.getByRole('region', { name: 'Diagnostics' });
  await expect(region.getByLabel('engine host', { exact: true })).toBeVisible(within);
  clean(await region.evaluate((el) => el.outerHTML), 'Diagnostics');
}

// remote.saved projects again on read. To catch a writer leaking a field that the reader would hide,
// open a snapshot with the actual sealed-store reader and the app's guarded E2E sealer, before that projection.
// The store key stays in Electron and only the result of the marker checks crosses the process boundary.
async function reader(scratch: string) {
  const outfile = join(scratch, 'inspect-copy.cjs');
  await build({
    stdin: { resolveDir: REPO_ROOT, contents: `
      import { createKeptStore } from './src/main/keep/sealed-store';
      import { keychainOver } from './src/main/keep/keychain';
      import { legacySealer } from './src/main/connectors/legacy-custody';
      export async function inspect(dir, of, retained, excluded) {
        const store = createKeptStore({ dir, ensure: async () => false, now: Date.now, log() {},
          keychain: keychainOver(legacySealer(), () => {}), stands: () => 'yes' });
        const [header, other] = await store.headers();
        if (!header || other || header.kind !== 'copy' || header.machine + '/' + header.session !== of) return 'wrong copy';
        const read = await store.read(header);
        if (read.is !== 'held') return read.is;
        if (!read.value.includes(retained)) return 'missing control';
        return excluded.some(mark => read.value.includes(mark)) ? 'excluded payload' : 'clean';
      }` },
    platform: 'node', bundle: true, format: 'cjs', external: ['electron'], outfile,
    alias: { '@shared': join(REPO_ROOT, 'src/shared') },
  });
  return outfile;
}

const kept = (client: MawsLaunch) => join(client.userData, 'kept');
const saved = async (client: MawsLaunch, of: string) => (await invoke<{ copy: Copy | null }>(client.page, 'remote.saved', { of })).copy;

async function snapshot(client: MawsLaunch, of: string, dir: string, bundle: string) {
  const { page } = client;
  await expect.poll(async () => (await saved(client, of))?.text.includes(retained) ?? false, within).toBe(true);
  const copy = (await saved(client, of))!;
  clean(copy.text, 'saved conversation', excluded);
  expect(copy.text.includes('"denial":"permission-rule"'), 'the denied result survived as a denial').toBe(true);
  expect(copy.text.match(/An attachment · not saved on this Mac/g)?.length, 'the two versions were not silently skipped').toBe(2);
  const { under } = await invoke<{ under: string | null }>(page, 'remote.keeps', { of, lane: 'B' });
  if (!under) throw new Error('no valid permission for the original handover');
  const layout = join(client.userData, 'layout.json');
  await expect.poll(() => existsSync(layout) && readFileSync(layout).includes(of), within).toBe(true);
  const files = join(dir, 'kept');
  cpSync(kept(client), files, { recursive: true });
  copyFileSync(layout, join(dir, 'layout.json'));
  scan(dir);
  const result = await client.app.evaluate(async ({ app }, args) => {
    if (!app.commandLine.hasSwitch('use-mock-keychain') || process.env.MAWS_E2E !== '1' || app.getPath('userData') !== args.profile) throw new Error('not the scratch sealer');
    const { createRequire } = process.getBuiltinModule('node:module') as typeof import('node:module');
    const check = createRequire(args.bundle)(args.bundle) as { inspect(dir: string, of: string, retained: string, excluded: string[]): Promise<string> };
    return check.inspect(args.dir, args.of, args.retained, args.excluded);
  }, { profile: client.userData, dir: files, bundle, of, retained, excluded });
  expect(result, 'unprojected bytes of the encrypted backup').toBe('clean');
  return { of, under, ...copy };
}

function gone(client: MawsLaunch, signedOut: boolean) {
  const dir = kept(client);
  return !existsSync(dir) || readdirSync(dir).every((name) => !signedOut && name === 'key');
}

async function inaccessible(client: MawsLaunch, stage: TwoMachines, s: Session, signedOut: boolean) {
  const { page } = client;
  await expect.poll(() => gone(client, signedOut), { ...within, message: 'no kept files of B' }).toBe(true);
  await expect.poll(async () => {
    const rows = await invoke<CommandOutput<'org.rows'>>(page, 'org.rows', undefined);
    return !(await machineOf(page, stage.b.ref)) && rows.rows.every((row) => row.machine !== stage.b.ref);
  }, within).toBe(true);
  await expect.poll(() => page.evaluate((word) => !document.body.textContent?.includes(word), retained), within).toBe(true);
  expect(await saved(client, s.address) === null, 'the old address yields no copy').toBe(true);
  const rows = await page.evaluate(async ({ id, machine }) => {
    const read = await window.maws.invoke('session.events', { appSessionId: id as AppSessionId, afterSeq: null, limit: null }, machine);
    return read.ok ? read.value.events.length : 0;
  }, { id: s.id, machine: stage.b.ref });
  expect(rows, 'no history, even from memory').toBe(0);
}

async function signedOut(client: MawsLaunch) {
  await expect.poll(async () => {
    const status = await invoke<CommandOutput<'org.status'>>(client.page, 'org.status', undefined);
    return status.state === 'registered' ? status.session : status.state;
  }, within).toBe('signed-out');
}

export async function localExchange(stage: TwoMachines, signOut?: () => Promise<void>) {
  const { page, scratch } = stage;
  if (!signOut) await signedOut(stage.a);
  const cwd = join(scratch, 'local-checkout');
  mkdirSync(cwd);
  const config = join(stage.a.userData, 'claude-config');
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [cwd]: { hasTrustDialogAccepted: true } } }));
  const near = { ...stage.native, appHost: undefined, scratch: join(scratch, 'local'), scene: null, cwd,
    host: { claudeConfigDir: config, request: <T>(name: string, args?: unknown) => invoke<T>(page, name, args) } };
  const mine = await create(near, 32, 7);
  await openWarm(near, mine, 'B');
  const send = async (text: string, barrier: string) => {
    await expect(main(page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', mine.address, within);
    writeFileSync(join(near.scratch, mine.engine + '.armed'), JSON.stringify({ barrier, expected: text }));
    await message(page).click();
    await page.keyboard.insertText(text);
    const answers = main(page).getByText('RW entered', { exact: true });
    const count = await answers.count();
    const start = performance.now();
    await page.keyboard.press('Enter');
    await expect(answers).toHaveCount(count + 1, within);
    await painted(answers.last());
    if (signOut) console.log('RW_BUSY local', barrier, 'Enter → answer', Math.ceil(performance.now() - start), 'ms');
    expect((await tape(near, mine)).filter((e) => e.kind === 'entered' && e.barrier === barrier)).toHaveLength(1);
    const events = await invoke<CommandOutput<'session.events'>>(page, 'session.events', { appSessionId: mine.id, afterSeq: null, limit: null });
    expect(events.events.filter((e) => e.kind === 'user.message' && JSON.stringify(e.content).includes(text))).toHaveLength(1);
  };
  if (signOut) {
    await send('Work on this computer.', 'before');
    await signOut();
    await signedOut(stage.a);
  }
  await send('Continue entirely on this computer.', 'signed-out');
  await signedOut(stage.a);
}

export async function copies(stage: TwoMachines): Promise<void> {
  const { a, b, scratch } = stage;
  const c = await stage.second();
  const clients = [a, c];
  const homes = ['client', 'responder'].map((name) => join(scratch, name));
  const audits = await Promise.all(clients.map((client, i) => observe(client, homes[i], capture(client.app))));
  const bundle = await reader(scratch);
  const s = await stage.appSession(6);
  // The same filename with two different bodies. Both must reach the clients before an absence can count.
  for (const [index, bytes] of data.entries()) {
    const sent = await b.request<{ disposition: string }>('session.send', { appSessionId: s.id, content: [
      { type: 'text', text: index === 0 ? 'rw ready' : 'rw copy' },
      { type: 'document', title: 'notes.pdf', source: { type: 'base64', media_type: 'application/pdf', data: bytes } },
    ] });
    expect(['sent', 'queued']).toContain(sent.disposition);
    await expect.poll(async () => {
      const { events } = await b.request<CommandOutput<'session.events'>>('session.events', { appSessionId: s.id, afterSeq: null, limit: null });
      const user = events.findIndex((e) => e.kind === 'user.message' && JSON.stringify(e.content).includes(bytes));
      return user !== -1 && events.slice(user + 1).some((e) => e.kind === 'turn.ended');
    }, within).toBe(true);
    await stage.atRest(s);
  }
  const backups = clients.map((_, i) => join(scratch, 'backup-' + i));
  const late: Awaited<ReturnType<typeof snapshot>>[] = [];
  for (const [i, client] of clients.entries()) {
    const { page } = client;
    await stage.select(s, page);
    await stage.rest(page);
    await expect(main(page).getByText(retained).first()).toBeVisible(within);
    const live = JSON.stringify(await invoke(page, 'session.events', { appSessionId: s.id, afterSeq: null, limit: null, results: true }, b.ref));
    expect(onWire.every((mark) => live.includes(mark)), 'all excluded probes reached this client').toBe(true);
    late.push(await snapshot(client, s.address, backups[i], bundle));
    await diagnostics(client);
    await stage.select(s, page);
    await expect(main(page).getByText(retained).first()).toBeVisible(within);
    audits[i]();
  }

  const busy = await stage.appSession(8);
  await stage.work(busy);
  await expect.poll(() => stage.running(busy), within).toBe(true);
  stage.route.cut();
  for (const client of clients) await expect.poll(async () => (await machineOf(client.page, b.ref))?.state, within).not.toBe('up');
  await test.step('sign out offline; a local session still takes and answers a message', async () => {
    await invoke(a.page, 'org.signOut', undefined);
    await signedOut(a);
    await inaccessible(a, stage, s, true);
    await localExchange(stage);
    expect(await stage.running(busy), 'the concurrent work on B never ended').toBe(true);
  });
  await test.step('C hears the signed removal while cut off from B', async () => {
    expect((await saved(c, s.address))?.text.includes(retained)).toBe(true);
    await stage.scene.org.drop(b.ref);
    await stage.scene.orgMoved();
    await inaccessible(c, stage, s, false);
  });

  for (const [i, client] of clients.entries()) {
    const first = i === 0;
    await test.step((first ? 'sign-out' : 'removal') + ': stale handover and offline recovery from an old backup', async () => {
      await invoke(client.page, 'remote.save', late[i]);
      await inaccessible(client, stage, s, first);
      await diagnostics(client);
      await quitForRestart(client.app); // also flushes pending copy writes
      expect(gone(client, first), 'quit did not republish the copy').toBe(true);
      audits[i]();
      cpSync(join(backups[i], 'kept'), kept(client), { recursive: true });
      copyFileSync(join(backups[i], 'layout.json'), join(client.userData, 'layout.json'));
      expect(gone(client, first)).toBe(false);
      // Do not plant the plaintext control itself in the profile we scan.
      const witness = watchContent(retained, s.address).replace(JSON.stringify(retained), JSON.stringify([...retained]) + ".join('')");
      writeFileSync(join(client.userData, 'rw-access.cjs'), witness, { flag: 'wx', mode: 0o600 });
      let checkOutput!: () => void;
      const returned = await onLaunched((app) => { checkOutput = capture(app); }, () => stage.launch(first ? 'first' : 'second'));
      const check = await observe(returned, homes[i], checkOutput);
      if (first) await signedOut(returned);
      await inaccessible(returned, stage, s, first);
      await diagnostics(returned);
      const seen = await returned.app.evaluate(() => (globalThis as unknown as { __rwAccess: { armed: boolean; exposed: boolean } }).__rwAccess);
      expect(seen, 'no flash of a restored conversation or control').toEqual({ armed: true, exposed: false });
      check();
    });
  }
}
