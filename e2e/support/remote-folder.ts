// A folder on B open in a New chat of A's, and the chats started from it (docs/protocol/folder-binding.md): the scene
// e2e/remote.spec.ts plays for a chat's start and e2e/remote-folder.spec.ts for a folder's whole life. B is a machine of
// its own on this computer, or on another one (`far`), so what stands on B's disk is made and read through `ground`.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { SessionEvent } from '../../src/shared/graph/events';
import { addressOf } from '../../src/shared/machine/address';
import { isolatedGitEnv } from '../../test/support/git-env';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './launch';
import { chooseMachine, composerOf, invoke, keepMainLines, machineOf, main, mainSaid, newChatInNoProject, paneSaid, placeItem, projectChip, quoting } from './remote-page';
import { B_NAME, startRemoteScene, type RemoteScene } from './remote-scene';
import type { NativeRoute } from '../../test/support/rw/route';
import type { FarMachine } from './rw/far-machine';
import { openSurface, surface } from './shell';
import { SideJournal } from './side-replay';

/** What a scene's helper has started, held as each is acquired: the caller's `finally` stops them, A first, whatever failed. */
export type Held = { scene: RemoteScene | null; a: MawsLaunch | null; transcript?: () => void };

/** B's disk, wherever B is. */
export interface Ground {
  /** A directory of this scene's own there, by its real path. */
  root: string;
  /** This repository there. */
  tree: string;
  /** A Node of its own there. */
  node: string;
  /** A script run there in bash, with git on nobody's settings; what it printed, or it throws. */
  sh(script: string): string;
  read(path: string): string | null;
  /** A file made here, there: its path. */
  put(path: string): string;
}
/** A path or a word as bash reads it whole. */
export const q = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
export const hereGround = (root: string): Ground => ({
  root,
  tree: REPO_ROOT,
  node: process.execPath,
  sh: (script) => execFileSync('/bin/bash', ['-euc', script], { env: isolatedGitEnv(), encoding: 'utf8' }).trimEnd(),
  read: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
  put: (path) => path,
});

export const B_LOGIN = 'Claude Max account'; // what B's engine reports (`Login`, `Organization`: pass2/auto-unrouted's rows)
export const B_ORGANIZATION = 'B owner’s organization';
export const TRUST_BOOTSTRAP = 'spikes/protocol-probe/fixtures/pass3/trust-bootstrap-recorded.jsonl'; // e2e/sessions.spec.ts's
const START_ANY = 'b0c0d0e0-0000-4000-8000-0000000006';
export const START_REPO = 'start-repo';
export const START_FILE = 'notes.txt';
export type StartJournal = { folder: string; reply: string; trust?: true };

export interface SceneOptions {
  root: string;
  aUserData: string;
  env?: Record<string, string>;
  appEnv?: Record<string, string>;
  requireFirst?: string;
  /** Enroll another test machine before the app reads its org. */
  peer?: Parameters<typeof startRemoteScene>[0]['silent'];
  untrusted?: string;
  /** Told of each start of the app, before anything is asked of it. */
  onLaunch?: (launch: MawsLaunch) => void;
  /** Folders trusted on B beside those a chat starts in: a linked worktree's trust is its repository's. */
  trusted?: string[];
  /** Where the pictures go, under test-results/. */
  shots?: string;
  /** B on another computer (./rw/far-machine.ts); this one when absent. */
  far?: FarMachine;
  /** B's engine as a process of its own, started through the folder's `enter`, in place of the replay. */
  engine?: string;
  /** Another build's checkout for B, and for A. */
  bRoot?: string;
  aRoot?: string;
  /** A second app of the same person: its profile. */
  secondUserData?: string;
  /** A way to B of a given make (its first launch's), in place of this computer's own loopback. */
  route?: NativeRoute;
}

