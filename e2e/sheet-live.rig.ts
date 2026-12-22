// The question sheet's live check (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, M6, its Concrete
// Steps 1 to 8, S17): the composite's G2 seen with a real terminal session, a real model and the real `sminos`, in the
// app built from this checkout. A driver, not a test of any group: this file is not a *.spec.ts, so no e2e group, the
// bare `pnpm e2e` and default's derivation never collect it; its own config, e2e/sheet-live.config.ts, is the whole
// selection. It spends model calls (a handful of short turns), so it runs on demand only, on a Mac whose console session
// is logged in (it opens app windows), under the load rule, with tmux, python3 (3.10 or later) and the model gateway's
// variables in its environment:
//
//   pnpm install && scripts/e2e-build.sh plain
//   SHEET_LIVE_DOPERPOWERS=<a doperpowers checkout at C2's merge> SHEET_LIVE_OUT=<a new directory outside the repository> \
//   [SHEET_LIVE_CLAUDE=<the terminal's claude, else the one on PATH>] [SHEET_LIVE_MODEL=haiku] [SHEET_LIVE_KEEP=1] \
//   SHEET_LIVE_CAP_USD=<the run's budget, at most 0.5> ANTHROPIC_BASE_URL=<the gateway's http address> ANTHROPIC_AUTH_TOKEN=… \
//   [SHEET_LIVE_C9=html|video] pnpm exec playwright test --config e2e/sheet-live.config.ts
//
// The question sheet's C9, M4 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E16): the terminal reaches the
// model through the run's guard (e2e/support/sheet-live.ts's liveGuard), its ANTHROPIC_BASE_URL the guard's, which sends
// a request on to the gateway only while what was spent, what is in flight and the most the request can cost stay within
// SHEET_LIVE_CAP_USD (given, never assumed), under the smallest model, once a preflight showed the gateway serves the
// model the price is for (sheet-live.ts's GUARD_BOUND says what the cap then bounds). The `[c9-html]` scene is a test of
// its own: a session of its own asks one question whose two options' previews are HTML, read in the app and then on a
// page paired to the same scratch machine (a private mawsd of the run's; the page needs `pnpm --filter sheet-page build`
// and Playwright's Chromium). A run is one scene, under one SHEET_LIVE_OUT and one cap: SHEET_LIVE_C9=html (or 1, as
// Track H's run named it) runs the `[c9-html]` scene alone, SHEET_LIVE_C9=video Track V's `[c9-video]` (M8) alone, and
// either pays for nothing else; without it the run is C3's check alone. `[c9-video]` needs SHEET_LIVE_CLAUDE to be an
// engine whose build the plugin's VIDEO_ROUTE_BUILDS names (2.1.337 its first): before its first paid request it reads
// both and stops, having spent nothing, where the build is not on the list.
//
// The terminal is set up as C2's live check sets its sessions up (e2e/support/sheet-live-terminal.ts): scratch homes under /tmp,
// the checkout's plugin by --plugin-dir, function hooks and SMINOS_QUESTION_SHEET on, C2's stand-in surface running; the
// app shares the scratch config directory and sminos home, with MAWS_SMINOS_CLI naming the checkout's `sminos` (step 8:
// test/support/sminos-barrier.sh in front of it). Each step asserts what the record says (state.json, inbox.jsonl,
// `sheet show --json`) and what the window shows, and leaves under SHEET_LIVE_OUT one picture (`<n>-<what>.png`), the
// terminal's pane, the record as it stood, and a line of steps.jsonl; the session's transcript is kept under
// SHEET_LIVE_OUT/transcript, scrubbed for the repository (test/support/transcript-scrub.ts; a name left in it fails the
// run). SHEET_LIVE_OUT must not exist yet and must lie outside the checkout. Everything the run started is stopped at
// its end and its scratch removed, whatever happened; a release that fails fails the run.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy';
import { SHEET_ROW } from '../src/renderer/src/transcript/model/copy';
import { questionSentence } from '../src/shared/sheet/words';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { asTheRigDraws, cardOf, closeNotices, sheetWaitingRow, openLookSession, openSheetAt, rowHeads, rowLines, sheetRows, sheetTool } from './support/sheet-look';
import type { ModelStub } from './support/model-stub';
import { sidebarRow } from './support/sidebar';
import {
  commitOf, guardClean, GUARD_BOUND, SETTLE_MS, inboxLines, liveGuard, recordState, removeScratch, processIdentity, SHEET_TOOL, sheetCalls, spawnSurface, stopSurface, surfaceRegistered, Terminals, transcriptRows,
  until, type LiveConfig, type Scratch, type TranscriptRow,
} from './support/sheet-live';
import { README, envelopes, guarded, hasRecord, idle, keepRecord, liveConfig, messagesAfter, recordTranscript, scratchRoot, show, writeScratch } from './support/sheet-live-terminal';
import { columnsPictured, pageDaemon, placedRead, previewsRead } from './support/sheet-live-c9-surfaces';
import { c9SceneOf, LIVE_HTML, liveHtmlShape, liveVideoShape, refusalsShape, videoSetup, withBroadRead, type LiveQuestion, type VideoSetup } from './support/sheet-live-c9';

const TURN_MS = 240_000; // one model turn, a call of the tool and what follows it
const BARRIER = join(REPO_ROOT, 'test/support/sminos-barrier.sh');
const WAITING = 'Question waiting'; // the attention heading of a sheet question (ATTENTION_HEADINGS.async_input)

// What the agent is asked (the plan's step 2, with C2's live check's preface so its reply to a delivery can be matched)
const REPEAT = 'When answers from the human’s question sheet reach you later, reply by repeating each one: its question id, the option picked, and the human’s text word for word. Do not read any file an answer points to. ';
// the plan's words, with the reference named as the tool's field: a small model otherwise picks another file of the folder
const ASK_THREE = 'Put three questions to me on your sheet in one call: one with two options and a recommendation, one that references README.md (README.md in its references), one with no options. Then keep working: list this directory.';
const ASK_TWO = 'Put two more questions to me on your sheet in one call, each with two options. Do nothing else.';
const WITHDRAW = (id: string) => `Withdraw ${id} from your sheet: you no longer need it. Do nothing else.`;
const ASK_ONE = 'Put one more question to me on your sheet: one with two options. Do nothing else.';
// What the person types
// What the person types: a text of its own on every answer (a pick too), so a reply that leaves one out is seen
const TYPED = { picked: 'Only for the beta, please.', reference: 'Keep the README as it is.', open: 'Start with the North Quay route.', another: 'Keep both routes for now.', later: 'After the timetable import lands.' };

