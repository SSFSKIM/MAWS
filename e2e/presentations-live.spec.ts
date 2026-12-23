// P3-C's live run (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md, M10, Acceptance 2; the P3 composite's §2
// item 5, the agent's half, read at property level per its Decision Log 53 (1)). Its cap and scratch layout are P3-L's
// and P3-D's live runs' (e2e/library-live.spec.ts, e2e/design-systems-live.spec.ts): the product app (a plain build, as
// MAWS ships it) with the installed Claude Code (unmodified, D-1) under a scratch CLAUDE_CONFIG_DIR under /tmp
// (`settings.json` `{}`, a `.claude.json` trusting the scratch project), through ClaudeUsage's relay (GET /api/hello, one
// retry two minutes later, else the run is `blocked: relay`), on Haiku in default permission mode with the session's
// `--max-budget-usd`, every permission allowed for the session through the request card at the transcript’s end (UX wave U1b). The
// window is never shown (`launchMaws`'s quiet window).
// One session, one prompt through the real composer: the agent builds a deck of five slides from a brief in one
// `artifact_create` from files (deck.json and one file per slide), each slide's heading an element `title` in Georgia, then
// reads it once; the deck opens in the editor with every slide drawn. It proves that the type's guide and format reference
// still lead a model to a deck MAWS accepts. A stale publish refused and a merge over the owner's edits are
// src/artifacts/slides/publish.test.ts's; a publish into a deck from the live engine is
// e2e/presentations-provisional-live.spec.ts's; the PPTX is src/artifacts/slides/export/pptx.test.ts's.
// The owner's ~/.claude.json is only read, for the A-15 delta before the launch and after the app closed. The run's lines
// go to stdout and to `live-run.txt` under the scratch root, which is kept for inspection (journals included).
// It spends money, within MAWS_LIVE_MAX_USD (US$0.75 when unset, at most US$1), the session's `--max-budget-usd`; run on
// purpose only (the script builds, the flag runs):
//   MAWS_LIVE=1 pnpm e2e:presentations-live
// (`pnpm e2e:presentations-live` alone builds and reports the case skipped.)
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import type { ArtifactCreateResult } from '@shared/maws/tools';
import { launchDefaults } from '../src/shared/composer/launch-defaults';
import { RELAY_URL } from '../src/engine-host/launch';
import { assertConfigHomeSafe } from '../test/live/support/live';
import { guardToolTime } from '../test/live/support/tool-time'; // P4-A2 (X34)
import { ownerPlugins } from '../test/support/claude-env';
import { isolatedGitEnv } from '../test/support/git-env';
import { compareA15 } from '../test/support/owner-file';
import { relaySkipReason } from '../test/support/relay-health';
import { addressed } from './support/address';
import { journal } from './support/c7-live';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { liveMaxUsd } from './support/live-budget';
import { endLiveRun, liveSpend } from './support/live-lifecycle';
import { eventsOf, mcpCalls, mcpResultOf, ofKind, recordEvents, resultText, seedTranscripts, type McpResult } from './support/maws-tools';
import { a15Line, a15Reading, chargeOf, initPluginsOf, installedEngine } from './support/p1-live';
import { sidebarRow } from './support/sidebar';
import { allowForTheSession } from './support/request-keys';

test.skip(process.env.MAWS_LIVE !== '1', 'the P3-C live run runs only under MAWS_LIVE=1');
test.describe.configure({ timeout: 1_800_000 });

const CAP_USD = liveMaxUsd() ?? 0.75;
const TURN_MS = 600_000;
const TITLE = 'Harbor Tutoring — Fall term';
const FIRST_FONT = 'Georgia, serif';

