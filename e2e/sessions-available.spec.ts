// P2-A's end-to-end group (the execution document §6.2 M3 and §6.3; acceptance 1, 4, 5 and 7 as the replay can show
// them): sessions discovered from a scratch config home (`CLAUDE_CONFIG_DIR`, transcripts the engine would have left),
// against the built product with C3's replay transport (`MAWS_ENGINE_REPLAY=1`) and C10's replay seam
// (`MAWS_E2E_REPLAY_FIXTURES`: each launch takes the next journal and pins its id), the journals built by
// `support/side-replay.ts` behind C3's handshake prelude under the discovered session's own id, so an acquisition's
// resume replays the conversation it continues. The replay plays `system/init` only with a recorded turn and answers
// the host's own context sample at ready empty, so observed facts appear after a turn (§11). Opening a session starts
// nothing; Load now and Send are the gestures that do. No engine runs; the owner's `~/.claude` is never read or written.
// Run by `pnpm e2e:available`.
import { addressed } from './support/address';
import { mainTabById, openSurface, surface } from './support/shell';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { ScratchRepo } from '../test/support/scratch-repo';
import { StoreFixture } from '../test/support/store-fixture';
import { launchMaws, type MawsLaunch } from './support/launch';
import { unfoldInfoGroup } from './support/session-info';
import { seedTranscript, SideJournal, transcript } from './support/side-replay';
import { sidebarRow } from './support/sidebar';
import { NATIVE_TO_HUMAN_ENV } from '../src/shared/owner/contract'; // P4-R7z
import { FOLD_SUMMARIES_ENV, FOLD_SUMMARIES_OFF } from '../src/shared/owner/folds'; // UX wave U2b
import { FULL_MAWS_TOOL_SET } from '../src/shared/maws/tool-set'; // board ticket 421

const SKILLS_SESSION = 'a2a20000-0000-4000-8000-00000000000a';
const SEND_SESSION = 'a2a20000-0000-4000-8000-00000000000b';
const SKILL = { name: 'e8-probe:e8-hello', display_name: 'e8-probe:e8-hello', description: 'Says hello from the E8 probe plugin.', source: 'plugin', tokens: 14, state: 'on', locked_by: 'plugin', advertised: true, handles: { aliases: ['e8-hello'] } }; // pass3/e8-plugins-reload seq 37
const REPLY = 'OK';

function invoke<N extends CommandName>(page: Page, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  return page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name as string, input as unknown] as const) as Promise<CommandResult<N>>;
}
function value<N extends CommandName>(result: CommandResult<N>) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

type JournalRow = { direction: string; frame: Record<string, unknown> & { type?: string; event?: string; args?: string[] } };
const journalDir = (maws: MawsLaunch, id: string) => join(maws.userData, 'engine-host', 'journal', id);
function journal(maws: MawsLaunch, id: string): JournalRow[] {
  const dir = journalDir(maws, id);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.jsonl')) // P5 O16: a hosted launch's host map (`<launchId>.hseq`) sits beside its journal
    .sort()
    .flatMap((file) => readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as JournalRow));
}
const spawns = (maws: MawsLaunch, id: string) => journal(maws, id).filter((r) => r.direction === 'meta' && r.frame.event === 'spawn');
const writtenUsers = (maws: MawsLaunch, id: string) => journal(maws, id).filter((r) => r.direction === 'out' && r.frame.type === 'user');

let cleanups: (() => Promise<void> | void)[] = [];
test.afterEach(async () => {
  const pending = cleanups.reverse();
  cleanups = [];
  for (const cleanup of pending) await cleanup();
});

