// The page's live run (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, M5, its Concrete Steps 1 to
// 12 and 14): the child's acceptance seen with a real terminal session, a real model and the real `sminos`, the page
// served by a private `mawsd` built from this checkout and driven in a browser. A driver, not a test of any group: this
// file is not a *.spec.ts, so the page's suite and the gate never collect it; its own config, live.config.ts, is the
// whole selection. It spends model calls (a few short turns of a small model), so it runs on demand only, on a Mac,
// under the load rule, with tmux and the model gateway's variables in its environment:
//
//   pnpm install && pnpm build
//   SHEET_LIVE_DOPERPOWERS=<a doperpowers checkout at C2's merge> SHEET_LIVE_OUT=<a new directory under /tmp> \
//   [SHEET_LIVE_CLAUDE=<the terminal's claude>] [SHEET_LIVE_MODEL=haiku] [SHEET_LIVE_PORT=47591] [SHEET_LIVE_UNTIL=<n>] \
//   [SHEET_LIVE_BUDGET=1.00] ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… \
//     pnpm --filter sheet-page exec playwright test --config live.config.ts
//
// Each step asserts what the record, the transcript, the terminal's screen and the page show, and leaves under
// SHEET_LIVE_OUT one picture (`<n>-<what>.png`), the terminal's pane as text, and a line of steps.jsonl with its
// evidence and the spend so far. SHEET_LIVE_UNTIL ends the run after that step. The run stops before a model step
// once the spend has passed 85% of SHEET_LIVE_BUDGET. Everything it started is stopped at its end and its scratch
// removed, whatever happened.
import { appendFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { SHEET_WORDS } from '../../../src/renderer/src/sheet/copy';
import { PAIRING } from '../src/copy';
import {
  BARRIER, Daemon, envelopes, hasRecord, idle, inboxBytes, inboxLines, liveConfig, messagesAfter, NO_SURFACE, presences, README, recordState, removeScratch, ROOT, sheetCalls, sminos, surfaces,
  Terminals, transcriptRows, until, uploadsOf, usageOf, writeScratch, type LiveConfig, type Scratch,
} from './live';
import { observe } from './observe';

const TURN_MS = 300_000; // one model turn under a loaded machine
// What the agent is told once, so its reply to a delivery can be matched (C2's live check's preface)
const REPEAT = 'When answers from the human’s question sheet reach you later, reply by repeating each one: its question id, the option picked, and the human’s text word for word, and name every question dismissed. Do not read any file an answer points to. ';
// the plan's step 3, with the reference named as the tool's field: a small model otherwise picks another file
const ASK_EIGHT =
  'Put eight questions to me on your sheet in one call, about this project: one that references README.md (README.md in its references), one with three options and a recommendation, and six more of your own, each with two options. Then keep working: list this directory.';
const REWRITE = (id: string, question: string) =>
  `Call the tool ${'mcp__sminos__AskUserQuestion'} exactly once, with exactly this JSON as its input: ${JSON.stringify({ ask: [{ id, question, options: [{ label: 'Weekdays only' }, { label: 'Every day' }] }] })} . Then reply with only the first line of the tool's result.`;
const ASK_LATE = `Call the tool mcp__sminos__AskUserQuestion exactly once, with exactly this JSON as its input: ${JSON.stringify({ ask: [{ question: 'Should the importer skip a route whose CSV is empty?', options: [{ label: 'Skip it' }, { label: 'Fail loudly' }] }] })} . Then reply with only the result of the tool, word for word.`;
const TYPED = { comment: 'The middle one, but only from spring.', second: 'Keep the North Quay stop.', third: 'Start with route R1.', draft: 'Only on weekdays, as the harbour office does it.', stale: 'Weekdays, please.', page: 'From the page.', queued: 'Queued from the page.', again: 'Answered again from the page.' };

// What a small model's tokens cost, per million, by the model the transcript names (input, output, cache write, cache read)
const PRICES: [RegExp, [number, number, number, number]][] = [
  [/haiku-4-5/, [1, 5, 1.25, 0.1]],
  [/haiku-5-5/, [0.1, 0.5, 0.125, 0.01]],
];
function spendOf(s: Scratch): { models: string[]; usd: number | null; usage: ReturnType<typeof usageOf>['usage'] } {
  const { models, usage } = usageOf(s);
  const price = models.length === 1 ? PRICES.find(([match]) => match.test(models[0]!))?.[1] : undefined;
  if (models.length === 0) return { models, usd: 0, usage };
  if (price === undefined) return { models, usd: null, usage };
  const usd = (usage.input_tokens * price[0] + usage.output_tokens * price[1] + usage.cache_creation_input_tokens * price[2] + usage.cache_read_input_tokens * price[3]) / 1e6;
  return { models, usd, usage };
}

const cards = (page: Page) => page.locator('[data-sheet-question]');
const card = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const foot = (page: Page) => page.locator('[data-sheet-foot]');
const mark = (page: Page) => page.evaluate(() => void ((globalThis as { __loaded?: number }).__loaded = 1));
const notReloaded = async (page: Page) => expect(await page.evaluate(() => (globalThis as { __loaded?: number }).__loaded), 'no reload').toBe(1);
const pickName = (q: { options?: { label: string }[] }, n: number) => q.options![n]!.label;

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('the page live: a terminal session asks on its sheet and is answered on the page (C4, M5: A.a to A.i)', async ({ browser }) => {
  test.setTimeout(60 * 60_000);
  const releases: { what: string; run: () => unknown }[] = [];
  const own = (what: string, run: () => unknown) => releases.push({ what, run });
  let failure: unknown = null;
  let cfg: LiveConfig | null = null;
  let s: Scratch | null = null;
  const admissionLoad = loadavg().map((n) => n.toFixed(2));
  try {
    cfg = liveConfig();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    const scratch = (s = writeScratch(config));
    own('the scratch', () => removeScratch(scratch));
    const budget = Number(process.env.SHEET_LIVE_BUDGET ?? 1);
    const daemon = new Daemon(config, scratch);
    own('the daemon', () => daemon.stop());
    const terminals = new Terminals(config, scratch);
    own('the terminals', () => terminals.closeAll());
    const origin = `http://sheet.localhost:${config.port}`;
    let pane = 'main';
    let sid = '';
    const spend = () => spendOf(scratch);
    const log = (step: string, evidence: Record<string, unknown>) => appendFileSync(join(config.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, load: loadavg().map((n) => n.toFixed(2)), spend: spend().usd, ...evidence })}\n`);
    // a step's picture is what the owner looks at: a step without it fails
    const picture = async (page: Page, name: string) => void (await page.screenshot({ path: join(config.out, `${name}.png`), animations: 'disabled', caret: 'hide' }));
    const keepPane = (name: string) => writeFileSync(join(config.out, `${name}-pane.txt`), terminals.pane(pane));
    let shown: Page | null = null; // the person's tab, pictured on a failure
    const step = async (n: number, name: string, body: () => Promise<Record<string, unknown>>, { model = false } = {}) => {
      if (n > config.until) return false;
      if (model) {
        const { usd } = spend();
        if (usd === null) throw new Error(`the spend cannot be priced: ${JSON.stringify(spend())}`);
        if (usd > budget * 0.85) throw new Error(`stopped before step ${n}: the spend, US$${usd.toFixed(4)}, is past 85% of the budget`);
      }
      const label = `${n}-${name}`;
      try {
        log(label, { ok: true, ...(await test.step(label, body)) });
      } catch (error) {
        log(label, { ok: false, error: String(error).slice(0, 4_000) });
        // the evidence of a step already failed is each taken as it can be: none stands in the way of the verdict
        const page = shown;
        for (const keep of [() => page && picture(page, `${label}-FAILED`), () => keepPane(`${label}-FAILED`), () => writeFileSync(join(config.out, `${label}-FAILED-mawsd.log`), daemon.log().slice(-20_000))]) await Promise.resolve().then(keep).catch(() => undefined);
        throw error;
      }
      return true;
    };
    log('0-admission', { admissionLoad });
    const rows = () => transcriptRows(scratch, sid);
    const state = () => recordState(scratch, sid);
    type Call = ReturnType<typeof sheetCalls>[number];
    const callAfter = (count: number, what: string, match: (call: Call) => boolean) => until(what, TURN_MS, () => sheetCalls(rows()).slice(count).find((c) => c.result !== null && match(c)), () => terminals.pane(pane));

    // ---- 1. the setup: D, the plan's daemon, under the switch on the run's own port --------------------------------
    await step(1, 'daemon', async () => {
      await daemon.start();
      const status = await daemon.status();
      return { sheetPage: status?.sheetPage, pid: daemon.pid };
    });

    // ---- 2. the registration, before anything is read off the page (A.f) -------------------------------------------
    await step(2, 'surfaces', async () => {
      const listed = await until('the page’s registration alive', 30_000, () => {
        const got = surfaces(scratch);
        return got.length === 1 && got[0]!.alive ? got : null;
      }, () => JSON.stringify(surfaces(scratch)));
      expect(listed[0], 'one surface, the page: its address, reach local, alive').toMatchObject({ url: origin, reach: 'local', alive: true });
      const text = sminos(scratch, ['sheet', 'surfaces']).stdout;
      writeFileSync(join(config.out, '2-surfaces.txt'), text);
      return { surfaces: listed, text };
    });
    if (config.until <= 2) return;

    // ---- 3. eight questions in one call; the result's first line; the terminal's line with the link (A.h) ---------
    let eight: Call | null = null;
    let ids: string[] = [];
    await step(3, 'asked', async () => {
      ({ sid } = await terminals.open(pane));
      await terminals.say(pane, REPEAT + ASK_EIGHT);
      eight = await callAfter(0, 'the call of eight', (c) => (c.input.ask?.length ?? 0) === 8);
      expect(hasRecord(scratch, sid), 'the session’s record').toBe(true);
      const [first, ...rest] = eight.result!.split('\n');
      expect(first, 'the result’s first line').toBe('Added q1, q2, q3, q4, q5, q6, q7, q8.');
      expect(rest.join('\n'), 'the result lists nothing else of the sheet').not.toMatch(/\bq\d+\b/);
      ids = state().questions.map((q) => q.id);
      expect(ids).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8']);
      const line = `8 open questions · ${origin}/s/${sid}`;
      await until('the terminal’s line with the link', 60_000, () => terminals.pane(pane).includes(line), () => terminals.pane(pane));
      await idle(scratch, sid);
      keepPane('3-asked');
      return { session: sid, result: eight.result, line };
    }, { model: true });
    const question = (id: string) => state().questions.find((q) => q.id === id)!;
    const referencing = () => state().questions.find((q) => (q.references ?? []).some((r) => r.path.endsWith('README.md')))?.id;
    const threeWay = () => state().questions.find((q) => (q.options?.length ?? 0) === 3)?.id;

    // ---- 4. the link, unpaired: the pairing screen (A.a); paired: eight cards; the reference as captured; / (A.b) --
    const person: BrowserContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    own('the person’s browser', () => person.close());
    const said: string[] = [];
    const page = (shown = await person.newPage());
    page.on('console', (message) => void said.push(message.text()));
    await step(4, 'paired', async () => {
      await page.goto(`${origin}/s/${sid}`);
      await expect(page.getByRole('heading', { name: PAIRING.heading })).toBeVisible({ timeout: 20_000 });
      await picture(page, '4a-pairing');
      const paired = await daemon.cli('sheet', 'pair');
      expect(paired.code, paired.err).toBe(0);
      await page.getByLabel(PAIRING.type).fill(paired.out.split('\n')[0]!);
      await page.getByRole('button', { name: PAIRING.pair, exact: true }).click();
      await expect(cards(page)).toHaveCount(8, { timeout: 30_000 });
      const ref = referencing();
      expect(ref, 'a question references README.md').toBeDefined();
      expect(threeWay(), 'a question has three options').toBeDefined();
      const reference = card(page, ref!).locator('[data-sheet-reference] button[aria-expanded]').first();
      if ((await reference.getAttribute('aria-expanded')) !== 'true') await reference.click();
      await expect(card(page, ref!).locator('[data-reference-body="text"]'), 'README.md as captured').toContainText('Imports the ferry timetable', { timeout: 15_000 });
      await card(page, ref!).scrollIntoViewIfNeeded();
      await picture(page, '4b-eight-cards');
      writeFileSync(join(scratch.work, 'README.md'), `${README}\nEdited after the question was asked.\n`);
      const overview = await person.newPage();
      await overview.goto(`${origin}/`);
      await expect(overview.getByRole('list', { name: SHEET_WORDS.overview.running }).locator(`[data-sheet-session="${sid}"]`), 'the overview lists the session, running').toBeVisible({ timeout: 30_000 });
      await picture(overview, '4c-overview');
      await overview.close();
      // the card the page opens at, through the outline, shows the focus outline (C3b's, X5 as built)
      await page.getByRole('banner').getByRole('button', { name: 'Show questions' }).click();
      await page.locator('[data-outline-line="q6"]').click();
      await expect(card(page, 'q6')).toBeFocused();
      await expect(card(page, 'q6')).toHaveAttribute('data-focus-ring', '');
      expect(await page.locator('[data-outline-line][aria-current="true"]').evaluateAll((all) => all.map((e) => e.getAttribute('data-outline-line'))), 'one row reads as chosen').toEqual(['q6']);
      await page.mouse.move(900, 22); // the pointer off the panel, onto the bar's empty middle: the picture shows what the choice left
      await picture(page, '4d-focus-outline');
      await page.getByRole('banner').getByRole('button', { name: 'Hide questions' }).click();
      await mark(page);
      return { cards: await cards(page).evaluateAll((all) => all.map((element) => element.getAttribute('data-sheet-question'))), referencing: ref, browsers: (await daemon.cli('sheet', 'browsers')).out };
    });

    // ---- 5. three answered, one a pick with a typed comment, one Send; the agent quotes them; five cards remain ----
    let answered: string[] = [];
    await step(5, 'one-send', async () => {
      const pick = threeWay()!;
      const others = ids.filter((id) => id !== pick && id !== referencing()).slice(0, 2);
      // in the sheet's order, the order a Send writes its lines in, wherever the model put the three-option question
      const order = await cards(page).evaluateAll((all) => all.map((element) => element.getAttribute('data-sheet-question')!));
      answered = order.filter((id) => id === pick || others.includes(id));
      const typed = new Map([[pick, TYPED.comment], [others[0]!, TYPED.second], [others[1]!, TYPED.third]]);
      await card(page, pick).getByRole('radio', { name: pickName(question(pick), 1), exact: true }).click();
      for (const [id, text] of typed) await card(page, id).getByLabel(SHEET_WORDS.answerName(id)).fill(text);
      const before = inboxLines(scratch, sid).length;
      await foot(page).getByRole('button', { name: SHEET_WORDS.send(3), exact: true }).click();
      const lines = await until('the Send’s three lines', 30_000, () => {
        const added = inboxLines(scratch, sid).slice(before);
        return added.length >= 3 ? added : null;
      });
      expect(lines.map((l) => [l.kind, l.id, l.by]), 'three page lines').toEqual(answered.map((id) => ['answer', id, 'page']));
      expect(new Set(lines.map((l) => l.batch)).size, 'one batch: one call of the door').toBe(1);
      expect(lines.find((l) => l.id === pick), 'the pick and its comment in one line').toMatchObject({ picks: [pickName(question(pick), 1)], text: TYPED.comment });
      await until('the three delivered', TURN_MS, () => answered.every((id) => state().closed[id]?.deliveredAt !== undefined), () => terminals.pane(pane));
      await idle(scratch, sid);
      const keys = lines.map((l) => String(l.key));
      const carrying = envelopes(rows()).filter((e) => e.blocks.some((b) => b.keys.some((k) => keys.includes(k))));
      expect(carrying, 'one envelope carries the Send').toHaveLength(1);
      const delivered = carrying[0]!.blocks.flatMap((b) => b.answered).find((a) => a.id === pick);
      expect(delivered, 'the pick reached the agent: the delivery names the second option, with the comment').toMatchObject({ picks: [2], text: TYPED.comment });
      const quoting = messagesAfter(rows(), carrying[0]!.index).filter((m) => [...typed.values()].every((text) => m.includes(text)));
      expect(quoting.length, 'the agent quotes the three together, the comment with them').toBeGreaterThanOrEqual(1);
      await expect(cards(page), 'five cards remain').toHaveCount(5, { timeout: 30_000 });
      await notReloaded(page);
      // the sheet changed: the reference reads changed since asked, and still shows the captured text (Acceptance 1)
      const ref = referencing()!;
      await expect(card(page, ref).getByText(SHEET_WORDS.changed), 'Changed since asked').toBeVisible({ timeout: 30_000 });
      await expect(card(page, ref).locator('[data-reference-body="text"]')).toContainText('Imports the ferry timetable');
      await expect(card(page, ref).locator('[data-reference-body="text"]')).not.toContainText('Edited after');
      await picture(page, '5-one-send');
      keepPane('5-one-send');
      return { answered, keys, envelope: carrying[0]!.kind, reply: quoting[0]!.slice(0, 1_500) };
    }, { model: true });

    // ---- 6. a draft, the question rewritten under it: Updated, the draft kept, after a reload too ------------------
    let rewritten = '';
    await step(6, 'updated', async () => {
      rewritten = ids.find((id) => !answered.includes(id) && id !== referencing())!;
      await card(page, rewritten).getByLabel(SHEET_WORDS.answerName(rewritten)).fill(TYPED.draft);
      const count = sheetCalls(rows()).length;
      await terminals.say(pane, REWRITE(rewritten, 'Which days should the winter timetable cover, now that the Isle Pier ferry runs at weekends?'));
      const call = await callAfter(count, 'the rewrite', (c) => (c.input.ask ?? []).some((e) => e.id === rewritten));
      expect(call.result, 'revised').toMatch(new RegExp(`^Revised ${rewritten}\\b`));
      await idle(scratch, sid);
      const draft = card(page, rewritten).getByLabel(SHEET_WORDS.answerName(rewritten));
      await expect(card(page, rewritten).getByText(SHEET_WORDS.updated, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(draft).toHaveValue(TYPED.draft);
      await card(page, rewritten).scrollIntoViewIfNeeded();
      await picture(page, '6a-updated');
      await page.reload();
      await expect(card(page, rewritten).getByText(SHEET_WORDS.updated, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(card(page, rewritten).getByLabel(SHEET_WORDS.answerName(rewritten))).toHaveValue(TYPED.draft);
      await card(page, rewritten).scrollIntoViewIfNeeded();
      await picture(page, '6b-updated-reloaded');
      await mark(page);
      return { question: rewritten, result: call.result, revision: question(rewritten).revision };
    }, { model: true });

    // ---- 7. one dismissed: no turn starts; the agent is told with its next delivery (checked at step 9) ------------
    let dismissed = '';
    await step(7, 'dismissed', async () => {
      dismissed = ids.find((id) => !answered.includes(id) && id !== rewritten && id !== referencing())!;
      const rowsBefore = rows().length;
      await card(page, dismissed).getByRole('button', { name: SHEET_WORDS.dismiss, exact: true }).click();
      await until('the dismissal applied', 30_000, () => state().closed[dismissed]?.how === 'dismissed', () => JSON.stringify(inboxLines(scratch, sid).slice(-2)));
      await page.waitForTimeout(15_000);
      const turns = rows().slice(rowsBefore).filter((row) => row.type === 'assistant');
      expect(turns, 'no turn started').toEqual([]);
      await expect(card(page, dismissed)).toHaveCount(0, { timeout: 15_000 });
      await picture(page, '7-dismissed');
      return { question: dismissed, closed: state().closed[dismissed] };
    });

    // ---- 8. the strangers, while the daemon is known to answer (A.e) ------------------------------------------------
    await step(8, 'strangers', () => strangers({ daemon, scratch, sid, origin, port: config.port, person, own, picture }));

    // ---- 9. behind the barrier: a stale answer gets its draft back; a page Send and the command, one applied (A.i) --
    const barrier = join(scratch.root, 'barrier');
    await step(9, 'barrier', async () => {
      await daemon.stop();
      await expect(page.locator('[data-sheet-band]'), 'the band while the daemon is away').toBeVisible({ timeout: 30_000 });
      await daemon.start({ MAWS_SMINOS_CLI: BARRIER, SMINOS_REAL: scratch.sminos, SMINOS_BARRIER: barrier });
      await expect(page.locator('[data-sheet-band]'), 'the open tab returns by itself').toHaveCount(0, { timeout: 60_000 });
      await notReloaded(page);
      const open = () => state().questions.map((q) => q.id).filter((id) => id !== rewritten && id !== referencing());
      // a stale answer: sent, held, the question rewritten, released
      const staled = open()[0]!;
      await card(page, staled).getByLabel(SHEET_WORDS.answerName(staled)).fill(TYPED.stale);
      const put = page.waitForRequest((r) => r.url().endsWith('/put'));
      await foot(page).getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
      await put;
      await page.waitForTimeout(1_000);
      const count = sheetCalls(rows()).length;
      const inboxBefore = inboxLines(scratch, sid).length;
      await terminals.say(pane, REWRITE(staled, 'Which days should the summer timetable cover?'));
      await callAfter(count, 'the second rewrite', (c) => (c.input.ask ?? []).some((e) => e.id === staled));
      await idle(scratch, sid);
      // the dismissal of step 7 went to the agent with this delivery, the prompt's added context
      const told = envelopes(rows()).filter((e) => e.blocks.some((b) => b.dismissed.includes(dismissed)));
      expect(told.length, `${dismissed}'s dismissal delivered with the next delivery`).toBeGreaterThanOrEqual(1);
      expect(inboxLines(scratch, sid).length, 'the held Send appended nothing').toBe(inboxBefore);
      await picture(page, '9a-held');
      writeFileSync(barrier, '');
      await expect(card(page, staled).getByText(SHEET_WORDS.stale), 'the card says the question changed').toBeVisible({ timeout: 30_000 });
      await expect(card(page, staled).getByText('Which days should the summer timetable cover?'), 'the card shows the question as rewritten').toBeVisible();
      await expect(card(page, staled).getByLabel(SHEET_WORDS.answerName(staled)), 'the draft is back').toHaveValue(TYPED.stale);
      await card(page, staled).scrollIntoViewIfNeeded();
      await picture(page, '9b-stale');
      rmSync(barrier);
      // two surfaces: the page's Send held, the command's answer applied, the page's released
      const raced = open().find((id) => id !== staled)!;
      await card(page, raced).getByLabel(SHEET_WORDS.answerName(raced)).fill(TYPED.page);
      const second = page.waitForRequest((r) => r.url().endsWith('/put'));
      await foot(page).getByRole('button', { name: /^Send/ }).click();
      await second;
      await page.waitForTimeout(1_000);
      const cli = sminos(scratch, ['sheet', 'answer', '--session', sid, raced, '--text', 'second']);
      expect(cli.status, cli.stderr).toBe(0);
      const cliKey = String(((JSON.parse(cli.stdout) as { results?: { key?: string }[] }).results ?? [])[0]?.key);
      writeFileSync(barrier, '');
      await until(`${raced} closed by the command`, 30_000, () => state().closed[raced]?.key === cliKey, () => JSON.stringify(state().closed[raced]));
      const note = page.locator('[data-sheet-session]').getByText(SHEET_WORDS.notes.answered(raced));
      await expect(note, 'the page reads that it was already answered').toBeVisible({ timeout: 30_000 });
      await note.scrollIntoViewIfNeeded();
      await picture(page, '9c-already-answered');
      await idle(scratch, sid);
      keepPane('9-barrier');
      return { staled, raced, cliKey, verdicts: state().verdicts, told: told.map((e) => e.kind) };
    }, { model: true });

    // ---- 10. the terminal closed: stopped, apart; queued, taken back, queued again; resumed: delivered, with its age -
    let late = '';
    await step(10, 'stopped', async () => {
      terminals.close(pane);
      await until('the session’s engine gone', 30_000, () => presences(scratch).every((p) => p.sid !== sid));
      const overview = await person.newPage();
      await overview.goto(`${origin}/`);
      await expect(overview.getByRole('list', { name: SHEET_WORDS.overview.stopped }).locator(`[data-sheet-session="${sid}"]`), 'listed apart, as stopped').toBeVisible({ timeout: 60_000 });
      await picture(overview, '10a-overview-stopped');
      await overview.close();
      await page.reload(); // deliberate: the bar's "stopped" is read from a fresh snapshot of the index
      await expect(page.getByRole('banner').getByText('stopped', { exact: true })).toBeVisible({ timeout: 30_000 });
      await mark(page); // the tab from here on is this load: steps 11 and 12 read that it was not reloaded again
      late = state().questions.map((q) => q.id).find((id) => id !== referencing() && (question(id).options?.length ?? 0) > 0) ?? state().questions[0]!.id;
      const send = async (text: string) => {
        await card(page, late).getByLabel(SHEET_WORDS.answerName(late)).fill(text);
        await foot(page).getByRole('button', { name: /^Send/ }).click();
        await expect(card(page, late).getByText(SHEET_WORDS.queuedStopped), 'queued, the session stopped').toBeVisible({ timeout: 30_000 });
      };
      const before = inboxLines(scratch, sid).length;
      await send(TYPED.queued);
      await card(page, late).scrollIntoViewIfNeeded();
      await picture(page, '10b-queued');
      await card(page, late).getByRole('button', { name: SHEET_WORDS.takeBack, exact: true }).click();
      await expect(card(page, late).getByText(SHEET_WORDS.queuedStopped)).toHaveCount(0, { timeout: 30_000 });
      await send(TYPED.again);
      const lines = inboxLines(scratch, sid).slice(before);
      expect(lines.map((l) => l.kind), 'answer, retract, answer').toEqual(['answer', 'retract', 'answer']);
      const sent = String(lines[2]!.key);
      pane = 'resumed';
      const resumed = await terminals.open(pane, ['--resume', sid]);
      expect(resumed.sid, 'the same session resumed').toBe(sid);
      await terminals.say(pane, 'Reply with only: ok.');
      await until(`${late}'s answer delivered`, TURN_MS, () => state().closed[late]?.deliveredAt !== undefined, () => terminals.pane(pane));
      await idle(scratch, sid);
      const carrying = envelopes(rows()).filter((e) => e.blocks.some((b) => b.keys.includes(sent)));
      expect(carrying.map((e) => e.kind), 'carried in the prompt’s added context').toEqual(['prompt.submit']);
      expect(carrying[0]!.text, 'marked with its age').toContain('while this session was stopped');
      expect(JSON.stringify(rows()).includes(String(lines[0]!.key)), 'the answer taken back appears nowhere').toBe(false);
      // the project's log: one question, one answered carrying the answer given, none written at the stop
      const src = `sheet:${sid}:${late}`;
      const logged = () => {
        const r = sminos(scratch, ['chat', '--host', '--json', '-n', '100000']);
        return (r.status === 0 ? r.stdout.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as { kind: string; src?: string; text?: unknown; closed?: unknown }) : []).filter((e) => e.src === src);
      };
      const events = await until('the answer in the project log', 60_000, () => {
        const got = logged();
        return got.some((e) => e.kind === 'answered') ? got : null;
      }, () => JSON.stringify(logged()));
      expect(events.filter((e) => e.kind === 'question'), 'one question event').toHaveLength(1);
      const answeredEvents = events.filter((e) => e.kind === 'answered');
      expect(answeredEvents, 'one answered event').toHaveLength(1);
      expect(String(answeredEvents[0]!.text), 'carrying the answer given').toContain(TYPED.again);
      expect(answeredEvents[0]!.closed, 'none written at the stop').toBeUndefined();
      await picture(page, '10c-resumed');
      keepPane('10-stopped');
      return { question: late, sent, envelope: carrying[0]!.text.slice(0, 600), events };
    }, { model: true });

    // ---- 11. D again, no barrier; one line of `mawsd sheet browsers` for each pairing this run made -----------------
    await step(11, 'browsers', async () => {
      await daemon.stop();
      await daemon.start();
      await expect(page.locator('[data-sheet-band]')).toHaveCount(0, { timeout: 60_000 });
      const listed = await daemon.cli('sheet', 'browsers');
      const json = JSON.parse((await daemon.cli('sheet', 'browsers', '--json')).out) as { browsers: unknown[] };
      expect(json.browsers, 'the person’s browser and the credential paired by curl').toHaveLength(2);
      await picture(page, '11-restarted');
      return { browsers: listed.out };
    });

    // ---- 12. stopped: the registration gone, a question with no surface; started: on the open tab; killed (A.f, A.g) -
    await step(12, 'stop-and-kill', async () => {
      const file = join(scratch.sminosHome, 'sheet', 'surfaces');
      await daemon.stop();
      await until('the registration removed', 10_000, () => surfaces(scratch).length === 0);
      const count = sheetCalls(rows()).length;
      await terminals.say(pane, ASK_LATE);
      const call = await callAfter(count, 'the question asked with no surface', (c) => (c.input.ask?.length ?? 0) === 1);
      expect(call.result!.trim().endsWith(NO_SURFACE), `the result ends with the sentence (${call.result})`).toBe(true);
      const asked = /^Added (q\d+)\./.exec(call.result!)?.[1];
      expect(asked).toBeDefined();
      await until('the terminal’s line: the page unreachable', 90_000, () => terminals.pane(pane).includes('the page is unreachable'), () => terminals.pane(pane));
      keepPane('12a-unreachable');
      await idle(scratch, sid);
      await picture(page, '12a-away');
      await daemon.start();
      await expect(card(page, asked!), 'the question on the open tab, with no reload').toBeVisible({ timeout: 60_000 });
      await notReloaded(page);
      await card(page, asked!).scrollIntoViewIfNeeded();
      await picture(page, '12b-returned');
      const registered = await until('the registration back', 30_000, () => surfaces(scratch).find((e) => e.alive));
      await daemon.kill();
      expect(existsSync(file) && surfaces(scratch).length, 'the file stands after a death').toBe(1);
      const atOnce = surfaces(scratch)[0]!;
      expect(atOnce.alive, 'not alive at once: its pid is gone').toBe(false);
      await page.waitForTimeout(31_000);
      const later = surfaces(scratch)[0]!;
      expect(later.alive, 'not alive after 30 s, by its age').toBe(false);
      return { result: call.result, asked, registered, atOnce, later, raw: sminos(scratch, ['sheet', 'surfaces']).stdout };
    }, { model: true });
    expect(said.filter((text) => /error/i.test(text) && !/ERR_CONNECTION_REFUSED|WebSocket connection to .* failed|Failed to load resource/.test(text)), 'no console errors on the person’s tab beyond the daemon’s absences').toEqual([]);
  } catch (error) {
    failure = error;
  } finally {
    const failed: string[] = [];
    if (cfg && s) {
      try {
        const final = spendOf(s);
        appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'spend', ...final })}\n`);
        console.log(`[sheet-live] spend: ${JSON.stringify(final)}`);
      } catch (error) {
        console.error('[sheet-live] spend', error);
      }
    }
    for (const { what, run } of releases.reverse()) {
      try {
        await run();
      } catch (error) {
        failed.push(`${what}: ${String(error)}`);
      }
    }
    if (cfg) appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'teardown', ok: failed.length === 0, failed })}\n`);
    if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
  }
  if (failure !== null) throw failure;
});