/** B with `folders` in its home and one replay a start, in turn, and A over `carrier`. */
export async function startScene(carrier: 'relay' | 'direct', made: (bHome: string, ground: Ground) => StartJournal[], held: Held, opts: SceneOptions) {
  const ground = opts.far?.ground ?? hereGround(opts.root);
  const bHome = join(ground.root, 'b-home');
  const journals = join(opts.root, 'journals');
  mkdirSync(journals);
  const repo = join(bHome, START_REPO);
  // README stays as committed: a checkout all of whose top files are changed isn't told from another (index/projects.ts, `holdsHead`)
  ground.sh(`mkdir -p ${q(join(repo, 'src'))} && cd ${q(repo)} && printf 'first line\\n' > ${START_FILE} && printf 'Read me\\n' > README && printf 'export const here = true;\\n' > src/main.ts && git init -q -b main && git add . && git commit -qm first`);
  const starts = made(bHome, ground);
  const engines = starts.map((_, i) => `${START_ANY}${String(i).padStart(2, '0')}`);
  const fixtures = starts.flatMap(({ folder, reply, trust }, i) => {
    const journal = new SideJournal(engines[i]!, folder, [{ label: 'Login', value: B_LOGIN }, { label: 'Organization', value: B_ORGANIZATION }]);
    journal.turn(reply);
    return [...(trust ? [join(ground.tree, TRUST_BOOTSTRAP)] : []), ground.put(journal.write(journals, `b-start-${i}`))];
  });
  const trusted = [...new Set([...starts.map((s) => s.folder), ...(opts.trusted ?? []).map((name) => join(bHome, name))])].filter((folder) => folder !== opts.untrusted);
  const files = {
    '.claude.json': JSON.stringify({ hasCompletedOnboarding: true, projects: Object.fromEntries(trusted.map((folder) => [folder, { hasTrustDialogAccepted: true }])) }),
    'settings.json': JSON.stringify({ permissions: { defaultMode: 'default' } }),
  };
  const scene = (held.scene = await startRemoteScene({
    scratch: join(opts.root, 'scene'),
    aUserData: opts.aUserData,
    ...(opts.secondUserData !== undefined && { secondUserData: opts.secondUserData }),
    directPipe: true,
    ...(opts.peer && { silent: opts.peer }),
    ...(opts.route && { route: opts.route }),
    ...(opts.far && { elsewhere: await opts.far.elsewhere(files) }),
    b: {
      root: '/tmp',
      ...(opts.bRoot !== undefined && { buildRoot: opts.bRoot }),
      env: { ...(opts.engine === undefined ? { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixtures.join(',') } : { MAWS_E2E_ENGINE_BIN: opts.engine }), HOME: bHome, DISABLE_AUTOUPDATER: '1', ...opts.env },
      prepare: ({ claudeConfigDir }) => {
        for (const [name, text] of Object.entries(files)) writeFileSync(join(claudeConfigDir, name), text);
      },
    },
  }));
  const { b } = scene;
  opts.route?.bindTarget(b.ref);
  const ways = [scene.aHub, scene.aDirect!];
  let page!: Page;
  const linkIs = (state: 'up' | 'not up') =>
    expect.poll(async () => { const link = await machineOf(page, b.ref); return state === 'up' ? `${link?.state} ${link?.carrier}` : link?.state === 'up' ? 'up' : 'not up'; }, { timeout: 90_000, intervals: [100], message: `A's link to B is ${state}\n${mainSaid(page)}` }).toBe(state === 'up' ? `up ${carrier}` : 'not up');
  const launch = async (which: 'first' | 'second' = 'first') => {
    const a = await launchMaws({ userData: which === 'first' ? opts.aUserData : opts.secondUserData!, ...(opts.aRoot !== undefined && { root: opts.aRoot }), ...(opts.requireFirst && { requireFirst: opts.requireFirst }), env: { ...opts.appEnv, MAWS_DEV_ORG: scene.devOrgDir(carrier === 'direct', which), MAWS_MACHINE_NAME: which === 'first' ? 'A' : 'C', MAWS_E2E_STEP_UP: 'accept' } });
    keepMainLines(a);
    opts.onLaunch?.(a);
    turnTo(a);
    await linkIs('up');
    return page;
  };
  /** The app the scene's words are about from here on. */
  const turnTo = (a: MawsLaunch) => {
    held.a = a;
    page = a.page;
  };
  await launch();
  type Live = { appSessionId: string; engineSessionId: string | null };
  const running = async () => (await b.request<Live[]>('engine.sessions')).map((s) => s.engineSessionId);
  const said = async () =>
    `${await paneSaid(page)}\nthe box: ${(await composerOf(page).innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 300)}\nmain's starts: ${JSON.stringify(await invoke(page, 'intent.starts', undefined).catch(String))}\nB's engine sessions: ${JSON.stringify(await b.request('engine.sessions').catch(String))}\n${mainSaid(page)}\nB's log:\n${b.log().split('\n').filter((line) => /folder|spawn|session\.|trust|refus|replay|endpoint/i.test(line)).slice(-40).join('\n')}`;
  const shots = join(REPO_ROOT, 'test-results', opts.shots ?? 'rw9-f6');
  mkdirSync(shots, { recursive: true });
  return {
    b, bHome, repo, ground, scene, ways, launch, turnTo, linkIs, said, running,
    /** B's MAWS started again after `begun` starts: its replays are counted by a run of it, so it is given those left. */
    restartB: (begun: number, between?: () => void) => b.restart({ ...(between && { between }), env: { MAWS_E2E_REPLAY_FIXTURES: fixtures.slice(begun).join(',') } }),
    get page() { return page; },
    /** Both looks of what is on screen, or one where the state passes. */
    shot: async (name: string, themes: readonly ('dark' | 'light')[] = ['dark', 'light']) => {
      if (carrier === 'direct') return; // once is enough
      for (const theme of themes) {
        await invoke(page, 'settings.set', { theme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
      }
    },
    /** A New chat with a folder of B's home open in it. */
    openFolder: async (name: string) => {
      await newChatInNoProject(page);
      await chooseMachine(page, B_NAME);
      await openSurface(page, 'Files');
      await projectChip(page, null).click();
      await placeItem(page, 'Open folder').click();
      const sheet = page.getByRole('dialog', { name: `Open a folder on ${B_NAME}` });
      for (const part of name.split('/')) await quoting(sheet.getByRole('list', { name: `Folders on ${B_NAME}` }).getByRole('button', { name: part, exact: true }).click({ timeout: 60_000 }), said);
      await expect(sheet.getByText(`~/${name}`, { exact: true })).toBeVisible({ timeout: 30_000 });
      await sheet.getByRole('button', { name: 'Open', exact: true }).click();
      await quoting(expect(surface(page, 'files').locator(`[role="treeitem"][data-path=${JSON.stringify(join(bHome, name))}]`), 'the folder in Files').toBeVisible({ timeout: 60_000 }), said);
    },
    write: async (text: string) => {
      await composerOf(page).click();
      await page.keyboard.type(text);
    },
    starting: () => page.getByRole('status', { name: 'Starting', exact: true }),
    /** The session B runs start `i` in, listed there as its sminos does. */
    session: async (i: number): Promise<string> => {
      let app = '';
      let engine = engines[i]!;
      // a real engine names its own session: the one in this start's folder
      const mine = async (s: Live) => (opts.engine === undefined ? s.engineSessionId === engine : s.engineSessionId !== null && (await b.request<{ directory: string } | null>('session.get', { appSessionId: s.appSessionId }))?.directory === starts[i]!.folder);
      const find = async () => {
        for (const s of await b.request<Live[]>('engine.sessions')) if (await mine(s)) return (engine = s.engineSessionId!, s.appSessionId);
        return '';
      };
      await quoting(expect.poll(async () => (app = await find()), { timeout: 120_000, intervals: [100], message: `B runs start ${i}` }).not.toBe(''), said);
      await scene.sminos.list({ engine, app, owners: [scene.member], project: `e2e-remote-start-${i}`, title: `Start ${i}`, cwd: starts[i]!.folder });
      return app;
    },
    /** The tab on screen becomes `app`'s. */
    moved: async (app: string) => {
      await quoting(expect(main(page).locator(`[data-composer="${addressOf(b.ref, app)}"]:visible`), 'the tab is the chat B started').toBeVisible({ timeout: 120_000 }), said);
    },
    directory: async (app: string) => (await b.request<{ directory: string } | null>('session.get', { appSessionId: app }))?.directory,
    /** What the person wrote to the chat, as B has it. */
    written: async (app: string) => (await b.request<{ events: SessionEvent[] }>('session.events', { appSessionId: app, afterSeq: null, limit: null })).events.flatMap((e) => (e.kind === 'user.message' && !e.isReplay ? [JSON.stringify(e.content)] : [])),
    projects: async () => (await b.request<{ projects: { directory: string }[] }>('session.projects.list')).projects.map((p) => p.directory),
    /** Those somebody registered there, and not the index found by a chat's own transcript. */
    registered: async () => (await b.request<{ projects: { directory: string; discovered?: boolean }[] }>('session.projects.list')).projects.filter((p) => p.discovered !== true).map((p) => p.directory),
  };
}