type Call = ReturnType<typeof sheetCalls>[number];
type Entry = { question: string; header?: string; options?: { label: string }[]; references?: { path: string }[] };
/** What a line names its question by: its header, or with none its sentence (the row's own rule, SheetRow.tsx). */
const named = (entry: Entry) => entry.header ?? questionSentence(entry.question);

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

// One scene a run: each writes SHEET_LIVE_OUT afresh and spends the run's cap (SHEET_LIVE_C9 chooses one of C9's,
// html or video). The others are not declared, so nothing of them is set up (C9's browser among it)
const C9 = c9SceneOf(process.env);

if (C9 === null) test('the question sheet live: a terminal session asks on its sheet and is answered in MAWS (G2.a to G2.g)', async () => {
  test.setTimeout(35 * 60_000);
  // Teardown: each resource's release registered as it is acquired, run in reverse whatever happened; a release that
  // fails fails the run, after the others have run.
  const releases: { what: string; run: () => unknown }[] = [];
  const own = (what: string, run: () => unknown) => releases.push({ what, run });
  let failure: unknown = null;
  let cfg: LiveConfig | null = null;
  let s: Scratch | null = null;
  let maws: MawsLaunch | null = null;
  let sid = '';
  let spending: ModelStub | null = null;
  const log = (step: string, evidence: Record<string, unknown>) => cfg && appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, ...evidence, ...(spending && { spentUsd: Number(spending.spentUsd().toFixed(5)) }) })}\n`);
  const admissionLoad = loadavg().map((n) => n.toFixed(2)); // sampled before anything of the run starts
  try {
    cfg = liveConfig();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    const guard = (spending = await liveGuard(config.gateway.ANTHROPIC_BASE_URL!, config.capUsd));
    own('the guard', async () => {
      await guard.finish(SETTLE_MS); // what is in flight booked before the verdict and the spend are written
      await guard.close();
    });
    const root = scratchRoot();
    own('the scratch root', () => removeScratch(root, config.keep));
    const scratch = (s = writeScratch(guarded(config, guard), root));
    const terminals = new Terminals(config, scratch);
    own('the terminals', () => terminals.closeAll());
    const surface = spawnSurface(config, scratch);
    own('the stand-in surface', () => stopSurface(surface));
    await surfaceRegistered(scratch);
    const launch = async (env: Record<string, string>): Promise<MawsLaunch> => {
      const launched = await launchMaws({ env: { CLAUDE_CONFIG_DIR: scratch.config, SMINOS_HOME: scratch.sminosHome, ...env } });
      let closed: Promise<void> | null = null;
      const close = () => (closed ??= launched.cleanup());
      own('the app', close);
      await asTheRigDraws(launched);
      return { ...launched, cleanup: close };
    };

    let pane = 'main';
    // Evidence: never in the way of the step's own verdict or of the teardown
    const picture = (page: Page, name: string) => page.screenshot({ path: join(config.out, `${name}.png`), animations: 'disabled', caret: 'hide' }).then(() => undefined, (error: unknown) => console.error(`[sheet-live] picture ${name}`, error));
    const keep = (name: string) => {
      try {
        writeFileSync(join(config.out, `${name}-pane.txt`), terminals.pane(pane));
        if (sid !== '' && hasRecord(scratch, sid)) keepRecord(scratch, sid, join(config.out, `${name}-record`));
      } catch (error) {
        console.error(`[sheet-live] keeping ${name}`, error);
      }
    };
    const step = async (name: string, body: () => Promise<Record<string, unknown>>) => {
      try {
        log(name, { ok: true, ...(await test.step(name, body)) });
      } catch (error) {
        log(name, { ok: false, error: String(error).slice(0, 4_000) });
        const windows = maws?.app.windows() ?? [];
        for (const [n, page] of windows.entries()) await picture(page, `${name}-FAILED-${n}`);
        keep(`${name}-FAILED`);
        throw error;
      }
    };
    const rows = () => transcriptRows(scratch, sid);
    const state = () => recordState(scratch, sid);
    const callAfter = (count: number, what: string, match: (call: Call) => boolean) => until(what, TURN_MS, () => sheetCalls(rows()).slice(count).find((c) => c.result !== null && match(c)), () => terminals.pane(pane));
    /** The ids a call added, from its result's first line ("Added q1, q2, q3."), checked against the record's own. */
    const addedBy = (call: Call, n: number): string[] => {
      const ids = /^Added ((?:q\d+, )*q\d+)\./.exec(call.result ?? '')?.[1]?.split(', ') ?? [];
      expect(ids, `the call added exactly ${n} (its result: ${call.result})`).toHaveLength(n);
      expect(state().questions.filter((q) => q.callId === call.id).map((q) => q.id), 'the record’s questions of that call').toEqual(ids);
      return ids;
    };
    const page = () => maws!.page;
    /** A call's row: the transcript's sheet calls and the drawn sheet rows are in the same order. */
    const rowOf = async (call: Call) => {
      const calls = sheetCalls(rows());
      await expect(sheetRows(page()), 'a row for each call').toHaveCount(calls.length, { timeout: 15_000 });
      return sheetRows(page()).nth(calls.findIndex((c) => c.id === call.id));
    };

    // ---- 1. the setup: the app first, then the terminal --------------------------------------------------------------
    let mainPid = 0;
    let mainIdentity: string | null = null;
    await step('1-setup', async () => {
      maws = await launch({ MAWS_SMINOS_CLI: scratch.sminos });
      ({ sid, pid: mainPid } = await terminals.open(pane));
      mainIdentity = processIdentity(mainPid);
      await picture(page(), '1-setup');
      keep('1-setup');
      return { session: sid, admissionLoad, loadAfterLaunch: loadavg().map((n) => n.toFixed(2)), terminalClaude: versionOf(config.claude), appEngine: appEngine() };
    });
    const sideBefore = await sideStrip(page());

    // ---- 2. three questions in one call; the record exists before anything of the app is read -----------------------
    let three: Call | null = null;
    let ids: string[] = [];
    await step('2-three-asked', async () => {
      await terminals.say(pane, REPEAT + ASK_THREE);
      three = await callAfter(0, 'the call of three', (c) => (c.input.ask?.length ?? 0) === 3);
      expect(hasRecord(scratch, sid), 'the session’s record: without it the session ran today’s tool').toBe(true);
      ids = addedBy(three, 3);
      await until('the band’s line', 30_000, () => terminals.pane(pane).includes('3 open questions'), () => terminals.pane(pane));
      await idle(scratch, sid);
      keep('2-three-asked');
      return { result: three.result, ids };
    });
    const asked = new Map(ids.map((id, n) => [id, three!.input.ask![n] as Entry]));

    // ---- 3. nothing opens; the session reads Question waiting; its row has three lines --------------------------------
    let appId = '';
    await step('3-row-lines', async () => {
      appId = await appIdOf(page(), sid);
      expect(await sideStrip(page()), 'the side column’s tabs and its active tab as they were').toEqual(sideBefore);
      await expect(sheetTool(page()), 'nothing opened by itself').toHaveCount(0);
      expect(await holderOf(page(), appId), 'held by its terminal, not stopped').toBe('terminal');
      await expect((await sidebarRow(page(), { appSessionId: appId })).getByRole('img', { name: WAITING }), 'the sidebar row reads Question waiting').toBeVisible({ timeout: 15_000 });
      await openLookSession(page(), appId);
      await expect(page().locator('[data-chrome-tabs]').getByRole('img', { name: WAITING }).first(), 'the session’s tab reads Question waiting').toBeVisible({ timeout: 15_000 });
      expect((await sideStrip(page())).active.some((tab) => tab.startsWith(SHEET_WORDS.tab)), 'opening the session added or activated no Sheet tab').toBe(false);
      await expect(sheetTool(page()), 'opening the session opened no sheet').toHaveCount(0);
      const row = await rowOf(three!);
      await expect(row.locator('.transcript-run-label'), 'the call’s head line').toHaveText('Asked 3 questions');
      const expected = ids.map((id) => [id, asked.get(id)!.header ?? '', questionSentence(asked.get(id)!.question), SHEET_ROW.open].filter((cell) => cell !== '').join(' | '));
      await expect.poll(() => rowLines(row), { timeout: 15_000, message: 'one line per question of the call, each with Open' }).toEqual(expected);
      await picture(page(), '3-row-lines');
      keep('3-row-lines');
      return { heads: await rowHeads(page()), lines: await rowLines(row), tab: WAITING };
    });

    // ---- 4. Open on the question that references README.md: the sheet at its card, the file as captured -------------
    const referencing = ids.find((id) => (state().questions.find((q) => q.id === id)!.references ?? []).some((r) => r.path.endsWith('README.md')));
    await step('4-open-at', async () => {
      expect(referencing, 'a question references README.md').toBeDefined();
      await (await rowOf(three!)).getByRole('button', { name: SHEET_ROW.openName(referencing!), exact: true }).click();
      await expect(cardOf(page(), referencing!), `the keyboard on ${referencing}’s card`).toBeFocused({ timeout: 10_000 });
      await expect(cardOf(page(), referencing!)).toHaveAttribute('data-focus-ring', '');
      const reference = cardOf(page(), referencing!).locator('[data-sheet-reference] button[aria-expanded]').first();
      if ((await reference.getAttribute('aria-expanded')) !== 'true') await reference.click();
      const body = cardOf(page(), referencing!).locator('[data-reference-body="text"]');
      await expect(body, 'README.md as captured').toContainText(README.split('\n')[2]!, { timeout: 10_000 });
      await picture(page(), '4-open-at');
      return { card: referencing, captured: (await body.innerText()).slice(0, 400) };
    });

    // ---- 5. all three answered, one with a pick and typed text, one Send; the agent has them together -------------
    await step('5-one-send', async () => {
      const typed = new Map<string, string>();
      const picked = new Map<string, { label: string; pick: number }>();
      for (const id of ids) {
        const options = asked.get(id)!.options ?? [];
        if (options.length > 0) {
          picked.set(id, { label: options[0]!.label, pick: 1 }); // a pick is the option's number, from 1
          await cardOf(page(), id).getByRole('radio', { name: options[0]!.label, exact: true }).click();
        }
        const text = id === referencing ? TYPED.reference : options.length === 0 ? TYPED.open : [...typed.values()].includes(TYPED.picked) ? TYPED.another : TYPED.picked;
        typed.set(id, text);
        await sheetTool(page()).getByRole('textbox', { name: SHEET_WORDS.answerName(id), exact: true }).fill(text);
      }
      expect([...picked.keys()].length, 'one answer at least is a pick with typed text').toBeGreaterThan(0);
      expect(new Set(typed.values()).size, 'every answer’s text its own').toBe(ids.length);
      const inboxBefore = inboxLines(scratch, sid).length;
      await sheetTool(page()).getByRole('button', { name: SHEET_WORDS.send(ids.length), exact: true }).click();
      const lines = await until('the Send’s inbox lines', 30_000, () => {
        const added = inboxLines(scratch, sid).slice(inboxBefore);
        return added.length >= ids.length ? added : null;
      });
      expect(lines.map((l) => [l.kind, l.id]), 'one answer line per question, nothing else').toEqual(ids.map((id) => ['answer', id]));
      const batch = lines[0]!.batch;
      expect(typeof batch === 'string' && batch !== '', 'the lines carry a batch').toBe(true);
      expect(lines.map((l) => l.batch), 'one batch: one call of the door').toEqual(ids.map(() => batch));
      const keys = lines.map((l) => String(l.key));
      await until('the three delivered', TURN_MS, () => ids.every((id) => state().closed[id]?.deliveredAt !== undefined));
      await idle(scratch, sid);
      const carrying = envelopes(rows()).flatMap((e) => e.blocks.filter((b) => b.keys.some((k) => keys.includes(k))).map((block) => ({ ...e, block })));
      expect(carrying, 'one delivery block carries the Send’s keys').toHaveLength(1);
      // the block pairs its keys and its answers by position (X3): each key with the answer its own line sent
      const { block } = carrying[0]!;
      expect(block.answered, 'the block answers the three, nothing more').toHaveLength(ids.length);
      expect(block.dismissed, 'and dismisses nothing').toEqual([]);
      expect(block.keys.map((key, n) => [key, block.answered[n]]), 'each key paired with its question, its pick and its text').toEqual(
        lines.map((line) => [String(line.key), { id: String(line.id), picks: picked.has(String(line.id)) ? [picked.get(String(line.id))!.pick] : [], text: typed.get(String(line.id))! }]),
      );
      const quoting = messagesAfter(rows(), carrying[0]!.index).filter((message) => [...typed.values()].every((text) => message.includes(text)));
      expect(quoting.length, 'one assistant message quotes all three answers').toBeGreaterThanOrEqual(1);
      for (const id of ids) {
        const answer = picked.has(id) ? picked.get(id)!.label : typed.get(id)!;
        await expect.poll(() => lineFor(page(), id), { timeout: 15_000, message: `${id}’s line is its receipt` }).toBe(`${id} | ${named(asked.get(id)!)} | ${SHEET_ROW.arrow} ${answer}`);
      }
      for (const id of ids) await expect(cardOf(page(), id), `${id}’s card is gone`).toHaveCount(0, { timeout: 15_000 });
      await picture(page(), '5-one-send');
      keep('5-one-send');
      return { keys, batch, envelope: carrying[0]!.kind, delivered: carrying[0]!.block, reply: quoting[0]!.slice(0, 1_200), receipts: await Promise.all(ids.map((id) => lineFor(page(), id))) };
    });

    // ---- 6. two more, then the first withdrawn: its card goes and its line reads Withdrawn ------------------------
    let later = '';
    await step('6-withdrawn', async () => {
      const count = sheetCalls(rows()).length;
      await terminals.say(pane, ASK_TWO);
      const two = await callAfter(count, 'the call of two', (c) => (c.input.ask?.length ?? 0) === 2);
      await idle(scratch, sid);
      const [gone, kept] = addedBy(two, 2);
      later = kept!;
      await expect(cardOf(page(), gone!), `${gone}’s card, before`).toBeVisible({ timeout: 15_000 });
      await terminals.say(pane, WITHDRAW(gone!));
      const withdrawal = await callAfter(count + 1, 'the withdrawal', (c) => (c.input.withdraw ?? []).includes(gone!));
      expect(withdrawal.result, 'the call withdrew it').toMatch(new RegExp(`^Withdrew ${gone}\\.`));
      expect(state().closed[gone!]?.how, 'the record: withdrawn').toBe('withdrawn');
      await expect(cardOf(page(), gone!), 'its card disappears').toHaveCount(0, { timeout: 15_000 });
      await expect.poll(() => lineFor(page(), gone!), { timeout: 15_000, message: 'its line reads Withdrawn' }).toBe(`${gone} | ${named(two.input.ask![0] as Entry)} | ${SHEET_ROW.arrow} ${SHEET_ROW.withdrawn}`);
      await idle(scratch, sid);
      await picture(page(), '6-withdrawn');
      keep('6-withdrawn');
      return { asked: two.result, withdrew: withdrawal.result, heads: await rowHeads(page()), lines: [await lineFor(page(), gone!), await lineFor(page(), kept!)] };
    });

    // ---- 7. the terminal closed: the stopped session's question, answered queued, taken back, sent again, resumed ---
    await step('7-stopped', async () => {
      const question = state().questions.find((q) => q.id === later)!;
      const label = question.options![0]!.label;
      terminals.close(pane);
      await until('the terminal’s process gone', 30_000, () => processIdentity(mainPid) !== mainIdentity);
      await expect.poll(() => holderOf(page(), appId), { timeout: 20_000, message: 'stopped' }).not.toBe('terminal');
      await closeNotices(page());
      await openSheetAt(page(), later);
      const card = cardOf(page(), later);
      await expect(card, `the sheet at ${later}`).toBeFocused({ timeout: 10_000 });
      const send = async () => {
        await card.getByRole('radio', { name: label, exact: true }).click();
        await sheetTool(page()).getByRole('textbox', { name: SHEET_WORDS.answerName(later), exact: true }).fill(TYPED.later);
        await sheetTool(page()).getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
        await expect(card.getByText(SHEET_WORDS.queuedStopped, { exact: true }), 'queued while stopped').toBeVisible({ timeout: 15_000 });
        await expect(card.getByRole('button', { name: SHEET_WORDS.takeBack, exact: true })).toBeEnabled();
      };
      const inboxBefore = inboxLines(scratch, sid).length;
      await send();
      await card.getByRole('button', { name: SHEET_WORDS.takeBack, exact: true }).scrollIntoViewIfNeeded();
      await picture(page(), '7a-queued-stopped');
      keep('7a-queued-stopped');
      await card.getByRole('button', { name: SHEET_WORDS.takeBack, exact: true }).click();
      await expect(card.getByText(SHEET_WORDS.queuedStopped, { exact: true }), 'taken back').toHaveCount(0, { timeout: 15_000 });
      expect(show(scratch, sid).open.map((q) => q.id), 'open again').toContain(later);
      await send();
      const lines = inboxLines(scratch, sid).slice(inboxBefore);
      expect(lines.map((l) => l.kind), 'answer, retract, answer').toEqual(['answer', 'retract', 'answer']);
      const [takenBack, , sent] = lines.map((l) => String(l.key));
      expect(lines[1]!.target, 'the retract names the first answer').toBe(takenBack);
      const rowsBeforeResume = rows().length;
      pane = 'resumed';
      const resumed = await terminals.open(pane, ['--resume', sid]);
      expect(resumed.sid, 'the same session resumed').toBe(sid);
      await terminals.say(pane, 'Reply with only: ok.');
      await until(`${later}'s answer delivered`, TURN_MS, () => state().closed[later]?.deliveredAt !== undefined, () => terminals.pane(pane));
      await idle(scratch, sid);
      const prompt = rows().slice(rowsBeforeResume).find((row) => row.type === 'user' && row.promptSource === 'typed');
      expect(prompt, 'the first typed prompt after the resume').toBeDefined();
      const withPrompt = envelopes(rows()).flatMap((e) => e.blocks.filter((b) => b.keys.includes(sent!)).map(() => e));
      expect(withPrompt, 'one delivery block carries the answer').toHaveLength(1);
      expect(withPrompt[0]!.kind, 'carried in a prompt’s added context').toBe('prompt.submit');
      expect(promptOf(rows(), withPrompt[0]!.parent), 'that prompt the first typed after the resume').toBe(prompt!.uuid);
      expect(JSON.stringify(rows()).includes(takenBack!), 'the answer taken back appears nowhere in the transcript').toBe(false);
      await expect.poll(() => lineFor(page(), later), { timeout: 15_000, message: 'the line is its receipt' }).toBe(`${later} | ${named(question)} | ${SHEET_ROW.arrow} ${label}`);
      await picture(page(), '7b-resumed-receipt');
      keep('7b-resumed-receipt');
      return { question: later, sent, takenBack, envelope: withPrompt[0]!.kind, line: await lineFor(page(), later) };
    });

    // ---- 8. the app restarted behind the barrier; two windows answer one question; released, one is taken ----------
    await step('8-two-windows', async () => {
      await maws!.cleanup();
      const barrier = join(scratch.root, 'barrier');
      maws = await launch({ MAWS_SMINOS_CLI: BARRIER, SMINOS_REAL: scratch.sminos, SMINOS_BARRIER: barrier });
      const app = maws;
      appId = await appIdOf(page(), sid); // a new profile: the app's own id for the session is new
      const count = sheetCalls(rows()).length;
      await terminals.say(pane, ASK_ONE);
      const one = await callAfter(count, 'the call of one', (c) => (c.input.ask?.length ?? 0) === 1);
      await idle(scratch, sid);
      const [id] = addedBy(one, 1);
      const entry = one.input.ask![0] as Entry;
      const labels = entry.options!.slice(0, 2).map((option) => option.label); // window n picks option n
      expect(labels, 'two options to tell the windows apart').toHaveLength(2);
      const [second] = await Promise.all([app.app.waitForEvent('window'), app.app.evaluate(() => (globalThis as unknown as { __maws_documents: { openWindow(): number } }).__maws_documents.openWindow())]);
      await second.waitForLoadState('domcontentloaded');
      const windows = [page(), second];
      const sheets: Locator[] = [];
      for (const [n, window] of windows.entries()) {
        await (await sheetWaitingRow(window, appId)).click({ timeout: 30_000 });
        await expect(cardOf(window, id!)).toBeVisible({ timeout: 15_000 });
        await cardOf(window, id!).getByRole('radio', { name: labels[n]!, exact: true }).click();
        sheets.push(sheetTool(window));
      }
      const inboxBefore = inboxLines(scratch, sid).length;
      for (const sheet of sheets) await sheet.getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
      const held = await until('both Sends held at this run’s barrier', 15_000, () => {
        const puts = heldPuts(app.userData, sid);
        return puts.length === 2 ? puts : null;
      });
      expect(inboxLines(scratch, sid).length, 'neither appended while held').toBe(inboxBefore);
      await picture(page(), '8a-held-first');
      await picture(second, '8a-held-second');
      writeFileSync(barrier, '');
      const appended = await until('both lines appended', 30_000, () => {
        const lines = inboxLines(scratch, sid).slice(inboxBefore);
        return lines.length >= 2 ? lines : null;
      });
      expect(appended.map((l) => [l.kind, l.id]), 'the two Sends’ lines, both answering the question').toEqual([['answer', id], ['answer', id]]);
      // each line's key to the window that sent it, by the pick it carries
      const keyOf = labels.map((label) => appended.find((l) => (l.picks as string[] | undefined)?.[0] === label)?.key);
      expect(keyOf.every((key) => typeof key === 'string') && keyOf[0] !== keyOf[1], 'one line from each window, under distinct keys').toBe(true);
      await until('both lines’ verdicts', 30_000, () => keyOf.every((key) => state().verdicts[String(key)] !== undefined));
      const verdicts = keyOf.map((key) => state().verdicts[String(key)]!);
      const winner = verdicts.findIndex((v) => v.verdict === 'applied');
      const loser = 1 - winner;
      expect(winner, 'one window’s answer applied').toBeGreaterThanOrEqual(0);
      expect(verdicts[winner], 'applied').toMatchObject({ verdict: 'applied', kind: 'answer', id });
      expect(verdicts[loser], 'the other closed: already answered').toMatchObject({ verdict: 'closed', kind: 'answer', id, how: 'answered' });
      const [taken, late] = [String(keyOf[winner]), String(keyOf[loser])];
      expect(appended.slice(0, 2).map((l) => String(l.key)), 'the first appended wins: the applied key, then the refused one').toEqual([taken, late]);
      expect(state().closed[id!]?.key, 'the question closed by the winner').toBe(taken);
      // the losing window, known from its key, reads the refusal; the winning one reads none
      const refusal = sheetTool(windows[loser]!).locator(`[data-sheet-note="${late}"]`);
      await expect(refusal, 'the losing window reads that it was already answered').toBeVisible({ timeout: 15_000 });
      await expect(refusal).toContainText(SHEET_WORDS.notes.answered(id!));
      await expect(sheetTool(windows[winner]!).locator('[data-sheet-note]'), 'the winning window reads no refusal').toHaveCount(0);
      await until(`${id}'s answer delivered`, TURN_MS, () => state().closed[id!]?.deliveredAt !== undefined);
      await idle(scratch, sid);
      const winning = envelopes(rows()).flatMap((e) => e.blocks).filter((b) => b.keys.includes(taken));
      expect(winning.map((b) => b.answered.map((a) => [a.id, a.picks])), 'the winning answer delivered in the transcript, its own pick').toEqual([[[id, [winner + 1]]]]);
      expect(JSON.stringify(rows()).includes(late), 'the refused line never delivered').toBe(false);
      for (const sheet of sheets) await expect(sheet.locator(`article[data-sheet-question="${id}"]`), 'its card gone in both').toHaveCount(0, { timeout: 15_000 });
      await openLookSession(page(), appId);
      await expect.poll(() => lineFor(page(), id!), { timeout: 15_000, message: 'the winner’s receipt drawn' }).toBe(`${id} | ${named(entry)} | ${SHEET_ROW.arrow} ${labels[winner]}`);
      await picture(page(), '8b-released-first');
      await picture(second, '8b-released-second');
      keep('8-two-windows');
      return { question: id, asked: one.result, held: held.length, picks: labels, taken, late, winningWindow: winner + 1, verdicts: { [taken]: state().verdicts[taken], [late]: state().verdicts[late] } };
    });
    expect(maws!.consoleErrors(), 'no console errors in the first window').toEqual([]);
  } catch (error) {
    failure = error;
  } finally {
    // the recording first, while the scratch stands; a leak in it fails the run, after the teardown
    let recording: unknown = null;
    if (cfg && s && sid !== '') {
      try {
        recordTranscript(s, sid, join(cfg.out, 'transcript'));
      } catch (error) {
        recording = error;
      }
    }
    const failed: string[] = [];
    for (const { what, run } of releases.reverse()) {
      try {
        await run();
      } catch (error) {
        failed.push(`${what}: ${String(error)}`);
      }
    }
    const verdict = spending && verdictOf(spending);
    log('teardown', { ok: failed.length === 0 && recording === null && !verdict, failed, recording: recording === null ? null : String(recording), ...(verdict && { verdict: String(verdict) }), ...(spending && guardRecord(spending)) });
    if (failure === null && verdict) failure = verdict;
    if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    if (failure === null && recording !== null) failure = recording;
  }
  if (failure !== null) throw failure;
});