const PROMPT =
  `Build a slide deck from this brief as a MAWS presentation artifact. The brief: "${TITLE}", a five-slide talk to parents of high-school students in Portland, Maine: ` +
  '(1) a cover with the title and the subtitle "After-school tutoring, September to December"; (2) the courses: algebra, chemistry and essay writing; ' +
  '(3) the weekly schedule: Monday to Thursday, 3:30 to 6 pm; (4) how to sign up: the form on the website, by September 1; (5) contact: hello@harbortutoring.example or the front desk.\n' +
  'Do every step yourself, one after another, never through an agent:\n' +
  '1. Call mcp__maws__artifact_describe_type with kind "presentation" and read its guide and format reference.\n' +
  `2. Make ONE mcp__maws__artifact_create call with kind "presentation", title "${TITLE}" and files: "project/deck.json" plus one "project/slides/<id>.html" per slide, five slides with ids cover, courses, schedule, signup and contact, in that order. ` +
  `On every slide the heading is an h1 or h2 with id "title" whose style includes font-family: ${FIRST_FONT} (write that value literally, not as a var()). Give every other element an id too. No pictures.\n` +
  '3. If the create answers held slides or warnings, fix them with mcp__maws__artifact_publish.\n' +
  '4. Call mcp__maws__artifact_read on the presentation once, last.\n' +
  'Then reply with exactly one word: READY.';

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

interface SlideIR {
  id: string;
  style: Record<string, string>;
  children: ElementIR[];
}
interface ElementIR {
  id: string;
  style: Record<string, string>;
  children: ElementIR[];
}
interface DeckSeam {
  __maws_presentations: {
    slide(artifactId: string, slideId: string): Promise<SlideIR>;
    order(artifactId: string): Promise<string[]>;
  };
}
const deck = <K extends keyof DeckSeam['__maws_presentations']>(page: Page, name: K, ...args: Parameters<DeckSeam['__maws_presentations'][K]>) =>
  page.evaluate(([n, a]) => ((window as unknown as DeckSeam).__maws_presentations[n as K] as (...x: unknown[]) => unknown)(...(a as unknown[])), [name, args] as const) as ReturnType<DeckSeam['__maws_presentations'][K]>;
