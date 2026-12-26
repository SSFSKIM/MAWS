// C10's end-to-end spec (C10 execution document, M4). The cases the M4 gate names start through C7's composer: the
// prompt typed into the unstarted tab's editor and sent, the location chosen with its Location chip, the trust and
// failure cards docked in the composer's place; the others start through `window.maws.invoke`, where the case needs
// no turn. Each case launches the built app with the replay transport
// (`MAWS_ENGINE_REPLAY=1`) and its own `MAWS_E2E_REPLAY_FIXTURES` (M3's seam: each launch takes the next fixture and
// pins its recorded id), a temp config home (`CLAUDE_CONFIG_DIR`) holding a synthetic `.claude.json` and any
// transcripts the case needs, a throwaway profile, and scratch repositories under the temp root. No engine runs; the
// owner's `~/.claude`, `~/.claude.json` and checkouts are never read or written, and Delete's Trash move lands in a
// temp directory (`MAWS_E2E_TRASH_DIR`, main's e2e seam), never the owner's `~/.Trash`. No native panel opens:
// under MAWS_E2E `layout.pickFiles` answers from `MAWS_E2E_PICK_PATHS` or as cancelled (main's pick seam).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto'; // the files service's content hash
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { fixtureIdentity } from '../test/support/fixture-session-id';
import { runGit } from '../test/support/git-fixture';
import { ScratchRepo } from '../test/support/scratch-repo';
import { StoreFixture } from '../test/support/store-fixture';
import { addressed } from './support/address';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { slashPaletteMovesNothing } from './support/palette-geometry';
import { startBrowserServer } from './support/browser-server'; // UX wave U6b-4b: the loopback page a link opens
import { activeMainTab, mainTabById, mainTabs, sideColumn, sideTab } from './support/shell'; // UX wave U6e: the side column and its tabs
import { minimalPdf } from './support/media-fixtures'; // UX wave U6b-2: the linked PDF
import { newChatIn, openProject, projectLine, projectRow, showProjectList, sidebarRow } from './support/sidebar';
import { expectDrawn, expectNewChatInFront } from './support/screen-reader-only';

const FIXTURES = 'spikes/protocol-probe/fixtures';
const AUTO_ROUTED = `${FIXTURES}/pass2/auto-routed.jsonl`;
const BOOTSTRAP = `${FIXTURES}/pass3/trust-bootstrap-recorded.jsonl`;
const FORK_START = `${FIXTURES}/pass3/fork-pinned-id-start.jsonl`;
const FORK_FORK = `${FIXTURES}/pass3/fork-pinned-id-fork.jsonl`;
const READ_ONLY = `${FIXTURES}/pass3/read-only-permission.jsonl`;

function invoke<N extends CommandName>(page: Page, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  return page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name as string, input as unknown] as const) as Promise<CommandResult<N>>;
}

function value<N extends CommandName>(result: CommandResult<N>) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

// The setup events, collected from before the first start.
async function collectSetup(page: Page): Promise<void> {
  await page.evaluate(() => {
    const log: unknown[] = [];
    (window as unknown as { __c10: unknown[] }).__c10 = log;
    window.maws.on('session.setup', (payload) => log.push(payload));
  });
}
type Setup = { appSessionId: string; phase: string; detail: string | null; outcome: { kind: string; engineSessionId?: string; message?: string } | null };
const setupOf = async (page: Page, id: string) => ((await page.evaluate(() => (window as unknown as { __c10: Setup[] }).__c10)) as Setup[]).filter((e) => e.appSessionId === id);
const untilPhase = (page: Page, id: string, phase: string) => expect.poll(async () => (await setupOf(page, id)).map((e) => e.phase), { timeout: 20_000 }).toContain(phase);

type Row = { direction: string; frame: Record<string, unknown> & { event?: string; cwd?: string; args?: string[]; request?: { subtype?: string; workspaceTrust?: unknown } } };
// Every journal row of a session, oldest file first (its `.jsonl` files alone).
function journal(maws: MawsLaunch, appSessionId: string): Row[] {
  const dir = join(maws.userData, 'engine-host', 'journal', appSessionId);
  return readdirSync(dir)
    .filter((file) => file.endsWith('.jsonl')) // P5 O16: a hosted launch's host map (`<launchId>.hseq`) sits beside its journal
    .sort()
    .flatMap((file) => readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row));
}
const spawnRow = (maws: MawsLaunch, id: string) => journal(maws, id).find((r) => r.direction === 'meta' && r.frame.event === 'spawn')!.frame;
const initializeRequest = (maws: MawsLaunch, id: string) => journal(maws, id).find((r) => r.direction === 'out' && r.frame.request?.subtype === 'initialize')!.frame.request!;

interface Case {
  maws: MawsLaunch;
  page: Page;
  store: StoreFixture;
  trash: string; // where Delete's moves land (MAWS_E2E_TRASH_DIR), inside the temp config home
  repos: ScratchRepo[];
  dispose(): Promise<void>;
}