/** The guard's whole verdict once it has finished (a halt, or a request it refused), as an error, or null. */
function verdictOf(guard: ModelStub): Error | null {
  try {
    guardClean(guard);
    return null;
  } catch (error) {
    return error as Error;
  }
}

/**
 * What the guard sent on and refused, for the run's record: the spend, each request's bound and cost, and what the cap
 * bounds (GUARD_BOUND).
 */
function guardRecord(guard: ModelStub): Record<string, unknown> {
  return {
    bound: GUARD_BOUND,
    spentUsd: Number(guard.spentUsd().toFixed(5)),
    halted: guard.halted(),
    preflight: guard.preflighted(), // sent by the guard before its first forward, as the engine sends
    requests: guard.requests.map((r) => ({ n: r.n, main: r.main, answered: r.answered, maxTokens: r.body.max_tokens, ...(r.forwarded && { servedBy: r.forwarded.servedBy, status: r.forwarded.status, boundUsd: Number(r.forwarded.boundUsd.toFixed(5)), boundBy: r.forwarded.boundBy, costUsd: Number(r.forwarded.costUsd.toFixed(5)), usage: r.forwarded.usage }), ...(r.error !== undefined && { error: r.error.slice(0, 400) }) })),
  };
}

// The question sheet's C9, Track H's live scene (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M4 and E16), in
// a scratch, a terminal and an app of its own, so it rests on nothing above: a terminal session asks one question whose
// two options' previews are HTML (e2e/support/sheet-live-c9.ts's LIVE_HTML); the record keeps the marker on the two; the
// app's side sheet runs each in a frame and draws the Markdown preview's and the context's blocks as text; then a page
// paired to the same scratch machine does the same, by the same steps (previewsRead). Its evidence is SHEET_LIVE_OUT's
// steps.jsonl (each step, the guard's spend), a picture of each surface, the record and the scrubbed transcript.
if (C9 === 'html') test('[c9-html] the question sheet live: a terminal session asks with two HTML previews; each runs in a frame in the app and on the page (C9: L2, Acceptance 21)', async ({ browser }) => {
  test.setTimeout(20 * 60_000);
  const releases: { what: string; run: () => unknown }[] = [];
  const own = (what: string, run: () => unknown) => releases.push({ what, run });
  let failure: unknown = null;
  let cfg: LiveConfig | null = null;
  let s: Scratch | null = null;
  let guard: ModelStub | null = null;
  let sid = '';
  const log = (step: string, evidence: Record<string, unknown>) => cfg && appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, ...evidence, ...(guard && { spentUsd: Number(guard.spentUsd().toFixed(5)) }) })}\n`);
  try {
    cfg = liveConfig();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    // before its first request: the plugin it loads and what it was given
    const given = { doperpowers: commitOf(config.doperpowers), capUsd: config.capUsd, model: config.model, admissionLoad: loadavg().map((n) => n.toFixed(2)) };
    console.log(`[sheet-live c9-html] plugin ${given.doperpowers}, cap US$${given.capUsd}`);
    log('c9-html/given', given);
    const started = (guard = await liveGuard(config.gateway.ANTHROPIC_BASE_URL!, config.capUsd));
    own('the guard', async () => {
      await started.finish(SETTLE_MS); // what is in flight booked before the verdict and the spend are written
      await started.close();
    });
    const root = scratchRoot();
    own('the scratch root', () => removeScratch(root, config.keep));
    const scratch = (s = writeScratch(guarded(config, started), root));
    const terminals = new Terminals(config, scratch);
    own('the terminals', () => terminals.closeAll());
    const surface = spawnSurface(config, scratch);
    own('the stand-in surface', () => stopSurface(surface));
    await surfaceRegistered(scratch);
    const step = async (name: string, body: () => Promise<Record<string, unknown>>) => {
      try {
        log(`c9-html/${name}`, { ok: true, ...(await test.step(name, body)) });
      } catch (error) {
        log(`c9-html/${name}`, { ok: false, error: String(error).slice(0, 4_000) });
        writeFileSync(join(config.out, `c9-html-${name}-FAILED-pane.txt`), terminals.pane('c9'));
        if (sid !== '' && hasRecord(scratch, sid)) keepRecord(scratch, sid, join(config.out, `c9-html-${name}-FAILED-record`));
        throw error;
      }
    };

    let maws: MawsLaunch | null = null;
    let id = '';
    await step('asked', async () => {
      // its pictures go to the owner: the machine's name an invented one, not the runner's
      const launched = await launchMaws({ env: { CLAUDE_CONFIG_DIR: scratch.config, SMINOS_HOME: scratch.sminosHome, MAWS_SMINOS_CLI: scratch.sminos, MAWS_MACHINE_NAME: 'studio' } });
      own('the app', () => launched.cleanup());
      maws = launched;
      await asTheRigDraws(launched);
      ({ sid } = await terminals.open('c9'));
      await terminals.say('c9', LIVE_HTML.prompt(SHEET_TOOL));
      // a request the guard refused, or its halt, stops the scene at once, naming it: nothing past it can be read; and
      // through the turn's end, a question already written or not (the teardown checks once more)
      const call = await until('the call', 240_000, () => {
        guardClean(started);
        return sheetCalls(transcriptRows(scratch, sid)).find((c) => c.result !== null) ?? null;
      }, () => terminals.pane('c9'));
      await idle(scratch, sid);
      guardClean(started);
      const question = recordState(scratch, sid).questions.find((q) => q.callId === call.id) as Parameters<typeof liveHtmlShape>[0] | undefined;
      expect(question, `the call added a question (its result: ${call.result})`).toBeDefined();
      id = question!.id;
      const shape = liveHtmlShape(question!);
      keepRecord(scratch, sid, join(config.out, 'c9-html-record'));
      expect(shape.ok, `the two HTML previews marked, each whole, and the Markdown one and the context as given: ${JSON.stringify(shape.shape)}`).toBe(true);
      return { result: call.result, question: id, shape: shape.shape };
    });

    await step('app', async () => {
      const page = maws!.page;
      await closeNotices(page);
      const appId = await appIdOf(page, sid);
      await openLookSession(page, appId);
      const row = sheetRows(page).last();
      await expect(row, 'the call’s row').toBeVisible({ timeout: 15_000 });
      await row.getByRole('button', { name: SHEET_ROW.openName(id), exact: true }).click();
      await expect(cardOf(page, id), `the side sheet at ${id}`).toBeFocused({ timeout: 10_000 });
      const read = await previewsRead(page, sheetTool(page), id, 'app');
      const picture = await columnsPictured(page, cardOf(page, id), join(config.out, 'c9-html-app.png'));
      expect(maws!.consoleErrors(), 'no console errors in the app').toEqual([]);
      return { ...read, picture };
    });

    await step('page', async () => {
      const daemon = await pageDaemon(scratch, own);
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      own('the page’s browser context', () => context.close());
      const page = await context.newPage();
      await daemon.open(page, sid);
      const read = await previewsRead(page, page.locator('body'), id, 'page');
      const picture = await columnsPictured(page, page.locator(`article[data-sheet-question="${id}"]`), join(config.out, 'c9-html-page.png'));
      return { ...read, picture };
    });
  } catch (error) {
    failure = error;
  } finally {
    let recording: unknown = null;
    if (cfg && s && sid !== '') {
      try {
        recordTranscript(s, sid, join(cfg.out, 'c9-html-transcript'));
      } catch (error) {
        recording = error;
      }
    }
    const failed: string[] = [];
    for (const { what, run } of releases.reverse()) {
      try {
        await run();
      } catch (error) {
        failed.push(`${what}: ${String(error)}`);
      }
    }
    const verdict = guard && verdictOf(guard);
    log('c9-html/teardown', { ok: failed.length === 0 && recording === null && !verdict, failed, recording: recording === null ? null : String(recording), ...(verdict && { verdict: String(verdict) }), ...(guard && guardRecord(guard)) });
    if (failure === null && verdict) failure = verdict;
    if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    if (failure === null && recording !== null) failure = recording;
  }
  if (failure !== null) throw failure;
});

// The question sheet's C9, Track V's live scene (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M8 and E16), in
// a scratch, a terminal and an app of its own, so it rests on nothing above. Before its first paid request it reads the
// terminal's engine's build (SHEET_LIVE_CLAUDE) and the loaded plugin's VIDEO_ROUTE_BUILDS, and stops, having spent
// nothing, where the build is not on it; then it writes the question's files into the folder the session is launched in
// (e2e/support/sheet-live-c9.ts's videoSetup, which test/support/sheet-live-c9.test.ts runs in the unit gate). The
// session asks Acceptance 21's one question: a picture and a recording placed in its context, a second recording not
// placed, two HTML previews and a Markdown one. The app's side sheet and then a page paired to the same scratch machine
// read it by the same steps, in the acceptance's order (placedRead, then previewsRead); then a second turn asks for a
// recording outside the session's folder and a text under a video's name, each refused, with nothing of either under the
// sheet's directory. Its evidence is SHEET_LIVE_OUT's steps.jsonl (each step, the guard's spend and its record of each
// request, the engine's build beside the plugin's commit), a picture of each surface, the record and the transcript.
if (C9 === 'video') test('[c9-video] the question sheet live: a terminal session asks one question with a picture and a recording placed in its context, a recording not placed and two HTML previews, read in the app and on the page; a recording outside its folder and a text under a video’s name are refused (C9: L1, Acceptance 21)', async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  const releases: { what: string; run: () => unknown }[] = [];
  const own = (what: string, run: () => unknown) => releases.push({ what, run });
  let failure: unknown = null;
  let cfg: LiveConfig | null = null;
  let s: Scratch | null = null;
  let guard: ModelStub | null = null;
  let sid = '';
  const log = (step: string, evidence: Record<string, unknown>) => cfg && appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, ...evidence, ...(guard && { spentUsd: Number(guard.spentUsd().toFixed(5)) }) })}\n`);
  try {
    cfg = liveConfig();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    const given = { doperpowers: commitOf(config.doperpowers), capUsd: config.capUsd, model: config.model, admissionLoad: loadavg().map((n) => n.toFixed(2)) };
    const started = (guard = await liveGuard(config.gateway.ANTHROPIC_BASE_URL!, config.capUsd));
    own('the guard', async () => {
      await started.finish(SETTLE_MS); // what is in flight booked before the verdict and the spend are written
      await started.close();
    });
    const root = scratchRoot();
    own('the scratch root', () => removeScratch(root, config.keep));
    const scratch = (s = writeScratch(guarded(config, started), root));
    // before its first request: the engine's build on the plugin's list (else stopped, nothing spent), the plugin's
    // commit, what it was given; then the question's files where the session is launched, the refused ones beside
    let setup: VideoSetup;
    try {
      setup = videoSetup({ engine: config.claude, plugin: scratch.plugin, work: scratch.work, outsideDir: join(root, 'outside'), tool: SHEET_TOOL });
    } catch (error) {
      log('c9-video/given', { ok: false, ...given, notRun: String(error) });
      throw error;
    }
    console.log(`[sheet-live c9-video] plugin ${given.doperpowers}, engine ${setup.build} (the plugin's VIDEO_ROUTE_BUILDS: ${setup.builds.join(', ')}), cap US$${given.capUsd}`);
    log('c9-video/given', { ok: true, ...given, engine: setup.build, videoRouteBuilds: setup.builds });
    withBroadRead(join(scratch.config, 'settings.json')); // the scratch's own: a recording outside is the plugin's to refuse, not the permission's ask
    const terminals = new Terminals(config, scratch);
    own('the terminals', () => terminals.closeAll());
    const surface = spawnSurface(config, scratch);
    own('the stand-in surface', () => stopSurface(surface));
    await surfaceRegistered(scratch);
    const step = async (name: string, body: () => Promise<Record<string, unknown>>) => {
      try {
        log(`c9-video/${name}`, { ok: true, ...(await test.step(name, body)) });
      } catch (error) {
        log(`c9-video/${name}`, { ok: false, error: String(error).slice(0, 4_000) });
        writeFileSync(join(config.out, `c9-video-${name}-FAILED-pane.txt`), terminals.pane('c9v'));
        if (sid !== '' && hasRecord(scratch, sid)) keepRecord(scratch, sid, join(config.out, `c9-video-${name}-FAILED-record`));
        throw error;
      }
    };
    // a request the guard refused, or its halt, stops the scene at once, naming it (the teardown checks once more)
    const result = (what: string, settled: (call: ReturnType<typeof sheetCalls>[number]) => boolean) =>
      until(what, 240_000, () => {
        guardClean(started);
        return sheetCalls(transcriptRows(scratch, sid)).find((c) => c.result !== null && settled(c)) ?? null;
      }, () => terminals.pane('c9v'));

    let maws: MawsLaunch | null = null;
    let id = '';
    let first = '';
    await step('asked', async () => {
      // its pictures go to the owner: the machine's name an invented one, not the runner's
      const launched = await launchMaws({ env: { CLAUDE_CONFIG_DIR: scratch.config, SMINOS_HOME: scratch.sminosHome, MAWS_SMINOS_CLI: scratch.sminos, MAWS_MACHINE_NAME: 'studio' } });
      own('the app', () => launched.cleanup());
      maws = launched;
      await asTheRigDraws(launched);
      ({ sid } = await terminals.open('c9v'));
      await terminals.say('c9v', setup.ask);
      const call = await result('the call', () => true);
      await idle(scratch, sid);
      guardClean(started);
      first = call.id;
      const question = recordState(scratch, sid).questions.find((q) => q.callId === call.id) as LiveQuestion | undefined;
      expect(question, `the call added a question (its result: ${call.result})`).toBeDefined();
      id = question!.id;
      const shape = liveVideoShape(question!);
      keepRecord(scratch, sid, join(config.out, 'c9-video-record'));
      expect(shape.ok, `the picture and the recording placed, the other recording listed, each the file written, and the previews as given: ${JSON.stringify(shape.shape)}`).toBe(true);
      return { result: call.result, question: id, shape: shape.shape };
    });

    await step('app', async () => {
      const page = maws!.page;
      await closeNotices(page);
      await openLookSession(page, await appIdOf(page, sid));
      const row = sheetRows(page).last();
      await expect(row, 'the call’s row').toBeVisible({ timeout: 15_000 });
      await row.getByRole('button', { name: SHEET_ROW.openName(id), exact: true }).click();
      await expect(cardOf(page, id), `the side sheet at ${id}`).toBeFocused({ timeout: 10_000 });
      const files = await placedRead(sheetTool(page), id);
      const previews = await previewsRead(page, sheetTool(page), id, 'app');
      const picture = await columnsPictured(page, cardOf(page, id), join(config.out, 'c9-video-app.png'));
      expect(maws!.consoleErrors(), 'no console errors in the app').toEqual([]);
      return { files, previews, picture };
    });

    await step('page', async () => {
      const daemon = await pageDaemon(scratch, own);
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      own('the page’s browser context', () => context.close());
      const page = await context.newPage();
      await daemon.open(page, sid);
      const files = await placedRead(page.locator('body'), id);
      const previews = await previewsRead(page, page.locator('body'), id, 'page');
      const picture = await columnsPictured(page, page.locator(`article[data-sheet-question="${id}"]`), join(config.out, 'c9-video-page.png'));
      return { files, previews, picture };
    });

    await step('refused', async () => {
      const before = recordState(scratch, sid).questions;
      await terminals.say('c9v', setup.refuse);
      const call = await result('the second call', (c) => c.id !== first);
      await idle(scratch, sid);
      guardClean(started);
      const read = refusalsShape({ result: call.result, files: setup.files, outsideClause: setup.outsideClause, sheetDir: join(scratch.sminosHome, 'sheet'), before, after: recordState(scratch, sid).questions });
      keepRecord(scratch, sid, join(config.out, 'c9-video-record-refused'));
      expect(read.ok, `nothing done; the recording outside refused with the plugin's reason, the text under a video's name with its own; the record as it was; nothing of either under the sheet: ${JSON.stringify(read.shape)}`).toBe(true);
      return { result: call.result, ...(read.shape as Record<string, unknown>) };
    });
  } catch (error) {
    failure = error;
  } finally {
    let recording: unknown = null;
    if (cfg && s && sid !== '') {
      try {
        recordTranscript(s, sid, join(cfg.out, 'c9-video-transcript'));
      } catch (error) {
        recording = error;
      }
    }
    const failed: string[] = [];
    for (const { what, run } of releases.reverse()) {
      try {
        await run();
      } catch (error) {
        failed.push(`${what}: ${String(error)}`);
      }
    }
    const verdict = guard && verdictOf(guard);
    log('c9-video/teardown', { ok: failed.length === 0 && recording === null && !verdict, failed, recording: recording === null ? null : String(recording), ...(verdict && { verdict: String(verdict) }), ...(guard && guardRecord(guard)) });
    if (failure === null && verdict) failure = verdict;
    if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    if (failure === null && recording !== null) failure = recording;
  }
  if (failure !== null) throw failure;
});