const find = (children: ElementIR[], id: string): ElementIR | undefined => {
  for (const c of children) {
    if (c.id === id) return c;
    const inner = find(c.children, id);
    if (inner) return inner;
  }
  return undefined;
};
/** A font stack compared by meaning: quotes, case and spaces after commas aside. */
const family = (value: string | undefined) => (value ?? '').replace(/["']/g, '').replace(/\s*,\s*/g, ',').trim().toLowerCase();

test('the agent builds a deck from a brief in one create from files, reads it, and it opens in the editor with every slide drawn', async () => {
  const root = realpathSync(mkdtempSync('/tmp/maws-p3c-live-'));
  const config = join(root, 'claude-config');
  const repo = join(root, 'repo');
  const userData = join(root, 'user-data');
  for (const dir of [config, repo, userData]) mkdirSync(dir, { recursive: true });
  const logFile = join(root, 'live-run.txt');
  const note = (line: string) => {
    appendFileSync(logFile, `${line}\n`);
    console.log(line);
  };

  let relay = relaySkipReason(RELAY_URL);
  if (relay !== null) {
    note(`relay not ready (${relay}); waiting two minutes and retrying once`);
    await new Promise((resolve) => setTimeout(resolve, 120_000));
    relay = relaySkipReason(RELAY_URL);
  }
  if (relay !== null) {
    note(`blocked: relay (${relay}) at ${new Date().toISOString()}`);
    test.skip(true, `blocked: relay: ${relay}`);
  }
  let engine: { bin: string; version: string };
  try {
    engine = installedEngine();
    if (!/^\d+\.\d+\.\d+$/.test(engine.version)) throw new Error(`no version from ${engine.bin} --version`);
  } catch (error) {
    note(`blocked: engine (${String(error)})`);
    test.skip(true, `blocked: engine: ${String(error)}`);
    return;
  }

  writeFileSync(join(config, 'settings.json'), '{}\n');
  writeFileSync(join(config, '.claude.json'), `${JSON.stringify({ hasCompletedOnboarding: true, theme: 'light', projects: { [repo]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }, null, 2)}\n`);
  assertConfigHomeSafe({ configHome: config, controls: [] });
  writeFileSync(join(repo, 'README.md'), '# Harbor Tutoring\n\nAn after-school tutoring centre for high-school students in Portland, Maine.\n');
  const git = (...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'user.name=P3-C', '-c', 'user.email=p3c@localhost', '-c', 'commit.gpgsign=false', ...args], { env: isolatedGitEnv(), cwd: repo, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'seed');
  const [engineId] = seedTranscripts(config, repo, ['P3-C live: a deck from a brief']);

  const a15First = a15Reading();
  const ours = [root];
  note(`==== P3-C live run (M10, Acceptance 2), ${new Date().toISOString()}`);
  note(`engine: ${engine.bin.replace(homedir(), '~')} (${engine.version}), unmodified, through ClaudeUsage's relay ${RELAY_URL} (GET /api/hello 200), Haiku, default permission mode, --max-budget-usd ${CAP_USD} (MAWS_LIVE_MAX_USD)`);
  note(`scratch: ${root} (claude-config/ settings.json {} and .claude.json trusting repo/; repo/ a one-file project; user-data/ the app's profile, show: false); the app: the product build (out/main/index.js), every CLAUDE* variable of the runner dropped (launchEnvironment)`);
  note(a15Line('before the launch', a15First, a15First, ours));

  let maws: MawsLaunch | null = null;
  let id = '' as AppSessionId;
  let journalPath: string | null = null;
  let enginePid: number | null = null;
  let prompted = false; // a paid turn was asked for: from here an absent receipt is spend at the whole cap
  const allowed: string[] = [];
  let failure: unknown = null;
  try {
    maws = await launchMaws({ defaultRoute: 'gateway', userData, env: { MAWS_E2E_ENGINE_BIN: engine.bin, MAWS_HARNESS: '0', CLAUDE_CONFIG_DIR: config } });
    const { page } = maws;
    const pane = page.locator('[data-region="main"] [data-pane="0"]');
    await recordEvents(page);
    await expect
      .poll(async () => {
        const { sessions } = value(await invoke(page, 'session.list', {}));
        id = (sessions.find((r) => r.engineSessionId === engineId)?.appId ?? '') as AppSessionId;
        return id !== '';
      }, { timeout: 30_000 })
      .toBe(true);
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as Partial<DeckSeam>).__maws_presentations), { message: 'the window’s presentations seam is installed' }).toBe('object');
    const statusOf = async () => value(await invoke(page, 'session.status', { appSessionId: id }));
    const events = (): Promise<SessionEvent[]> => eventsOf(page, id);
    const rows = (): JournalRow[] => (journalPath !== null && existsSync(journalPath) ? journal(journalPath) : []);
    const mainTurnsEnded = (all: SessionEvent[]) => ofKind(all, 'turn.ended').filter((e) => e.parentToolUseId === null && !e.isEchoReceipt);
    const ipc = async <T,>(name: string, input: unknown): Promise<T> => {
      const result = (await page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name, input] as const)) as Result<T>;
      if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
      return result.value;
    };
    const revisionOf = async (artifactId: string) => (await ipc<{ artifact: { revision: number } | null }>('artifacts.get', { artifactId })).artifact?.revision ?? -1;
    const calls = () => mcpCalls(rows()).map((c) => ({ ...c, result: mcpResultOf(rows(), c.requestId) }));
    const json = <T,>(result: McpResult) => JSON.parse(resultText(result)) as T;
    const logCalls = (from: number) => {
      for (const c of calls().slice(from)) {
        const files = c.args.files && typeof c.args.files === 'object' ? Object.fromEntries(Object.entries(c.args.files as Record<string, string | null>).map(([path, text]) => [path, text === null ? null : `${text.length} chars`])) : undefined;
        note(`  maws ${c.name} ${JSON.stringify({ ...c.args, ...(files ? { files } : {}) })} -> ${c.result ? `${c.result.isError ? 'ERROR ' : ''}${resultText(c.result).slice(0, 900)}` : 'no answer'}`);
      }
    };

    // one permission the session asks, allowed for the session through the card at the transcript’s end (UX wave U1b)
    const allowPending = async (): Promise<boolean> => {
      const all = await events();
      const resolved = new Set(ofKind(all, 'permission.resolved').map((e) => e.requestId));
      const open = ofKind(all, 'permission.requested').filter((e) => !resolved.has(e.requestId));
      if (open.length === 0) return false;
      const frame = pane.getByRole('group', { name: 'Approval needed' });
      const allow = frame.getByRole('button', { name: 'Allow once', exact: true });
      if (!(await allow.isVisible().catch(() => false)) || !(await allow.isEnabled().catch(() => false))) return false;
      await allowForTheSession(frame); // U1a §D: the session scope, by its button or its menu entry
      allowed.push(open[0]!.toolName);
      await expect.poll(async () => ofKind(await events(), 'permission.resolved').some((e) => e.requestId === open[0]!.requestId), { timeout: 30_000 }).toBe(true);
      return true;
    };
    // a prompt through the real composer, its turn driven to its end; answers the turn's reply and the calls it made
    const turn = async (label: string, prompt: string): Promise<{ reply: string; made: ReturnType<typeof calls> }> => {
      const ended = mainTurnsEnded(await events()).length;
      const before = calls().length;
      const message = pane.getByRole('textbox', { name: 'Message', exact: true });
      await message.click();
      await page.keyboard.insertText(prompt);
      prompted = true;
      await page.keyboard.press('Meta+Enter'); // `composer.send`: a multi-line prompt's plain Enter breaks the line
      const deadline = Date.now() + TURN_MS;
      for (;;) {
        const status = await statusOf();
        if (mainTurnsEnded(await events()).length > ended && status.turn === null && status.pendingRequests === 0) break;
        if (status.process === 'exited') throw new Error(`the engine exited during ${label}`);
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${label} to end`);
        if (await allowPending()) continue;
        await page.waitForTimeout(400);
      }
      const reply = mainTurnsEnded(await events()).at(-1)?.resultText ?? '';
      const tools = ofKind(await events(), 'tool.use').filter((e) => e.parentToolUseId === null).map((e) => e.toolName);
      note(`${label}: reply ${JSON.stringify(reply.slice(0, 400))}; tools so far ${JSON.stringify(tools)}; permissions allowed for the session ${JSON.stringify(allowed)}; receipts so far US$${chargeOf(rows(), CAP_USD).receipted.toFixed(4)}`);
      logCalls(before);
      return { reply, made: calls().slice(before) };
    };

    // the session shown, launched fresh as the app launches (Haiku, default mode, the run's cap)
    await (await sidebarRow(page, { appSessionId: id })).click();
    await page.mouse.move(700, 20);
    await expect(pane.locator(`[data-composer="${await addressed(page, id)}"]`)).toBeVisible();
    const spec = { ...launchDefaults(id, repo), model: 'haiku', permissionMode: 'default' as const, subagentModel: 'haiku', maxBudgetUsd: CAP_USD };
    expect(value(await invoke(page, 'session.launch', { spec }))).toMatchObject({ status: 'launching' });
    journalPath = (await statusOf()).journalPath;
    await expect.poll(async () => (await statusOf()).process, { timeout: 120_000 }).toBe('ready');
    enginePid = (await statusOf()).pid;

    const built = await turn('the build', PROMPT);
    const [init] = ofKind(await events(), 'session.init');
    expect(ownerPlugins(init?.plugins ?? [], [root]), 'none of the owner plugins').toEqual([]);
    note(`init plugins ${JSON.stringify(initPluginsOf(rows()))} (none of the owner's)`);
    const creates = built.made.filter((c) => c.name === 'artifact_create' && c.args.kind === 'presentation');
    const made = creates.filter((c) => c.result !== null && c.result.isError === undefined);
    expect(made.length, `a presentation artifact_create succeeded (${creates.length} tried)`).toBeGreaterThan(0);
    const createCall = made.at(-1)!;
    const created = json<ArtifactCreateResult & { held?: unknown[]; warnings?: unknown[] }>(createCall.result!);
    expect(created).toMatchObject({ status: 'created', kind: 'presentation' });
    const artifactId = created.artifactId;
    const sentFiles = Object.keys((createCall.args.files ?? {}) as Record<string, string>);
    const slideFilesSent = sentFiles.filter((path) => /^project\/slides\/[^/]+\.html$/.test(path));
    expect(sentFiles, 'the create from files carried deck.json').toContain('project/deck.json');
    expect(slideFilesSent.length, 'one create carried at least four slide files').toBeGreaterThanOrEqual(4);
    const order = await deck(page, 'order', artifactId);
    note(`G1: ${artifactId} created from ${sentFiles.length} files in one call (${slideFilesSent.length} slides; held ${JSON.stringify(created.held ?? [])}; ${(created.warnings ?? []).length} warnings); the deck's order ${JSON.stringify(order)}`);
    expect(order.length, 'a deck of at least four slides').toBeGreaterThanOrEqual(4);
    const lastCall = built.made.filter((c) => c.name.startsWith('artifact_')).at(-1)!;
    expect(lastCall.name, 'the turn ended on a read').toBe('artifact_read');
    expect(lastCall.result?.isError).toBeUndefined();
    const readRevision = json<{ revision: number }>(lastCall.result!).revision;
    expect(readRevision).toBe(await revisionOf(artifactId));
    for (const slideId of order) {
      const slide = await deck(page, 'slide', artifactId, slideId); // throws when the slide is held
      expect(family(find(slide.children, 'title')?.style['font-family']), `slide ${slideId}'s title in ${FIRST_FONT}`).toBe(family(FIRST_FONT));
    }

    // the deck in the editor, as the owner opens it: every slide drawn, none held
    await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
    await page.locator('[data-library]').getByRole('article', { name: TITLE, exact: true }).click();
    const tab: Locator = page.locator(`[data-region="main"] [data-artifact-tab="${artifactId}"]`);
    await expect(tab.locator('[data-deck-editor]')).toBeVisible({ timeout: 30_000 });
    await expect(tab.locator('[data-slide-thumb] .maws-slide')).toHaveCount(order.length, { timeout: 30_000 });
    note(`G2: the deck opens in a main tab with ${order.length} thumbnails`);

    const errors = maws.consoleErrors();
    note(`the window's console errors: ${JSON.stringify(errors)}`);
    expect.soft(errors).toEqual([]);
    note(`tool time (P4-A2, X34): ${guardToolTime(journalPath).line}`); // after the turn; throws over the bound
    note('PASS: built from a brief in one create, read back, and drawn whole in the editor');
  } catch (error) {
    failure = error;
    note(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    // The session stopped, the app closed, the engine process gone, the spend from the journal's receipts
    // (e2e/support/live-lifecycle.ts), the owner file read again; the first error fails the test after the bookkeeping.
    const page = maws?.page;
    const ended = await endLiveRun({
      session: page && id !== '' ? { status: async () => value(await invoke(page, 'session.status', { appSessionId: id })), stop: async () => void value(await invoke(page, 'session.stop', { appSessionId: id, reason: 'stop' })) } : null,
      enginePid,
      beforeCleanup: () => {
        if (journalPath !== null && existsSync(journalPath)) cpSync(journalPath, join(root, 'journal.jsonl'));
      },
      cleanup: maws === null ? null : () => maws!.cleanup(),
      note,
    });
    failure ??= ended.errors[0] ?? null;
    const spend = liveSpend(journalPath !== null && existsSync(journalPath) ? journal(journalPath) : [], CAP_USD, prompted);
    note(`spend: receipts ${spend.receipts.length > 0 ? `${JSON.stringify(spend.receipts)}, total_cost_usd ${spend.receipted.toFixed(4)}` : 'none'}; accounted exposure US$${spend.accounted.toFixed(4)} (${spend.basis}); cap US$${CAP_USD}; journal ${journalPath ?? 'none (no launch)'}`);
    const a15After = a15Reading();
    note(a15Line('after the app closed', a15First, a15After, ours));
    note(`scratch kept for inspection: ${root}`);
    expect(compareA15(a15First.keys, a15After.keys, ours).breach, 'no project of the run’s scratch in the owner file (A-15)').toEqual([]);
    expect(spend.accounted, 'within the cap').toBeLessThanOrEqual(CAP_USD);
    if (failure === null) {
      expect(spend.receipts.length, 'a passing run has the engine’s receipt for its turn').toBeGreaterThanOrEqual(1);
      expect(spend.settled, 'the last receipt came after the last prompt').toBe(true);
    }
  }
  if (failure !== null) throw failure;
});