// A scratch repository holding one discovered session (a transcript the engine left), a config home trusting it, the
// session's replay journal, and the product launched over them with the route direct.
async function launchWith(sessionId: string, build: (journal: SideJournal) => void, rowMs = '60'): Promise<{ maws: MawsLaunch; page: Page; appId: string }> {
  const repo = await ScratchRepo.create({ sentinels: false });
  const store = await StoreFixture.create();
  const journals = realpathSync(mkdtempSync(join(tmpdir(), 'maws-p2a-journals-')));
  cleanups.push(() => rmSync(journals, { recursive: true, force: true }), () => store.dispose(), () => repo.dispose());
  writeFileSync(join(store.configHome, '.claude.json'), `${JSON.stringify({ projects: { [repo.root]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
  writeFileSync(join(store.configHome, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
  const t = transcript({ sessionId, cwd: repo.root, start: Date.UTC(2026, 9, 8, 9, 0, 0) });
  t.user('a2a2d000-0000-4000-8000-000000000001', 'An earlier prompt in a terminal');
  t.text('a2a2d000-0000-4000-8000-000000000002', 'An earlier answer.');
  t.turnEnd('a2a2d000-0000-4000-8000-000000000003');
  seedTranscript(store.configHome, repo.root, sessionId, t.records);
  const replay = new SideJournal(sessionId, repo.root);
  build(replay);
  const fixture = replay.write(journals, `p2a-${sessionId}`);
  // the launch gate probes a version even for a replay: no installed binary is needed
  const gate = join(store.configHome, 'version-only-engine');
  writeFileSync(gate, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.283 (Claude Code)"; exit 0; fi\nexit 99\n');
  chmodSync(gate, 0o755);
  // the replay paced (each of the engine's rows `rowMs` late), so a start's wait is on screen long enough to read
  const maws = await launchMaws({ env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, MAWS_E2E_REPLAY_ROW_MS: rowMs, MAWS_E2E_ENGINE_BIN: gate, CLAUDE_CONFIG_DIR: store.configHome } });
  cleanups.push(() => maws.cleanup());
  const page = maws.page;
  await expect(page.locator('[data-region="main"]')).toBeVisible();
  value(await invoke(page, 'settings.set', { gateway: { defaultRoute: 'direct' } }));
  await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.some((r) => r.engineSessionId === sessionId), { timeout: 20_000 }).toBe(true);
  const appId = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sessionId)!.appId;
  return { maws, page, appId };
}

const mainRegion = (page: Page) => page.locator('[data-region="main"]');
async function open(page: Page, appId: string): Promise<void> {
  await (await sidebarRow(page, { appSessionId: appId })).click();
  await page.mouse.move(700, 450); // off the sidebar: its hover card would cover what follows
  await expect(mainTabById(page, `session:${await addressed(page, appId)}`)).toHaveAttribute('aria-selected', 'true');
}
async function sessionInfo(page: Page) {
  await openSurface(page, 'Session info');
  return surface(page, 'session-info').locator('[data-session-info]');
}
const valueOf = (info: Awaited<ReturnType<typeof sessionInfo>>, label: string) => info.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');

test.describe('sessions available on demand (P2-A)', () => {
  // The word cut (P523): the start's wait is a quiet spinner, drawn only once it has lasted half a second. At the replay's
  // usual pace (60 ms a row) a start may end inside that half second, so the case reads the skills alone; at 700 ms a row
  // the engine's first answer alone is later than the spinner's quiet, so the case requires the spinner.
  for (const { pace, slow } of [{ pace: '60', slow: false }, { pace: '700', slow: true }]) test(`opening a discovered session starts nothing; /skills offers Load now, which ${slow ? 'shows the start’s quiet spinner' : 'starts it'} and then shows the skills (rows ${pace} ms apart)`, async () => {
    test.setTimeout(120_000);
    const { maws, page, appId } = await launchWith(SKILLS_SESSION, (journal) => journal.read({ subtype: 'get_skills_dialog' }, { skills: [SKILL] }), pace);
    await open(page, appId);
    const info = await sessionInfo(page);
    // the model is its transcript's, with when it was written; one line names what the transcript does not tell
    await unfoldInfoGroup(info, 'Model');
    await expect(valueOf(info, 'Main').locator('[tabindex="0"]')).toHaveAccessibleDescription(/ · Last observed /);
    const unknown = info.locator('[data-info-unknown="neverRun"]');
    await expect(unknown).toContainText('effort');
    await expect(unknown).not.toContainText('model');
    await expect(info.getByRole('button', { name: 'Start the session to refresh this' })).toBeVisible();
    expect(existsSync(journalDir(maws, appId)), 'nothing launched on open').toBe(false);

    const composer = mainRegion(page).getByRole('textbox', { name: 'Message' });
    await composer.click();
    await page.keyboard.type('/skills');
    await page.keyboard.press('Enter');
    const frame = page.locator('[data-widget="skills"]');
    // the word cut (P519): a dormant dialog with no earlier answer draws Load now alone, with no "Not read yet."
    await expect(frame.locator('[data-dormant-gesture] button')).toHaveText('Start the session to read this');
    expect(existsSync(journalDir(maws, appId)), 'nothing launched on opening the widget').toBe(false);
    const gesture = frame.locator('[data-dormant-gesture]');
    const lineHeight = () => gesture.evaluate((line) => line.getBoundingClientRect().height);
    const atRest = await lineHeight();
    await frame.getByRole('button', { name: 'Start the session to read this' }).click();
    // P523: the start's wait is the quiet spinner in Load now's place, never words
    const row = frame.locator('[data-skill-row="e8-probe:e8-hello"]'); // P2-B's skills library row
    await expect(frame.getByRole('button', { name: 'Start the session to read this' })).toHaveCount(0);
    if (slow) {
      await expect(frame.getByRole('progressbar', { name: 'Starting…' })).toBeVisible();
      // the M4 picture review: the wait keeps the line's height, so nothing below it moves while the start runs
      expect(await lineHeight(), 'the line while the start runs').toBe(atRest);
    }
    await expect(frame.getByText('Starting…')).toHaveCount(0);
    await expect(row).toBeVisible({ timeout: 20_000 });
    expect(spawns(maws, appId), 'one launch').toHaveLength(1);
    expect(spawns(maws, appId)[0]!.frame.args).toEqual(expect.arrayContaining(['--resume', SKILLS_SESSION]));
    expect(writtenUsers(maws, appId), 'no prompt sent to populate the widget').toEqual([]);
    expect(maws.consoleErrors()).toEqual([]);
  });

  test('Send on a discovered session starts it and continues the conversation; once stopped, the facts read Last observed, and a reload keeps them', async () => {
    test.setTimeout(120_000);
    const { maws, page, appId } = await launchWith(SEND_SESSION, (journal) => journal.turn(REPLY));
    await open(page, appId);
    const control = mainRegion(page).locator('[data-submit-state]');
    const composer = mainRegion(page).getByRole('textbox', { name: 'Message' });
    await composer.click();
    await page.keyboard.type('Reply with OK');
    await expect(control).toHaveText('Send');
    await expect(control).toHaveAttribute('aria-description', 'Starts this session');
    expect(existsSync(journalDir(maws, appId)), 'nothing launched on open').toBe(false);
    value(await invoke(page, 'settings.set', { engine: { mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }] } })); // P4-R8
    value(await invoke(page, 'settings.set', { engine: { launchProfile: { plugins: { off: ['ptc@ptc-tool'] }, hooks: 'none' } } })); // P4-A2
    // UX wave U2b (the execution document, §M, "The switch"): new fold summaries off, the machine's switch in the index's
    // own facts, before the launch is decided; a launch decided while it is off carries the value, whatever the lane
    value(await invoke(page, 'mods.setFoldSummaries', { on: false }));
    expect(value(await invoke(page, 'mods.list', {}))[0]!.summaries, 'the switch kept off').toBe(false);
    await control.click();
    await expect(control).toHaveText('Starting…');
    await expect(mainRegion(page).getByText(REPLY, { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(composer).toHaveText('');
    expect(spawns(maws, appId)).toHaveLength(1);
    expect(spawns(maws, appId)[0]!.frame.args, 'the same conversation').toEqual(expect.arrayContaining(['--resume', SEND_SESSION]));
    const resumed = spawns(maws, appId)[0]!.frame.args!;
    expect(JSON.parse(resumed[resumed.indexOf('--mcp-config') + 1]!), "the resume carries the app's MCP servers (P4-R8)").toEqual({ mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } } });
    // P4-A2: the launch profile set in Settings reaches the resume as flag-level keys, `user` kept among the sources, and
    // (settings version 19) no output style, so the user's own applies. P4-R7z: hooks `none` keeps the to-human plugin's
    // hooks from loading, so its tool is not registered and the lane is off: no advertisement and nothing appended
    const flags = JSON.parse(resumed[resumed.indexOf('--settings') + 1]!) as Record<string, unknown>;
    expect(flags, 'the launch profile (P4-A2)').toMatchObject({ enabledPlugins: { 'ptc@ptc-tool': false }, disableAllHooks: true });
    expect(flags).not.toHaveProperty('outputStyle');
    expect(flags).not.toHaveProperty('hooks');
    expect(resumed[resumed.indexOf('--setting-sources') + 1]).toBe('user,project,local');
    expect(resumed, 'nothing appended with every hook off').not.toContain('--append-system-prompt');
    expect((flags.env as Record<string, unknown> | undefined)?.[NATIVE_TO_HUMAN_ENV] ?? null).toBeNull();
    // UX wave U2b: the summaries' value beside where the advertisement would stand, with the lane off as here
    expect((flags.env as Record<string, unknown> | undefined)?.[FOLD_SUMMARIES_ENV], 'the launch made with the summaries’ switch off').toBe(FOLD_SUMMARIES_OFF);
    expect(writtenUsers(maws, appId).map((r) => (r.frame as { message?: { content?: unknown } }).message?.content), 'sent once').toEqual(['Reply with OK']);
    // board ticket 421 (A3): a discovered session holds no set of MAWS's tools, so it resumes at the full set, its line
    // unchanged: MAWS's ask allowed and the native one withdrawn. The question sheet's C7 (src/services/sessions/
    // served-set.ts): this one's transcript was begun by MAWS's own engine, so it keeps the question tool it had
    expect(resumed.flatMap((arg, k) => (arg === '--disallowedTools' ? [resumed[k + 1]] : [])), 'the full set’s line').toEqual(['AskUserQuestion']);
    expect(resumed.flatMap((arg, k) => (arg === '--allowedTools' ? [resumed[k + 1]] : []))).toEqual(['mcp__maws__ask']);
    expect(spawns(maws, appId)[0]!.frame.mawsTools, 'the spawn row records the full set').toEqual(FULL_MAWS_TOOL_SET);
    expect(value(await invoke(page, 'session.get', { appSessionId: appId as never })), 'the record holds none').not.toHaveProperty('mawsTools');

    // stopped: what the engine reported is kept, labelled with when
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: appId as never })).turn, { timeout: 10_000 }).toBeNull();
    value(await invoke(page, 'session.stop', { appSessionId: appId as never, reason: 'stop' }));
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: appId as never })).process, { timeout: 15_000 }).toBe('exited');
    let info = await sessionInfo(page);
    await unfoldInfoGroup(info, 'Model'); // the word cut: only Permissions and Usage start open
    // the word cut (T253): when it was reported is the value's tooltip and description, on a value the keyboard reaches
    await expect(valueOf(info, 'Main').locator('[tabindex="0"]')).toHaveAccessibleDescription(/^claude-sonnet-5\[1m\] · Last observed /);
    await page.reload();
    await expect(mainRegion(page)).toBeVisible();
    await open(page, appId);
    info = await sessionInfo(page);
    await unfoldInfoGroup(info, 'Model'); // the word cut: only Permissions and Usage start open
    await expect(valueOf(info, 'Main').locator('[tabindex="0"]')).toHaveAccessibleDescription(/^claude-sonnet-5\[1m\] · Last observed /);
    expect(spawns(maws, appId), 'the reload started nothing').toHaveLength(1);
  });
});