const invoke = (page: Page, name: string, input: unknown) => page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name, input] as const) as Promise<{ ok: boolean; value?: unknown; error?: { message: string } }>;

async function appIdOf(page: Page, sid: string): Promise<string> {
  let appId = '';
  await expect.poll(async () => {
    const list = await invoke(page, 'session.list', {});
    appId = (list.value as { sessions: { engineSessionId: string; appId: string }[] } | undefined)?.sessions.find((r) => r.engineSessionId === sid)?.appId ?? '';
    return appId;
  }, { timeout: 30_000, message: 'the session listed' }).not.toBe('');
  return appId;
}

async function holderOf(page: Page, appId: string): Promise<string | undefined> {
  const got = await invoke(page, 'session.get', { appSessionId: appId });
  return (got.value as { holder?: { kind: string } } | undefined)?.holder?.kind;
}

/** The prompt a row hangs from: up its parent chain, past the rows the engine writes between, to the nearest typed prompt. */
function promptOf(rows: TranscriptRow[], parent: string | null): string | null {
  const byUuid = new Map(rows.flatMap((row) => (row.uuid ? [[row.uuid, row] as const] : [])));
  for (let at = parent === null ? undefined : byUuid.get(parent); at; at = at.parentUuid ? byUuid.get(at.parentUuid) : undefined) {
    if (at.type === 'user' && at.promptSource === 'typed') return at.uuid ?? null;
    if (at.type === 'assistant') return null; // a turn of the model's stands between: not this prompt's context
  }
  return null;
}