// One launch over a temp config home trusting `trusted`, with the case's replay fixtures in launch order; `env` adds to
// the launch's environment.
async function launchCase(opts: { fixtures: string[]; trusted: string[]; userData?: string; store?: StoreFixture; env?: Record<string, string> }): Promise<Omit<Case, 'repos'>> {
  const store = opts.store ?? (await StoreFixture.create());
  writeFileSync(join(store.configHome, '.claude.json'), `${JSON.stringify({ projects: Object.fromEntries(opts.trusted.map((key) => [key, { hasTrustDialogAccepted: true }])) }, null, 2)}\n`);
  // W3: the replayed launches were recorded in the default mode (C10's probes; auto-routed's initialize answers auto
  // either way), so the user's defaultMode says default: an auto seed would have the host send a fallback the
  // recordings never saw
  writeFileSync(join(store.configHome, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
  const trash = join(store.configHome, 'e2e-trash');
  mkdirSync(trash, { recursive: true });
  const maws = await launchMaws({
    env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: opts.fixtures.join(','), CLAUDE_CONFIG_DIR: store.configHome, MAWS_E2E_TRASH_DIR: trash, ...opts.env },
    ...(opts.userData ? { userData: opts.userData } : {}),
  });
  await expect(maws.page.locator('[data-region="main"]')).toBeVisible();
  await collectSetup(maws.page);
  return { maws, page: maws.page, store, trash, dispose: () => maws.cleanup() };
}

async function addProject(page: Page, directory: string): Promise<{ id: string; name: string }> {
  const project = value(await invoke(page, 'session.projects.add', { directory }));
  return { id: project.id, name: project.name };
}

// "+" on the project's row (W11: on hover; the project expanded too, so its rows show): C5's createSession runs C10's
// creator; the tab opens on the unstarted session's heading.
async function plus(page: Page, name: string): Promise<string> {
  await openProject(page, name);
  await newChatIn(page, name);
  await expectNewChatInFront(page, name);
  const intents = value(await invoke(page, 'session.intent.list', undefined)).intents;
  return intents.at(-1)!.appSessionId;
}

// Direct, so the relay pre-check never depends on whether this Mac's relay is up (the replay transport ignores the
// route). No chip sets the route of an unstarted session (C7's frame has none; the relay card's "Run direct" is the
// owner's way), so the case sets it through the command the card's continuation would.
async function routeDirect(page: Page, id: string): Promise<void> {
  value(await invoke(page, 'session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } }));
}

// C7's composer in the focused tab: its editor, and Send (the submit control) once the text is in.
const editor = (page: Page) => page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' });
async function send(page: Page, text: string): Promise<void> {
  await editor(page).click();
  await page.keyboard.type(text);
  await expect(editor(page)).toHaveText(text);
  const control = page.locator('[data-region="main"] [data-submit-state]');
  await expect(control).toHaveText('Send');
  await control.click();
}

// The project row's Worktree checkbox (New chat, 2026-10-01, the owner's ruling after Codex): the first send creates a
// new worktree named for the project with a short id; answers the name the intent holds.
async function checkWorktree(page: Page, id: string, repoRoot: string): Promise<string> {
  const box = page.locator('[data-project-row]').getByRole('checkbox', { name: 'Worktree' });
  await box.click(); // controlled: checked once main has the patched location
  await expect(box).toBeChecked();
  const location = value(await invoke(page, 'session.intent.get', { appSessionId: id }))!.location;
  const name = location?.kind === 'newWorktree' ? location.name : '';
  expect(name).toMatch(/^[a-z0-9-]+-[0-9a-f]{4}$/);
  expect(location).toEqual({ kind: 'newWorktree', repoRoot, name, branch: { kind: 'new', name: `worktree-${name}`, base: 'HEAD' } });
  return name;
}

// The turns C3 reports ended, per session, from before the first start.
async function collectTurns(page: Page): Promise<void> {
  await page.evaluate(() => {
    const turns: unknown[] = [];
    (window as unknown as { __c10Turns: unknown[] }).__c10Turns = turns;
    window.maws.on('session.eventBatch', (b) => b.events.forEach((e) => e.kind === 'turn.ended' && turns.push(b.appSessionId)));
  });
}
const turnEnded = (page: Page, id: string) => expect.poll(() => page.evaluate(() => (window as unknown as { __c10Turns: string[] }).__c10Turns), { timeout: 20_000 }).toContain(id);

// Where the M4a cases need no turn, the chips' patch and the start go through the commands they call.
async function startDirect(page: Page, id: string, patch: CommandInput<'session.intent.patch'>['patch'] = {}, message: CommandInput<'session.start'>['message'] = null) {
  value(await invoke(page, 'session.intent.patch', { appSessionId: id, patch: { gateway: 'direct', ...patch } }));
  return value(await invoke(page, 'session.start', { appSessionId: id, message, options: {} }));
}

// A session's row in the sidebar (W11: inside its expanded project).
const row = async (page: Page, id: string) => page.locator(`[data-region="sidebar"] [role="treeitem"][data-menu="session:${await addressed(page, id)}"]`);

// A main process built without the pick seam would put the native Open panel on this desktop at the first pick, so a
// case that picks first checks that the build it launched carries the seam.
function assertPickSeamBuilt(maws: MawsLaunch): void {
  const bundles = maws.packaged
    ? [join(dirname(dirname(process.env.MAWS_E2E_EXECUTABLE!)), 'Resources', 'app.asar')]
    : readdirSync(join(REPO_ROOT, 'out/main')).filter((f) => f.endsWith('.js')).map((f) => join(REPO_ROOT, 'out/main', f));
  const built = bundles.some((file) => existsSync(file) && readFileSync(file).includes('MAWS_E2E_PICK_PATHS'));
  if (!built) throw new Error(`the launched build has no e2e pick seam (${bundles.join(', ')}); rebuild before picking`);
}

async function menu(page: Page, id: string, item: string): Promise<void> {
  await (await sidebarRow(page, { appSessionId: id })).click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

// An application-menu item clicked in main by its id (Playwright's keyboard never reaches a macOS menu accelerator:
// shell.spec.ts); answers its accelerator.
async function appMenu(maws: MawsLaunch, id: string): Promise<string | null> {
  const accelerator = await maws.app.evaluate(({ Menu }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item?.enabled) return false;
    item.click();
    return item.accelerator ?? null;
  }, id);
  expect(accelerator, `menu item ${id} exists and is enabled`).not.toBe(false);
  return accelerator as string | null;
}

// The tab ids of the strip in order.
const tabIdsOf = (page: Page) => mainTabs(page).getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id') ?? ''));

// Started sessions of `repo` for C4 to index, one transcript each (`first` its first prompt, and so its title).
async function seedSessions(store: StoreFixture, repo: ScratchRepo, sessions: { sid: string; first: string }[]): Promise<void> {
  for (const [n, { sid, first }] of sessions.entries()) {
    await store.addTranscript(repo.root, sid, [{ type: 'user', uuid: `u-${sid}`, parentUuid: null, cwd: repo.root, sessionId: sid, timestamp: `2026-09-29T10:0${n}:00.000Z`, message: { role: 'user', content: first } }]);
  }
}
// Their records once indexed, in the order given.
async function indexed(page: Page, sids: string[]): Promise<string[]> {
  await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.filter((r) => sids.includes(r.engineSessionId ?? '')).length, { timeout: 20_000, message: 'the seeded sessions are indexed' }).toBe(sids.length);
  const records = value(await invoke(page, 'session.list', {})).sessions;
  return sids.map((sid) => records.find((r) => r.engineSessionId === sid)!.appId);
}

// The fork's app id: its intent while it sets up (or waits on a card), else its record once bound.
async function forkOf(page: Page, source: string): Promise<string> {
  let fork: string | undefined;
  await expect
    .poll(async () => {
      fork =
        value(await invoke(page, 'session.intent.list', undefined)).intents.find((i) => i.kind === 'fork')?.appSessionId ??
        value(await invoke(page, 'session.list', {})).sessions.find((r) => r.appId !== source)?.appId;
      return fork;
    }, { timeout: 20_000 })
    .toBeDefined();
  return fork!;
}

// An application-menu item's enabled state by its id (null: no such item).
const menuEnabled = (maws: MawsLaunch, id: string) => maws.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled ?? null, id);

test.describe('sessions', () => {
  let current: Case | null = null;
  test.afterEach(async () => {
    const c = current;
    current = null;
    if (!c) return;
    try {
      await c.dispose();
    } finally {
      c.repos.forEach((r) => r.dispose());
      await c.store.dispose();
    }
  });

  async function begin(opts: { fixtures: string[]; untrusted?: number; trusted?: number }): Promise<Case & { trustedRepos: ScratchRepo[]; untrustedRepos: ScratchRepo[] }> {
    const trustedRepos = await Promise.all(Array.from({ length: opts.trusted ?? 1 }, () => ScratchRepo.create()));
    const untrustedRepos = await Promise.all(Array.from({ length: opts.untrusted ?? 0 }, () => ScratchRepo.create()));
    const launched = await launchCase({ fixtures: opts.fixtures, trusted: trustedRepos.map((r) => r.root) });
    current = { ...launched, repos: [...trustedRepos, ...untrustedRepos] };
    return { ...current, trustedRepos, untrustedRepos };
  }

  test('unstarted tab, trust bootstrap and first send into a new worktree: the prompt typed into the composer docks the trust card; Trust and start runs the bootstrap under an id of its own, then the session in the worktree the checkbox asked for, and the turn plays to its end', async () => {
    const { page, maws, untrustedRepos } = await begin({ fixtures: [BOOTSTRAP, AUTO_ROUTED], untrusted: 1 });
    const repo = untrustedRepos[0]!;
    const project = await addProject(page, repo.root);
    const id = await plus(page, project.name);
    await expect(await row(page, id), 'an unstarted session has no sidebar row').toHaveCount(0);
    await routeDirect(page, id);
    const name = await checkWorktree(page, id, repo.root);
    await collectTurns(page);
    const prompt = fixtureIdentity(AUTO_ROUTED).firstPrompt!;
    await send(page, prompt.display);
    const card = page.getByRole('group', { name: 'Trust this folder?' });
    await expect(card, 'docked in the composer’s place').toBeVisible();
    expect(value(await invoke(page, 'session.intent.get', { appSessionId: id }))!.message, 'the message waits behind the card').toEqual({ content: prompt.content, display: prompt.display });
    await card.getByRole('button', { name: 'Trust and start' }).click();
    await untilPhase(page, id, 'ready');
    const events = await setupOf(page, id);
    const bootstrapId = fixtureIdentity(BOOTSTRAP).sessionId;
    expect(events.filter((e) => e.phase === 'trusting').map((e) => e.detail)).toEqual([`Trusting ${repo.root}`, `Trust recorded for ${repo.root} (bootstrap ${bootstrapId})`]);
    expect(events.at(-1)!.outcome).toEqual({ kind: 'ready', engineSessionId: fixtureIdentity(AUTO_ROUTED).sessionId, firstTurn: 'sent' });
    const worktree = join(repo.root, '.claude/worktrees', name);
    expect(await runGit(repo.root, ['worktree', 'list', '--porcelain'])).toContain(`worktree ${worktree}\n`);
    expect(spawnRow(maws, id).cwd, 'the session runs in the worktree').toBe(worktree);
    expect(initializeRequest(maws, id).workspaceTrust).toEqual({ accepted: true, directory: repo.root });
    await expect(await row(page, id)).toBeVisible();
    await expect(page.getByRole('heading', { name: `New chat in ${project.name}` }), 'the tab became the session').toHaveCount(0);
    await turnEnded(page, id);
    await expect(page.locator('[data-region="main"]').getByText(prompt.display, { exact: true }).first(), 'the transcript hydrated: the prompt shows as its bubble').toBeVisible();
    expect(value(await invoke(page, 'session.intent.get', { appSessionId: id })), 'bound: the intent is gone').toBeNull();
    expect(value(await invoke(page, 'session.queue.list', { appSessionId: id })).entries).toEqual([]);
    expect(readdirSync(join(maws.userData, 'engine-host', 'journal')), 'the bootstrap id was forgotten at release').toEqual([id]);
    expect(maws.consoleErrors()).toEqual([]);
  });

  test('fork in place with distinct ids: a space of its own, a pinned id, two records', async () => {
    const { page, maws, trustedRepos } = await begin({ fixtures: [FORK_START, FORK_FORK] });
    const project = await addProject(page, trustedRepos[0]!.root);
    const source = await plus(page, project.name);
    // P3-F L242: a fork copies the source's engine conversation, which a no-message start does not have yet; the source
    // starts with its recording's own first prompt (the probe forked once that turn had written the start transcript),
    // and Fork waits for the turn to end
    await collectTurns(page);
    const prompt = fixtureIdentity(FORK_START).firstPrompt!;
    await startDirect(page, source, {}, { content: prompt.content as string, display: prompt.display });
    await untilPhase(page, source, 'ready');
    await turnEnded(page, source);
    await expect(await row(page, source)).toBeVisible();

    await menu(page, source, 'Fork');
    const fork = await forkOf(page, source);
    // The source started Direct. Its replay's custom base URL is a mismatch, not a verified gateway route;
    // forkIntentOf carries that record's direct route. Relay health cannot tell us whether a card should exist.
    // Assert the inherited route itself, so a host with no relay exercises the same fork as the mini.
    await untilPhase(page, fork, 'ready');
    const sourceId = fixtureIdentity(FORK_START).sessionId;
    const forkId = fixtureIdentity(FORK_FORK).sessionId;
    expect(sourceId).not.toBe(forkId);
    const args = spawnRow(maws, fork).args!;
    expect(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2)).toEqual(['--resume', sourceId]);
    expect(args).toContain('--fork-session');
    expect(args[args.indexOf('--session-id') + 1]).toBe(forkId);
    const records = value(await invoke(page, 'session.list', {})).sessions;
    expect(records.map((r) => r.engineSessionId).sort()).toEqual([sourceId, forkId].sort());
    expect(records.map((r) => r.gateway.routed)).toEqual([false, false]);
    // session tabs (2026-12-22, Binding 5): the fork's own space is shown, and the source's keeps its chat
    await expect.poll(async () => tabIdsOf(page)).toEqual([`session:${await addressed(page, fork)}`]);
    await (await sidebarRow(page, { appSessionId: source })).click();
    await expect.poll(async () => tabIdsOf(page)).toEqual([`session:${await addressed(page, source)}`]);
  });

  test('rollback keeps the tab: a launch past the fixture list is refused, the worktree and record go, the failure card stays, and Back to editing returns the message to the editor', async () => {
    const repo = await ScratchRepo.create({ sentinels: false });
    const launched = await launchCase({ fixtures: [BOOTSTRAP], trusted: [] });
    current = { ...launched, repos: [repo] };
    const { page } = launched;
    const project = await addProject(page, repo.root);
    const id = await plus(page, project.name);
    const removed: string[] = [];
    await page.exposeFunction('__c10Removed', (appSessionId: string) => void removed.push(appSessionId));
    await page.evaluate(() => window.maws.on('session.removed', (e) => (window as unknown as { __c10Removed(id: string): void }).__c10Removed(e.appSessionId)));
    await routeDirect(page, id);
    const name = await checkWorktree(page, id, repo.root);
    await send(page, 'This launch will be refused.');
    // U1a §J (A13): a folder with nothing to load says so in one line, in place of the list of what trust would turn on
    const trust = page.getByRole('group', { name: 'Trust this folder?' });
    await expect(trust.getByText('Nothing in this folder loads or runs automatically.', { exact: true })).toBeVisible();
    await expect(trust.locator('dl'), 'and no list').toHaveCount(0);
    await trust.getByRole('button', { name: 'Trust and start' }).click();
    await untilPhase(page, id, 'failed');
    await expect.poll(() => removed).toEqual([id]);
    const card = page.getByRole('group', { name: 'The session did not start' });
    await expect(card).toBeVisible();
    await expect(card.getByText('replay_disabled: MAWS_E2E_REPLAY_FIXTURES has no fixture left for this launch')).toBeVisible();
    await expect(card.getByText(`Worktree ${name} removed`)).toBeVisible();
    await expect(card.getByText(`Branch worktree-${name} deleted`)).toBeVisible();
    await expect(card.getByText('Record removed')).toBeVisible();
    await expectNewChatInFront(page, project.name, { message: 'the tab stayed' });
    expect(await runGit(repo.root, ['worktree', 'list', '--porcelain'])).not.toContain(name);
    expect(await runGit(repo.root, ['branch', '--list', `worktree-${name}`])).toBe('');
    expect(value(await invoke(page, 'session.intent.get', { appSessionId: id }))).toMatchObject({ progress: { lastFailure: { phase: 'launching' } } });
    await card.getByRole('button', { name: 'Back to editing' }).click();
    await expect(card).toHaveCount(0);
    await expect(editor(page), 'the message is back in the editor').toHaveText('This launch will be refused.');
    await expect.poll(async () => value(await invoke(page, 'session.intent.get', { appSessionId: id }))!.message, { message: 'released in main' }).toBeNull();
  });

  test("C5's acceptance item 10, replay clause: a replayed read-only request reaches the session's row and its hover card's Allow once answers the broker; the session, with nothing under way, is then archived with no question and Archived sessions brings it back", async () => {
    test.setTimeout(120_000);
    const { page, trustedRepos } = await begin({ fixtures: [READ_ONLY] });
    const project = await addProject(page, trustedRepos[0]!.root);
    const id = await plus(page, project.name);
    await collectTurns(page);
    const prompt = fixtureIdentity(READ_ONLY).firstPrompt!;
    expect(await startDirect(page, id, {}, { content: prompt.content as string, display: prompt.display })).toEqual({ status: 'starting', appSessionId: id });
    await untilPhase(page, id, 'ready');

    // W5: the session's row (in its project, expanded by the "+" helper) waits with the approval glyph; its hover card holds
    // C7's X4 card in C5's hover placement (registered in C5's requestCard slot), the tool as its heading.
    const entry = await row(page, id);
    await expect(entry.getByRole('img', { name: 'Needs approval' })).toBeVisible({ timeout: 20_000 });
    const card = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Read' }) });
    await expect(async () => {
      await page.mouse.move(700, 400);
      await entry.hover();
      await expect(card).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 10_000 });
    await expect(card.getByText('Approval needed')).toBeVisible();
    await card.getByRole('button', { name: 'Allow once', exact: true }).click(); // U1a §H: the hover card's once-only allow
    await expect(entry.getByRole('img', { name: 'Needs approval' })).toHaveCount(0);
    await expect(entry, 'the project tree row survives attention retirement').toBeVisible();
    await turnEnded(page, id);

    await page.mouse.move(700, 400); // off the row: its hover card goes before the menu
    await expect(card).toHaveCount(0);
    await menu(page, id, 'Archive');
    await expect(await row(page, id)).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: /^Archive “/ }), 'its process waited between turns: nothing was asked').toHaveCount(0);
    expect(value(await invoke(page, 'session.list', { includeArchived: true })).sessions.find((r) => r.appId === id)).toMatchObject({ archived: true });
    // the process stopped: C3's table lists it exited, or no longer at all
    await expect.poll(async () => value(await invoke(page, 'engine.sessions', undefined)).find((s) => s.appSessionId === id)?.process ?? 'gone').toMatch(/^(exited|gone)$/);

    await showProjectList(page);
    await projectLine(projectRow(page, project.name)).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Archived sessions…' }).click();
    const archived = page.getByRole('dialog', { name: `Archived sessions · ${project.name}` });
    await archived.getByRole('button', { name: 'Unarchive' }).click();
    await expect(archived.getByText('No archived sessions.')).toBeVisible();
    await page.keyboard.press('Escape');
    await openProject(page, project.name);
    await expect(await row(page, id)).toBeVisible();
  });

  test('delete and rename on discovered sessions: rename sets the override, delete moves the transcript away and the row goes', async () => {
    const trustedRepo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const user = (sid: string, text: string) => ({ type: 'user', uuid: `u-${sid}`, parentUuid: null, cwd: trustedRepo.root, sessionId: sid, timestamp: '2026-09-29T10:00:00.000Z', message: { role: 'user', content: text } });
    const keep = '5e551011-0000-4000-8000-000000000001';
    const doomed = '5e551011-0000-4000-8000-000000000002';
    await store.addTranscript(trustedRepo.root, keep, [user(keep, 'rename me')]);
    const transcript = await store.addTranscript(trustedRepo.root, doomed, [user(doomed, 'delete me')]);
    await store.addSidecar(doomed, 'subagents/agent-a1.jsonl', '');
    const launched = await launchCase({ fixtures: [], trusted: [trustedRepo.root], store });
    current = { ...launched, repos: [trustedRepo] };
    const { page } = launched;
    const recordOf = async (sid: string) => {
      await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.some((r) => r.engineSessionId === sid), { timeout: 20_000 }).toBe(true);
      return value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sid)!;
    };

    const renamed = await recordOf(keep);
    await menu(page, renamed.appId, 'Rename…');
    const rename = page.getByRole('dialog', { name: 'Rename' });
    await rename.getByRole('textbox', { name: 'Title' }).fill('C10 override');
    await page.keyboard.press('Enter');
    await expect(rename).toHaveCount(0);
    await expect(await row(page, renamed.appId)).toHaveAttribute('aria-label', 'C10 override');
    expect(value(await invoke(page, 'session.get', { appSessionId: renamed.appId }))!.title).toEqual({ text: 'C10 override', source: 'user' });

    const gone = await recordOf(doomed);
    await menu(page, gone.appId, 'Delete conversation…');
    const sheet = page.getByRole('dialog', { name: /^Delete “/ });
    await expect(sheet.getByText(`Removes the transcript and its 1 subagent transcript from ${store.configHome} to the Trash`, { exact: false }), 'the store in use, the temp config home').toBeVisible();
    await page.keyboard.press('Enter'); // not yet: the acknowledgement is unchecked
    await expect(sheet).toBeVisible();
    await sheet.getByRole('checkbox', { name: 'Move the transcript to the Trash' }).check();
    await sheet.getByRole('button', { name: 'Delete' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(await row(page, gone.appId)).toHaveCount(0);
    expect(existsSync(transcript), 'moved out of the store').toBe(false);
    expect(readdirSync(launched.trash).sort(), 'the transcript and its sidecar arrived in the e2e Trash').toEqual([doomed, `${doomed}.jsonl`].sort());
    expect(readdirSync(join(launched.trash, doomed, 'subagents'))).toEqual(['agent-a1.jsonl']);
    expect(value(await invoke(page, 'session.get', { appSessionId: gone.appId }))).toBeNull();
  });

  // M5, acceptance items 12 and 13's renderer half, with no engine and no real job: a synthetic registry record under
  // the temp config home (C4's recipe: the pid of this test runner, its `procStart` as the engine renders it), and a
  // login shell that is not a shell. The PTY host runs `$SHELL -l`; the case's `$SHELL` records the directory it
  // started in and every line written to it, running none (a `read` loop at its own prompt, which C9's foreground read
  // calls idle): the attach command reaches `pty.spawn` and is never run (and the login-shell captures, which run
  // `$SHELL -ilc`, fail over to the app's own environment).
  test('foreign-live: a background job holds the session read-only, the fresh read answers held, Attach runs the pinned attach in the job’s directory in one tab, again at its prompt and after a reload; a terminal holder gets no Attach', async () => {
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const sid = '5e551011-0000-4000-8000-00000000000b';
    await store.addTranscript(repo.root, sid, [{ type: 'user', uuid: `u-${sid}`, parentUuid: null, cwd: repo.root, sessionId: sid, timestamp: '2026-09-29T10:00:00.000Z', message: { role: 'user', content: 'Wait; I will attach.' } }]);
    const jobDir = join(repo.root, 'job-cwd'); // a job may run somewhere other than the session's directory (a worktree)
    mkdirSync(jobDir);
    const shellDir = mkdtempSync(join(tmpdir(), 'maws-e2e-shell-'));
    const reached = join(shellDir, 'reached.txt');
    const shell = join(shellDir, 'login-shell');
    writeFileSync(shell, `#!/bin/sh\n[ "$1" = "-l" ] || exit 1\npwd -P > '${reached}'\nwhile IFS= read -r line; do printf '%s\\n' "$line" >> '${reached}'; done\n`);
    chmodSync(shell, 0o755);
    const launched = await launchCase({ fixtures: [], trusted: [repo.root], store, env: { SHELL: shell } });
    current = { ...launched, repos: [repo], dispose: async () => (await launched.maws.cleanup(), rmSync(shellDir, { recursive: true, force: true })) };
    const { page } = launched;
    await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.some((r) => r.engineSessionId === sid), { timeout: 20_000 }).toBe(true);
    const id = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sid)!.appId;

    const pid = process.pid;
    const procStart = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC' }, encoding: 'utf8' }).trim();
    await store.addRegistryRecord(pid, { pid, sessionId: sid, cwd: jobDir, kind: 'bg', jobId: 'e6dcd828', procStart, status: 'busy' });
    const job = { kind: 'background_job', pid, jobId: 'e6dcd828' };
    const pinned = value(await invoke(page, 'engine.binaryInfo', undefined)).path;
    const command = `'${pinned}' attach e6dcd828`;
    expect(value(await invoke(page, 'session.start', { appSessionId: id, message: null, options: {} })), 'the fresh read, whatever the sidebar shows yet').toEqual({ status: 'held', appSessionId: id, holder: job, attach: { jobId: 'e6dcd828', command } });
    await expect.poll(async () => value(await invoke(page, 'session.get', { appSessionId: id }))!.holder, { timeout: 2_000, message: 'foreign-live in the sidebar within two seconds' }).toEqual(job);

    await sidebarRow(page, { appSessionId: id }); // W11: its project expanded, so its row shows
    await (await row(page, id)).click();
    const notice = page.locator('[data-region="main"]').getByRole('note');
    // the word cut (C128): the line reads who holds the session and read-only; its pid waits on the line, its description
    const jobLine = notice.getByText('Live as background job · read-only', { exact: true });
    await expect(jobLine).toBeVisible();
    await expect(jobLine).toHaveAccessibleDescription(`pid ${pid}`);
    await notice.getByRole('button', { name: 'Attach in a terminal tab' }).click();
    const reachedShell = () => (existsSync(reached) ? readFileSync(reached, 'utf8') : '');
    await expect.poll(reachedShell, { timeout: 10_000 }).toBe(`${realpathSync(jobDir)}\n${command}\n`);
    const ptys = async () => value(await invoke(page, 'pty.list', undefined)).ptys.filter((p) => p.appSessionId === id && p.alive);
    const [pty] = await ptys();
    // the panel's list as C5 persists it (written a moment after the change)
    const panel = async () => value(await invoke(page, 'layout.get', { key: `panel.${await addressed(page, id)}` })).value as { tabs: { id: string; toolId: string }[]; activeTabId: string | null } | null;
    await expect.poll(panel, { message: 'one Terminal tab, selected, whose id is the pty’s label' }).toEqual({ tabs: [{ id: pty!.label, toolId: 'terminal', pinned: false }], activeTabId: pty!.label });
    // the shell is at its prompt (the attach was left): a second Attach runs it again in the same tab
    await notice.getByRole('button', { name: 'Attach in a terminal tab' }).click();
    await expect.poll(reachedShell, { timeout: 10_000 }).toBe(`${realpathSync(jobDir)}\n${command}\n${command}\n`);
    expect((await ptys()).map((p) => p.ptyId), 'no second pty').toEqual([pty!.ptyId]);
    // a reload keeps the tab and its shell (C9 re-adopts it under the tab id) and the layout remembers whose attach it is
    await expect.poll(async () => value(await invoke(page, 'layout.get', { key: 'sessions.attachTabs' })).value).toEqual({ version: 2, tabs: [{ tabId: pty!.label, appSessionId: await addressed(page, id), jobId: 'e6dcd828' }] });
    await page.reload();
    await notice.getByRole('button', { name: 'Attach in a terminal tab' }).click();
    await expect.poll(reachedShell, { timeout: 10_000 }).toBe(`${realpathSync(jobDir)}\n${command}\n${command}\n${command}\n`);
    expect((await ptys()).map((p) => p.ptyId), 'still the one pty after the reload').toEqual([pty!.ptyId]);
    await expect.poll(panel).toEqual({ tabs: [{ id: pty!.label, toolId: 'terminal', pinned: false }], activeTabId: pty!.label });

    // an interactive terminal holds it now: held with no attach, and no Attach anywhere
    await store.removeRegistryRecord(pid);
    await store.addRegistryRecord(pid, { pid, sessionId: sid, cwd: repo.root, kind: 'interactive', procStart, status: 'idle' });
    expect(value(await invoke(page, 'session.start', { appSessionId: id, message: null, options: {} }))).toEqual({ status: 'held', appSessionId: id, holder: { kind: 'terminal', pid }, attach: null });
    await expect(notice.getByText('Live in Terminal · read-only', { exact: true }), 'the word cut (C128): its pid its description').toHaveAccessibleDescription(`pid ${pid}`, { timeout: 5_000 });
    await expect(notice.getByRole('button', { name: 'Attach in a terminal tab' })).toHaveCount(0);
    await expect(notice.getByRole('button', { name: 'Fork a copy' })).toBeVisible();
    await store.removeRegistryRecord(pid);
    expect(launched.maws.consoleErrors()).toEqual([]);
  });

  // New chat (2026-10-01, the owner's request after Codex): the sidebar's New chat from the project list opens a tab with
  // no project; the composer's project row chooses one (or a new folder, or none) before the first send. The owner's
  // rulings of 2026-12-22: a chat in no project gets a folder of its own at Send, trusted without a question. Under
  // MAWS_E2E that folder is inside the scratch profile, never the home (chat-folders.ts' chatFoldersParent).
  test('Add project, then New chat from the project list: Send waits for a project; New project adds a folder; No project makes no folder before Send, and Send makes the chat a folder of its own and starts there with no trust card', async () => {
    test.setTimeout(120_000);
    const { page, maws, trustedRepos } = await begin({ fixtures: [AUTO_ROUTED], trusted: 2 });
    assertPickSeamBuilt(maws);
    const [first, second] = trustedRepos as [ScratchRepo, ScratchRepo];
    const pick = (dir: string) => maws.app.evaluate((_electron, dir) => void (process.env.MAWS_E2E_PICK_PATHS = dir), dir);
    const projects = async () => value(await invoke(page, 'session.projects.list', undefined)).projects;

    // Add project through main's pick seam: cancelled while no path is listed, then the listed directory
    const addDialog = page.getByRole('dialog', { name: 'Add project', exact: true });
    const addFolder = async () => {
      await page.getByRole('button', { name: 'Add project', exact: true }).first().click();
      await expect(addDialog).toBeVisible();
      await addDialog.getByRole('button', { name: 'Choose folder…', exact: true }).click();
      await expect(addDialog).toHaveCount(0);
    };
    await showProjectList(page); // the button is in the Projects view's heading
    await addFolder();
    await expect.poll(async () => (await projects()).length, { message: 'a cancelled pick adds nothing' }).toBe(0);
    await pick(first.root);
    await addFolder();
    await expect.poll(async () => (await projects()).map((p) => p.directory)).toEqual([first.root]);
    const alpha = (await projects())[0]!;
    await expect(projectRow(page, alpha.name)).toBeVisible();

    await showProjectList(page);
    await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'New chat', exact: true }).click();
    await expectDrawn(page.getByRole('heading', { name: 'New chat', exact: true }));
    const id = value(await invoke(page, 'session.intent.list', undefined)).intents.at(-1)!.appSessionId;
    const intent = async () => value(await invoke(page, 'session.intent.get', { appSessionId: id }));
    expect(await intent()).toMatchObject({ projectId: null, location: null });
    // W9 (H3): the new tab's composer has the keyboard, so typing needs no click (the button that opened it does not keep it)
    await expect(editor(page)).toBeFocused();
    const prompt = fixtureIdentity(AUTO_ROUTED).firstPrompt!.display;
    await page.keyboard.type(prompt);
    await expect(editor(page)).toHaveText(prompt);
    const control = page.locator('[data-region="main"] [data-submit-state]');
    await expect(control).toBeDisabled();
    await expect(control).toHaveAccessibleDescription('Choose a project first');

    // the chip's menu: a project chosen is the chat's folder, and Send is enabled
    const chatRow = page.locator('[data-region="main"] [data-project-row]');
    const menu = page.getByRole('dialog', { name: 'Choose a project' });
    await chatRow.getByRole('button', { name: 'Choose a project' }).click();
    await menu.getByRole('option', { name: alpha.name }).click();
    await expectNewChatInFront(page, alpha.name);
    expect(await intent()).toMatchObject({ projectId: alpha.id, location: { kind: 'directory', path: first.root } });
    await expect(control).toBeEnabled();

    // New project: the native folder dialog (main's e2e seam) and the folder becomes a project, chosen
    await pick(second.root);
    await chatRow.getByRole('button', { name: `Project ${alpha.name}` }).click();
    await menu.getByRole('option', { name: 'New project' }).click();
    const addedOf = async () => (await projects()).find((p) => p.directory === second.root);
    await expect.poll(async () => (await addedOf())?.directory).toBe(second.root);
    const added = (await addedOf())!;
    await expectNewChatInFront(page, added.name);
    expect(await intent()).toMatchObject({ projectId: added.id, location: { kind: 'directory', path: second.root } });

    // No project: the folder the chat gets at Send is awaited, not made
    await chatRow.getByRole('button', { name: `Project ${added.name}` }).click();
    await menu.getByRole('option', { name: 'No project', exact: true }).click();
    await expect(chatRow.getByRole('button', { name: 'Project No project' })).toBeVisible();
    expect((await intent())!.projectId).toBeNull();
    const parent = join(realpathSync(maws.userData), 'MAWS');
    expect(existsSync(parent), 'no folder before Send').toBe(false);

    await routeDirect(page, id);
    await collectTurns(page);
    await expect(control).toHaveText('Send');
    await control.click();
    await untilPhase(page, id, 'ready');
    const names = readdirSync(parent);
    expect(names).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}-[a-z2-7]{4}$/)]);
    const folder = join(parent, names[0]!);
    expect(spawnRow(maws, id).cwd).toBe(folder);
    expect(initializeRequest(maws, id).workspaceTrust).toEqual({ accepted: true, directory: folder });
    await expect(page.getByRole('group', { name: 'Trust this folder?' })).toHaveCount(0);
    expect(value(await invoke(page, 'session.get', { appSessionId: id }))).toMatchObject({ directory: folder, projectId: null });
    expect((await projects()).filter((p) => p.directory.startsWith(parent))).toEqual([]);
    await turnEnded(page, id);
    expect(maws.consoleErrors()).toEqual([]);
  });

  // U13a (O-01, A2 and A3), as session tabs (2026-12-22, Binding 2) has it: with three sessions open in one space, New chat
  // from each control shows exactly one chat, in a space of its own, in the project of the session in front, and the space
  // left keeps its three tabs with the same one in front. Each new chat is closed again (an empty chat closes without a
  // question, and its space goes) before the next control, so every press meets the same three tabs and no empty chat to
  // reuse. Then an empty chat is met by a second press, and one that holds a draft by a third.
  test('New chat from each control, with three sessions open, shows one chat in its own space and the three stay; an empty chat is reused, its slash palette moves nothing, and one that holds a draft is kept beside a new one', async () => {
    test.setTimeout(120_000);
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const seeded = [1, 2, 3].map((n) => ({ sid: `5e551011-0000-4000-8000-0000000000b${n}`, first: `open session ${n}` }));
    await seedSessions(store, repo, seeded);
    const launched = await launchCase({ fixtures: [], trusted: [repo.root], store });
    current = { ...launched, repos: [repo] };
    const { page, maws } = launched;
    const ids = await indexed(page, seeded.map((s) => s.sid));
    await (await sidebarRow(page, { appSessionId: ids[0]! })).click();
    for (const id of ids.slice(1)) await (await sidebarRow(page, { appSessionId: id })).click({ modifiers: ['Meta'] });
    const three = await Promise.all(ids.map(async (id) => `session:${await addressed(page, id)}`));
    await expect.poll(() => tabIdsOf(page), { message: 'three session tabs' }).toEqual(three);
    const project = value(await invoke(page, 'session.projects.list', undefined)).projects.find((p) => p.directory === repo.root)!;
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    const controls: [string, () => Promise<unknown>][] = [
      ['the sidebar’s New chat', () => page.locator('[data-region="sidebar"]').getByRole('button', { name: 'New chat', exact: true }).click()],
      ['the project row’s "+"', () => newChatIn(page, project.name)],
      ['File › New chat (⌘N)', () => appMenu(maws, 'session.new')],
      ['the palette', async () => {
        await appMenu(maws, 'palette.open');
        await expect(palette.getByRole('combobox')).toBeFocused();
        await page.keyboard.type('new chat');
        await palette.getByRole('group', { name: 'Actions' }).getByRole('option', { name: /^New chat/ }).first().click();
      }],
    ];
    for (const [control, press] of controls) {
      await mainTabById(page, three[1]!).click(); // the middle tab in front
      await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', three[1]!);
      await press();
      await expect.poll(async () => (await tabIdsOf(page)).length, { message: `${control}: its own space, the chat alone in it` }).toBe(1);
      const [added] = await tabIdsOf(page);
      expect(three, `${control}: a chat of its own`).not.toContain(added);
      await expect(activeMainTab(page), `${control}: the new chat in front`).toHaveAttribute('data-tab-id', added!);
      await expectNewChatInFront(page, project.name, { message: `${control}: in the project of the session in front` });
      await appMenu(maws, 'tab.close');
      await expect.poll(() => tabIdsOf(page), { message: `${control}: the empty chat closed again, the space shown before it back with its three` }).toEqual(three);
      await expect(activeMainTab(page), `${control}: the same tab in front`).toHaveAttribute('data-tab-id', three[1]!);
    }

    // an empty chat: New chat brings the same one to the front with the keyboard in its composer, and nothing is made
    const press = controls[0]![1];
    const intents = async () => value(await invoke(page, 'session.intent.list', undefined)).intents.map((i) => i.appSessionId);
    await press();
    await expectNewChatInFront(page, project.name);
    await expect(editor(page)).toBeFocused();
    const made = await intents();
    const first = made.at(-1)!;
    const firstTab = `session:${await addressed(page, first)}`;
    expect(await tabIdsOf(page)).toEqual([firstTab]);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(editor(page)).not.toBeFocused();
    await press();
    await expect(editor(page), 'the same chat takes the keyboard').toBeFocused();
    await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', firstTab);
    await page.keyboard.type('A prompt with several spaces');
    await expect(editor(page)).toHaveText('A prompt with several spaces');
    await expect.poll(async () => JSON.stringify(value(await invoke(page, 'session.intent.get', { appSessionId: first }))!.draft), { message: 'the draft is kept in its intent' }).toContain('A prompt with several spaces');
    expect(await tabIdsOf(page), 'one chat, and Space opened no tab').toEqual([firstTab]);
    expect((await intents()).filter((id) => !made.includes(id)), 'nothing was made').toEqual([]);

    // a draft keeps its chat: one more chat, in a space of its own, with the keyboard, and the first keeps its draft
    await press();
    await expect.poll(() => tabIdsOf(page), { message: 'another chat, alone in its space' }).not.toEqual([firstTab]);
    expect(await tabIdsOf(page)).toHaveLength(1);
    await expect(editor(page)).toBeFocused();
    await expect(editor(page)).toHaveText('');
    // E11 F2b (plan 2.1): an unstarted New chat's composer is centred in its pane, so the room above and below the caret
    // are alike and neither holds the palette's 384px; the old bottom-first palette hung past the window's foot and its
    // row reveal scrolled the whole window. Now it opens above, capped by the room there, and moves nothing
    // (support/palette-geometry.ts; shell.spec.ts runs the same over a started session's docked composer).
    await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 72, y: 48, width: 1200, height: 640 }));
    await expect.poll(() => page.evaluate(() => window.innerHeight), { message: 'the short window' }).toBeLessThanOrEqual(640);
    await slashPaletteMovesNothing(page, 'an unstarted New chat');
    await openProject(page, project.name);
    const kept = await row(page, first);
    await expect(kept, 'reached by its row, titled by its draft').toHaveAccessibleName('A prompt with several spaces, not sent yet');
    await kept.click();
    await expect.poll(() => tabIdsOf(page)).toEqual([firstTab]);
    await expect(editor(page), 'the first chat keeps its draft').toHaveText('A prompt with several spaces');
    expect(maws.consoleErrors()).toEqual([]);
  });

  // Files outside the session's folder (UX waves U6b-1 to U6b-4c and U6e; docs/doperpowers/plans/2026-11-14-ux-wave-U6e-
  // outside-file-editable.md, §G): on this Mac one opens beside the chat when the session's transcript links it (a text, a
  // PDF in its frame, an image by its chip, a `~/` link under the scratch home the launch gives main and the daemon), when a
  // Markdown file shown in MAWS links it, or when File › Open File… chooses it (main's e2e pick seam), is edited, and is
  // written only by Save; a path written in prose is neither read nor written. A relaunch brings the followed file's tab
  // and the chosen file's back, and each saves again (the link records and the grants are files of the profile). Which
  // forms admit a file is the files service's suite's. Every file is invented, in temporary folders.
  test("files outside the session's folder open beside the chat and are written only by Save: those the transcript links, one a shown Markdown file links and one Open File… chooses; a relaunch keeps the last two", async () => {
    test.setTimeout(240_000);
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'maws-outside-'))); // the viewer, the chooser and the records name the real path
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'maws-outside-home-'))); // the launch's HOME, which `~` expands to
    try {
      const file = (name: string) => join(outside, name);
      const atHome = join(home, 'notes', 'at-home.md');
      const texts = { 'notes.txt': 'Invented notes.', 'next.txt': 'Invented, linked from the guide.', 'todo.txt': 'Invented, chosen by the person.', 'unnamed.txt': 'Invented, never linked.' };
      for (const [name, text] of Object.entries(texts)) writeFileSync(file(name), text);
      writeFileSync(file('report.pdf'), minimalPdf());
      writeFileSync(file('shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')); // one pixel
      mkdirSync(dirname(atHome));
      writeFileSync(atHome, '# At home\n\nInvented notes under the scratch home.\n');
      const guidePath = join(repo.root, 'docs', 'guide.md');
      mkdirSync(dirname(guidePath));
      writeFileSync(guidePath, `# An invented guide\n\nSee [the next one](${file('next.txt')}).\n`);
      const S = '5e551011-0000-4000-8000-0000000000e6';
      const at = '2026-11-13T10:00:00.000Z';
      const line = { cwd: repo.root, sessionId: S, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300' };
      const reply =
        `Here are [the notes](${file('notes.txt')}) and [the report](${file('report.pdf')}). The shot: ![the shot](${file('shot.png')}).` +
        ` There is one [at home](~/notes/at-home.md), and [the guide](docs/guide.md). The other one is ${file('unnamed.txt')}.`;
      await store.addTranscript(repo.root, S, [
        { ...line, type: 'user', uuid: 'u-outside-1', parentUuid: null, message: { role: 'user', content: 'Where are the files from outside?' } },
        {
          ...line, type: 'assistant', uuid: 'a-outside-1', parentUuid: 'u-outside-1',
          message: { id: 'msg_outside0001', type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
        },
      ]);
      const first = await launchCase({ fixtures: [], trusted: [repo.root], store, env: { HOME: home } });
      current = { ...first, repos: [repo] };
      assertPickSeamBuilt(first.maws);
      const [s] = await indexed(first.page, [S]);
      const viewerOf = (page: Page, path: string) => sideColumn(page).locator(`[data-file-viewer][data-path="${path}"]`);
      // `add` typed at the end of the file shown at `path`, which reads `text`: nothing is written before Save (File › Save file)
      const editAndSave = async ({ maws, page }: Pick<Case, 'maws' | 'page'>, path: string, text: string, add: string) => {
        const viewer = viewerOf(page, path);
        const content = viewer.locator('.cm-content');
        await expect(content, `${path}, read`).toHaveText(text, { timeout: 20_000 });
        await expect(viewer).toHaveAttribute('data-editable', 'true');
        const before = readFileSync(path, 'utf8');
        await content.click();
        await page.keyboard.press('Meta+End');
        await page.keyboard.type(add);
        await expect(viewer).toHaveAttribute('data-dirty', 'true');
        expect(readFileSync(path, 'utf8'), 'nothing written before Save').toBe(before);
        await appMenu(maws, 'file.save');
        await expect.poll(() => readFileSync(path, 'utf8'), { timeout: 20_000, message: `File › Save file wrote ${path}` }).toBe(`${before}${add}`);
        await expect(viewer).toHaveAttribute('data-dirty', 'false');
      };

      await test.step('the transcript’s links: a text edited and saved, a PDF in its frame, an image, a file under ~', async () => {
        const { page } = first;
        await (await sidebarRow(page, { appSessionId: s! })).click();
        const main = page.locator('[data-region="main"]');
        const chip = (path: string) => main.locator(`[data-chip="path"][data-path="${path}"]`);
        await expect(chip(file('notes.txt'))).toBeVisible({ timeout: 20_000 });
        await expect(chip(file('unnamed.txt')), 'a path in prose is no chip').toHaveCount(0);
        const strip = await tabIdsOf(page);
        await chip(file('notes.txt')).click();
        await editAndSave(first, file('notes.txt'), texts['notes.txt'], ' Edited in MAWS.');
        await chip(file('report.pdf')).click();
        await expect(viewerOf(page, file('report.pdf')), 'the linked PDF, in its frame').toHaveAttribute('data-frame', 'pdf', { timeout: 20_000 });
        await main.locator(`button[data-chip="image"][data-path="${file('shot.png')}"]`).click();
        await expect(viewerOf(page, file('shot.png'))).toHaveAttribute('data-kind', 'image', { timeout: 20_000 });
        await chip('~/notes/at-home.md').click();
        await expect(viewerOf(page, atHome), 'the file a ~ link names, under the launch’s home').toHaveAttribute('data-kind', 'markdown', { timeout: 20_000 });
        expect(await tabIdsOf(page), 'every one beside the chat: the main strip as it was').toEqual(strip);
      });

      await test.step('a path written only in prose is refused to a read and to a save', async () => {
        const refusal = { ok: false, error: { code: 'internal', message: "path outside the session's directories" } };
        const path = file('unnamed.txt');
        expect(await invoke(first.page, 'files.read', { appSessionId: s! as never, path, named: true })).toMatchObject(refusal);
        const expectedHash = createHash('sha256').update(readFileSync(path)).digest('hex');
        expect(await invoke(first.page, 'files.writeOutside', { appSessionId: s! as never, path, real: path, content: 'overwritten', expectedHash })).toMatchObject(refusal);
        expect(readFileSync(path, 'utf8')).toBe(texts['unnamed.txt']);
      });

      await test.step('a link of a shown Markdown file is followed', async () => {
        const { page } = first;
        await page.locator('[data-region="main"] [data-chip="path"][data-path="docs/guide.md"]').click();
        const link = viewerOf(page, guidePath).locator(`[data-markdown-view] [data-chip="path"][data-path="${file('next.txt')}"]`);
        await expect(link, 'the guide of the working folder drawn as Markdown').toBeVisible({ timeout: 20_000 });
        await link.click();
        await editAndSave(first, file('next.txt'), texts['next.txt'], ' Edited through the guide.');
      });

      await test.step('File › Open File… opens the chosen file', async () => {
        const { page, maws } = first;
        await (await sidebarRow(page, { appSessionId: s! })).click();
        await expect.poll(() => menuEnabled(maws, 'file.open'), { message: 'the session’s chat in front' }).toBe(true);
        await maws.app.evaluate((_electron, path) => void (process.env.MAWS_E2E_PICK_PATHS = path), file('todo.txt'));
        await appMenu(maws, 'file.open');
        await editAndSave(first, file('todo.txt'), texts['todo.txt'], ' Edited once chosen.');
      });
      expect(first.maws.consoleErrors()).toEqual([]);
      await first.maws.app.close();

      const again = await launchCase({ fixtures: [], trusted: [repo.root], store, userData: first.maws.userData, env: { HOME: home } });
      current = { ...again, repos: [repo], dispose: async () => (await again.maws.cleanup(), await first.maws.cleanup()) };
      await test.step('after a relaunch both tabs are back, read the saved text and save again', async () => {
        const { page } = again;
        await (await sidebarRow(page, { appSessionId: s! })).click();
        for (const [name, was] of [['next.txt', ' Edited through the guide.'], ['todo.txt', ' Edited once chosen.']] as const) {
          await sideTab(sideColumn(page), name).click({ timeout: 20_000 });
          await editAndSave(again, file(name), `${texts[name]}${was}`, ' Kept across a relaunch.');
        }
      });
      expect(again.maws.consoleErrors()).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  });

  // UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, §G; acceptance L12, R3): a session on this
  // Mac whose transcript links a page on this Mac's loopback, which the scene serves itself (e2e/support/browser-server.ts,
  // on 127.0.0.1). The Browser e2e harness registers its own openExternal, so the scene runs in the app. A click on
  // `http://localhost:<port>/…` opens a Browser tab at that address beside the chat and writes no `openExternal` line to
  // main's open seam (MAWS_E2E_OPEN_LOG), and the page loads from the scene's server; ⌘-click on a loopback address not
  // yet open writes the line and opens no tab; `app.localhost` opens and loads as `localhost` does; a link off this Mac
  // writes the line and opens no tab. Waits on the session's tabs as main lists them for it, the server's requests and
  // the seam's lines. The last plain click is the barrier for the absences before it: the window's commands reach main
  // in order, so once its tab is listed, a tab the ⌘-click or the outside link had opened would be listed too.
  const loopbackLaunch = async (opts: { sid: string; reply: string }) => {
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const at = '2026-11-18T10:00:00.000Z';
    const row = { cwd: repo.root, sessionId: opts.sid, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300' };
    await store.addTranscript(repo.root, opts.sid, [
      { ...row, type: 'user', uuid: 'u-u6b4b-1', parentUuid: null, message: { role: 'user', content: 'Where does the app run?' } },
      {
        ...row, type: 'assistant', uuid: 'a-u6b4b-1', parentUuid: 'u-u6b4b-1',
        message: { id: 'msg_u6b4b001', type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text: opts.reply }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
      },
    ]);
    const openLog = join(store.configHome, 'open.log');
    const launched = await launchCase({ fixtures: [], trusted: [repo.root], store, env: { MAWS_E2E_OPEN_LOG: openLog } });
    current = { ...launched, repos: [repo] };
    const { page } = launched;
    const [id] = await indexed(page, [opts.sid]);
    await (await sidebarRow(page, { appSessionId: id! })).click();
    // main's open seam: one line per URL main would hand the system browser
    const handedOut = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal ')) : []);
    // the session's own tabs, as main lists them for it (fix wave 1: scoped to the session)
    const sessionTabs = async () => value(await invoke(page, 'browser.tabs.list', { appSessionId: id! as never })).tabs.map((tab) => tab.url);
    const tabsAt = async (url: string) => (await sessionTabs()).filter((at) => at === url);
    return { page, handedOut, tabsAt, sessionTabs };
  };

  test('a loopback link of a session on this Mac opens in its in-app browser beside the chat; ⌘-click opens it in the system browser', async () => {
    const server = await startBrowserServer();
    try {
      const port = new URL(server.origin).port;
      const APP = `http://localhost:${port}/marker.html`;
      const STATUS = `http://localhost:${port}/c.html`; // ⌘-clicked only, never open in the app
      const ADMIN = `http://app.localhost:${port}/b.html`;
      const DOCS = 'https://example.test/docs';
      const { page, handedOut, tabsAt, sessionTabs } = await loopbackLaunch({
        sid: '5e551011-0000-4000-8000-0000000000f1',
        reply: `It runs at [the app](${APP}), with [the status](${STATUS}) and [the admin](${ADMIN}); [the docs](${DOCS}) are elsewhere.`,
      });
      const main = page.locator('[data-region="main"]');
      const link = (name: string) => main.getByRole('link', { name, exact: true });
      await expect(link('the app')).toBeVisible({ timeout: 20_000 });

      // a click: a tab of the session's browser at the address, beside the chat, whose page loads from the scene's server;
      // nothing handed to the system browser
      await link('the app').click();
      await expect.poll(async () => (await tabsAt(APP)).length, { timeout: 20_000, message: 'a Browser tab at the link’s address' }).toBe(1);
      await expect(sideColumn(page).locator('[data-surface="browser"]'), 'the Browser surface beside the chat').toBeVisible({ timeout: 20_000 });
      await expect.poll(() => server.hits('/marker.html'), { timeout: 20_000, message: 'the page loaded in the tab' }).toBeGreaterThan(0);
      expect(handedOut(), 'nothing reached the system browser').toEqual([]);
      const before = await sessionTabs();

      // ⌘-click on a loopback address not open: the system browser; then a link off this Mac: the system browser too
      await link('the status').click({ modifiers: ['Meta'] });
      await expect.poll(handedOut, { timeout: 20_000, message: '⌘-click hands the link to the system browser' }).toEqual([`openExternal ${STATUS}`]);
      await link('the docs').click();
      await expect.poll(handedOut, { timeout: 20_000, message: 'a link off this Mac reaches the system browser' }).toEqual([`openExternal ${STATUS}`, `openExternal ${DOCS}`]);

      // `app.localhost` is this Mac's loopback too: its tab, its page loaded; and the session's tabs are what they were
      // and that one, so neither the ⌘-click nor the outside link opened a tab
      await link('the admin').click();
      await expect.poll(async () => (await tabsAt(ADMIN)).length, { timeout: 20_000, message: 'a Browser tab at app.localhost' }).toBe(1);
      await expect.poll(() => server.hits('/b.html'), { timeout: 20_000, message: 'its page loaded' }).toBeGreaterThan(0);
      expect((await sessionTabs()).sort(), 'the session’s tabs: those before, and app.localhost’s').toEqual([...before, ADMIN].sort());
      expect(server.hits('/c.html'), 'the ⌘-clicked page was never asked for here').toBe(0);
      expect(handedOut(), 'and nothing more handed out').toEqual([`openExternal ${STATUS}`, `openExternal ${DOCS}`]);
    } finally {
      await server.close();
    }
  });
});