// Step 8, the strangers, while the daemon is known to answer (A.e): a credential paired by curl reads the session with
// 200; M1's and M3's refusing requests, sent as curl sends them; then the second origin's page, as the plan's command
// serves it, opened in the paired browser and judged from outside it (observe.ts): the status of each try on the wire,
// the browser's own word that the live connection's handshake was answered 403 with no frame sent, its word that the
// frame was refused, and the record's files after it. curl runs with -q and the scratch HOME: no curlrc of the account.
async function strangers({ daemon, scratch, sid, origin, port, person, own, picture }: { daemon: Daemon; scratch: Scratch; sid: string; origin: string; port: number; person: BrowserContext; own(what: string, run: () => unknown): void; picture(page: Page, name: string): Promise<void> }): Promise<Record<string, unknown>> {
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: scratch.home };
  const curl = (args: string[], full = false) => new Promise<string>((done) => execFile('curl', ['-q', '-s', ...(full ? [] : ['-i']), '--max-time', '10', ...args], { env }, (_, out) => done(full ? out : (out.split('\r\n')[0] ?? ''))));
  const P = ['--resolve', `sheet.localhost:${port}:127.0.0.1`];
  const O = ['-H', `Origin: ${origin}`];
  const code = async () => (await daemon.cli('sheet', 'pair')).out.split('\n')[0]!;
  const { credential } = JSON.parse(await curl([...P, '-X', 'POST', ...O, '-H', 'Content-Type: application/json', '-d', JSON.stringify({ code: await code() }), `${origin}/api/pair`], true)) as { credential: string };
  const A = ['-H', `Authorization: Bearer ${credential}`];
  const lines: Record<string, string> = {};
  lines.answers = await curl([...P, ...A, `${origin}/api/sheets/${sid}`]);
  expect(lines.answers, 'the daemon answers: what follows is refusal').toMatch(/^HTTP\/1\.1 200/);
  lines.hostAddress = await curl(['-H', `Host: 127.0.0.1:${port}`, `http://127.0.0.1:${port}/`]);
  lines.hostRebound = await curl(['-H', `Host: rebound.example:${port}`, `http://127.0.0.1:${port}/`]);
  lines.unpairNoCredential = await curl([...P, '-X', 'POST', ...O, `${origin}/api/unpair`]);
  lines.pairForeignOrigin = await curl([...P, '-X', 'POST', '-H', 'Origin: http://localhost:5173', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ code: await code() }), `${origin}/api/pair`]);
  lines.readNoCredential = await curl([...P, `${origin}/api/sheets/${sid}`]);
  lines.putForeignOrigin = await curl([...P, ...A, '-H', 'Origin: http://localhost:5173', '-X', 'POST', '-d', '{"lines":[]}', `${origin}/api/sheets/${sid}/put`]);
  expect(lines).toMatchObject({
    hostAddress: 'HTTP/1.1 421 Misdirected Request',
    hostRebound: 'HTTP/1.1 421 Misdirected Request',
    unpairNoCredential: 'HTTP/1.1 401 Unauthorized',
    pairForeignOrigin: 'HTTP/1.1 403 Forbidden',
    readNoCredential: 'HTTP/1.1 401 Unauthorized',
    putForeignOrigin: 'HTTP/1.1 403 Forbidden',
  });
  const inbox = inboxBytes(scratch, sid);
  const uploads = uploadsOf(scratch, sid);
  const command = spawn(process.execPath, [join(ROOT, 'apps/sheet-page/e2e/second-origin.mjs'), origin], { stdio: ['ignore', 'pipe', 'inherit'] });
  own('the second origin', () => command.kill('SIGTERM'));
  let printed = '';
  command.stdout.on('data', (chunk: Buffer) => void (printed += chunk.toString()));
  const address = await until('the second origin’s address', 10_000, () => printed.split('\n')[0]?.startsWith('http://sheet.localhost:') && printed.includes('\n') && printed.split('\n')[0]);
  const at = await person.newPage();
  const observed = await observe(at, origin);
  // with the session named, the stranger also tries the session's data (second-origin.mjs's `session` parameter)
  await at.goto(`${address}&session=${encodeURIComponent(sid)}`);
  await expect(at.locator('body[data-done="1"]')).toBeAttached({ timeout: 30_000 });
  const tries = await at.locator('[data-try]').allInnerTexts();
  expect(tries.filter((line) => !line.startsWith('frame:') && !line.includes('refused')), 'every line refused but the frame’s').toEqual([]);
  const sheet = `/api/sheets/${sid}`;
  await expect.poll(() => observed.wire.filter((e) => e.path === '/api/pair' || e.path === '/api/unpair' || e.path.startsWith(sheet)).map((e) => `${e.method} ${e.path.replace(sid, '<s>')} ${e.status}`).sort(), { timeout: 15_000 }).toEqual(
    ['GET /api/sheets/<s> 401', 'OPTIONS /api/sheets/<s> 405', 'POST /api/pair 403', 'POST /api/sheets/<s>/put 403', 'POST /api/sheets/<s>/uploads 403', 'POST /api/unpair 403'].sort(),
  );
  expect(observed.liveRefused(), `the live connection's handshake answered 403, by the browser's own word:\n${observed.said.join('\n')}`).toBe(true);
  expect(observed.frames, 'no frame sent on it').toEqual([]);
  expect(observed.frameRefused(), 'the frame refused, by the browser’s own word').toBe(true);
  await at.waitForTimeout(500);
  await picture(at, '8-strangers');
  await at.close();
  command.kill('SIGTERM');
  expect(inboxBytes(scratch, sid), 'the inbox as it was').toBe(inbox);
  expect(uploadsOf(scratch, sid), 'uploads as they were').toEqual(uploads);
  return { lines, tries, wire: observed.wire, said: observed.said.filter((text) => /\/live|frame-ancestors/.test(text)) };
}