/** The row line of question `id`, whichever call's row holds it (its cells joined as rowLines joins them), or ''. */
async function lineFor(page: Page, id: string): Promise<string> {
  for (const row of await sheetRows(page).all()) {
    const line = (await rowLines(row)).find((text) => text.startsWith(`${id} | `));
    if (line !== undefined) return line;
  }
  return '';
}

/** The side column's strip: its tabs' words and which is active. */
async function sideStrip(page: Page): Promise<{ tabs: string[]; active: string[] }> {
  const strip = page.locator('[data-region="panel"] [data-side-strip]');
  const tabs = await strip.locator('[role="tab"]').allTextContents();
  expect(tabs.some((tab) => tab.startsWith(SHEET_WORDS.tab)), 'no Sheet tab').toBe(false);
  return { tabs, active: await strip.locator('[role="tab"][aria-selected="true"]').allTextContents() };
}

/**
 * The `sheet put`s of this session waiting at the barrier in front of this launch's door: the barrier script's
 * processes for the session, descended from a process of this launch's profile (its mawsd).
 */
function heldPuts(userData: string, sid: string): number[] {
  const table = spawnSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).stdout.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3]! }] : [];
  });
  const byPid = new Map(table.map((p) => [p.pid, p]));
  const underProfile = (pid: number) => {
    for (let at = byPid.get(pid); at && at.pid > 1; at = byPid.get(at.ppid)) if (at.command.includes(userData)) return true;
    return false;
  };
  return table.filter((p) => p.command.includes(BARRIER) && p.command.includes(' sheet put ') && p.command.includes(`--session ${sid}`) && underProfile(p.pid)).map((p) => p.pid);
}

function versionOf(bin: string): string {
  return spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout.trim();
}

/** The engine the app pins (the version its compatibility table is tested at). */
function appEngine(): string {
  return spawnSync(process.execPath, ['-e', "process.stdout.write(require('fs').readFileSync(process.argv[1], 'utf8').match(/TESTED_ENGINE_VERSION = '([^']+)'/)[1])", join(REPO_ROOT, 'src/engine-host/engine-compat.ts')], { encoding: 'utf8' }).stdout;
}
