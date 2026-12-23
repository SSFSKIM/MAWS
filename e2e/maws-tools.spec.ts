// E1's `tools` group (docs/doperpowers/plans/2026-10-05-e1-tool-server.md, M5; P1 spec §9 E1, gates G1 to G7): the
// `maws` tool server end to end in the product app, replayed through C3's replay transport (MAWS_ENGINE_REPLAY=1). Three
// of M2's recordings, made live through MAWS's own host, replay as recorded (`pass3/p1-maws-send-file`, whose call the
// host now refuses since board ticket 848 retired the tool, `-ask-blocking`, `-ask-async`), and so does E0a's `p1-sdk-mcp-roundtrip`. The other cases replay copies derived from a recording:
// show_pane a checked-in copy of `pass3/p1-maws-show-pane` with its retired `deliverable` pane renamed `artifact`
// (`e2e/fixtures/derived/`, its provenance in its first row), the previews and notes cases an ask with its arguments
// rewritten (`askFixture`), and the document cases E2's `pass3/p1-maws-artifacts` with its calls made a document's
// (`asDocumentReplay`).
// The host's tool server runs for real against the replay: it answers the engine's handshake and calls, writes the X12
// records, holds a blocking ask until the sheet submits, sends an async ask's steer, and bridges `show_pane` to the
// renderer, which opens the pane and answers. The replay matches a `control_response` by request id and behaviour only
// and a `user` frame by type, so what the sheet submits is asserted on the journal's own rows, never on the model's
// recorded words. Every case seeds a scratch config home with one transcript per session so C4 indexes the scratch
// directory as a project (the sheet's repository list) and the sidebar shows the session; no engine runs.
// The M4b cases: a blocking ask is a question attention item (the Overview card, Needs attention) that goes at Submit, and an
// ask from a session not shown never switches the main view. UX wave U1b (O-17, M6): a waiting ask's form stands in its
// capsule's row, and the sheet opens only when the person opens it (the capsule's Open beside or Open, or its top row
// once answered, described View answers: the word cut, T98).
// P2-C3 (the P2 spec's Decision Log 34): a choice's previews beside its options and a note beside an answer, over the
// same recordings with the ask's arguments rewritten (`askFixture`, which says why the replay still holds).
// The question sheet's C7, the flip: no launch the spine builds is served `ask` (src/services/sessions/served-set.ts).
// Every replay above is the host's own launch (`session.launch` with no set: the full set, as every launch before the
// flip), so `ask`'s paths stay served and drawn here; the last case starts a new chat through the spine, served none.
// Runs under `pnpm e2e:tools` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list). MAWS_E1_SHOTS=1 also
// writes the replay's screenshots in both themes under docs/doperpowers/evidence/p1-e1/ (`e1-replay-<surface>-<theme>`).
import { addressed, localRef } from './support/address';
import { openSurface, sideColumn, sideTab, sideTabNames, surface, mainTabById } from './support/shell';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AskAnswer } from '@shared/maws/tools';
import { parseAskSteer } from '../src/shared/maws/ask';
import { MAWS_TOOL_NAMES, TOOL_ERRORS } from '../src/shared/maws/tools';
import { FULL_MAWS_TOOL_SET } from '../src/shared/maws/tool-set'; // the question sheet's C7
import { fixtureIdentity } from '../test/support/fixture-session-id'; // the question sheet's C7: the recorded first prompt
import { askWaitJournal, invoke, value } from './support/c7-replay';
import { asDocumentReplay } from './support/document-replay'; // P3-B (M7)
import { FIRST_CREATED_REVISION } from './support/design-systems'; // P3-D (the P3 spec's Decision Log 67)
import { REPO_ROOT } from './support/launch';
import {
  allowNext, askFixture, askRefusedJournal /* board ticket 420 */, clearToasts, fixtureRows, idle, mcpCalls, mcpResultOf, metaEvents, ofKind, PASS3, recordedCwd, recordEvents, replay, resultText, scene as sharedScene, shootThemes, show,
  unfoldWork, type Frame, type McpResult, type Scene,
  closeScene, launchScene, scratchProject, // the question sheet's C7
} from './support/maws-tools';
import { showView, sidebarOf, waitingRow } from './support/sidebar';

const SEND_FILE = `${PASS3}/p1-maws-send-file.jsonl`;
const ASK_BLOCKING = `${PASS3}/p1-maws-ask-blocking.jsonl`;
// Board ticket 420 (the tool-choice plan's M2): the blocking recording's call carries no `blocking`, which a live call
// must now say, so its cases replay it with the call's own arguments and `blocking: true` (askFixture), as its sitting
// asked; the derived asks below state it too
const ASK_BLOCKING_ARGS = { ...mcpCalls(fixtureRows(ASK_BLOCKING)).find((call) => call.name === 'ask')!.args, blocking: true };
const blockingAsk = (s: Scene) => askFixture(s.scratch.root, ASK_BLOCKING, ASK_BLOCKING_ARGS);
const ASK_ASYNC = `${PASS3}/p1-maws-ask-async.jsonl`;
const SHOW_PANE = 'e2e/fixtures/derived/p1-maws-show-pane-artifact.jsonl'; // derived, not recorded: pass3/p1-maws-show-pane with its retired `deliverable` pane renamed `artifact`, the pane the host serves now
const ROUNDTRIP = `${PASS3}/p1-sdk-mcp-roundtrip.jsonl`;

const SHOTS = process.env.MAWS_E1_SHOTS === '1' ? join(REPO_ROOT, 'docs/doperpowers/evidence/p1-e1') : null;

test.describe.configure({ timeout: 120_000 });

// ---- the scene (support/maws-tools.ts): a scratch project with an `assets` folder, the product app over the replay ----

const scene = (opts: { titles: string[]; repo?: string }, body: (s: Scene) => Promise<void>) => sharedScene({ ...opts, folders: ['assets'], label: 'e1-tools' }, body);

// `e1-replay-<surface>-<theme>.png` under docs/doperpowers/evidence/p1-e1/ when MAWS_E1_SHOTS=1.
async function shoot(s: Scene, surface: string, before?: () => Promise<void>): Promise<void> {
  if (SHOTS === null) return;
  await shootThemes(s.page, (theme) => join(SHOTS, `e1-replay-${surface}-${theme}.png`), before);
}

// ---- the Question sheet ---------------------------------------------------------------------------------------------

const sheetOf = (s: Scene) => s.panel.locator('[data-ask-sheet]');
const sectionOf = (sheet: Locator, questionId: string) => sheet.locator(`section[data-question-id="${questionId}"]`);
const capsuleOf = (s: Scene) => s.pane.locator('section.transcript-ask');
// UX wave U1b (Interfaces §D, "A waiting row"; M6): while its ask waits, the capsule's row holds the ask's form under its
// title line (the request card's in-place body: the sheet's own sections, drafts and Submit), and its button reads Open
// beside, which opens the sheet on the same form and draft. Nothing opens the sheet by itself.
// Two animation frames, taken once the row's form shows the ask (the check before each call): the ask store holds it
// by then, so a layout write made in the same handler or the microtask after it, as the open M6 removed was, is
// committed to the page by their end. It says nothing of work that runs later than that.
const settledFrames = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const formOf = (s: Scene) => capsuleOf(s).locator('.transcript-ask-form [data-hover-ask]');
async function openBeside(s: Scene, askId: string): Promise<Locator> {
  await capsuleOf(s).getByRole('button', { name: 'Open beside', exact: true }).click();
  const sheet = sheetOf(s);
  await expect(sheet).toHaveAttribute('data-ask-id', askId);
  return sheet;
}

type Box = { x: number; y: number; width: number; height: number };
const box = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;

// The folder the next native pick answers (main's e2e pick seam, read at each pick).
const setPick = (s: Scene, path: string) => s.maws.app.evaluate((_electron, dir) => void (process.env.MAWS_E2E_PICK_PATHS = dir), path);

// The answers the blocking fixture's ask got, read from the result the host wrote (the replay matches it by id alone).
async function answersWritten(s: Scene, id: string, requestId: string): Promise<AskAnswer[]> {
  let result: McpResult | null = null;
  await expect.poll(() => (result = mcpResultOf(s.journal(id), requestId)) !== null, { timeout: 20_000 }).toBe(true);
  const parsed = JSON.parse(resultText(result!)) as { status: string; askId: string; answers: AskAnswer[] };
  expect(parsed.status).toBe('answered');
  return parsed.answers;
}

// ---- G2: send_file, retired (board ticket 848) ----------------------------------------------------------------------

// The recording's send_file call reaches the app's host, which no longer serves the tool: it answers the sentence that
// teaches the path link and tells no delivery. The replay goes on with the engine's recorded result, which the host's
// answer does not change, so the row is not this case's; a record written before is drawn by library.spec.ts's upgrade
// case (e2e:library).
test('send_file, retired: the host answers the recorded call with the sentence that teaches the path link, and tells no delivery', async () => {
  await scene({ titles: ['E1 tools: send_file retired'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, SEND_FILE);
    await allowNext(s, id); // Write (seq 67)
    await allowNext(s, id); // mcp__maws__send_file (seq 99)
    let requestId: string | undefined;
    await expect.poll(() => (requestId = mcpCalls(s.journal(id)).find((c) => c.name === 'send_file')?.requestId) !== undefined, { timeout: 20_000 }).toBe(true);
    let result: McpResult | null = null;
    await expect.poll(() => (result = mcpResultOf(s.journal(id), requestId!)) !== null, { timeout: 20_000 }).toBe(true);
    expect(result!.isError).toBe(true);
    expect(resultText(result!)).toBe(TOOL_ERRORS.sendFileRetired);
    await idle(s, id);
    expect(ofKind(await s.events(id), 'maws.delivery.file')).toEqual([]);
    expect(existsSync(join(s.maws.userData, 'deliverables'))).toBe(false); // no X12 record
  });
});

// ---- G3 and the attention item: a blocking ask ----------------------------------------------------------------------

test('a blocking ask: the capsule waits with its form in its row, which holds every modality, no sheet opens, the attention item shows on the Overview card and under Needs attention, and Submit in the row answers it', async () => {
  await scene({ titles: ['E1 tools: blocking ask'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, blockingAsk(s));
    // P2-C Design §7 defaults lane-on panes to Report, and this case checks transcript follow mode. UX wave U2b: the
    // recording holds no message, so no to-human view is in force: the pane is the plain transcript, the switch that
    // would offer the full transcript is absent, and there is nothing to press.
    await expect(s.pane.locator('[data-view-switch]')).toHaveCount(0);
    await allowNext(s, id); // mcp__maws__ask (seq 129)

    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending');
    await expect(capsule.locator('.transcript-ask-title')).toHaveText('5 questions'); // the word cut (T93, T94): headed by its count
    await expect(capsule.locator('[data-ask-chip]')).toHaveText('Waiting for you');
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    expect(opened).toMatchObject({ blocking: true, questions: [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }, { id: 'q4' }, { id: 'q5' }] });
    await expect(capsule).toHaveAttribute('data-ask-id', opened!.askId);

    // UX wave U1b (O-17): the form stands in the capsule's row, one section per question with its modality's control, the
    // capsule's button reads Open beside, and no sheet opened by itself
    const form = formOf(s);
    await expect(form.locator('section[data-question-id]')).toHaveCount(5);
    await expect(sectionOf(form, 'q1').getByRole('radio')).toHaveCount(4); // Red, Green, Blue, Other…
    await expect(sectionOf(form, 'q2').getByRole('checkbox')).toHaveCount(4); // Mon, Tue, Wed, Other…
    await expect(sectionOf(form, 'q3').getByRole('textbox')).toBeVisible();
    await expect(sectionOf(form, 'q4').getByRole('button', { name: 'Choose folder…' })).toBeVisible();
    await expect(sectionOf(form, 'q5').getByRole('radio', { name: 'repo' })).toBeVisible(); // the scratch project
    await expect(capsule.getByRole('button', { name: 'Open beside', exact: true })).toBeVisible();
    await expect(sheetOf(s)).toHaveCount(0);
    await expect(capsule).toBeInViewport(); // follow mode keeps it in view (E11)
    await shoot(s, 'capsule-pending');

    // the attention item: under Needs attention, its row's mark the question's, and on the session's Overview card, compact, with its one button
    await showView(s.page, 'Attention');
    const questionRow = waitingRow(s.page, await addressed(s.page, id), 'Question');
    await expect(questionRow).toHaveCount(1);
    await expect.poll(async () => value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === id).map((item) => [item.kind, item.state, item.request.requestId]))
      .toEqual([['question', 'pending', opened!.requestId]]);
    await s.maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
    const overview = s.page.locator('[data-region="main"]').getByRole('dialog', { name: 'Overview' });
    const card = overview.getByRole('article').filter({ hasText: 'Questions from the agent' });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('5 questions');
    await expect(card.getByRole('button', { name: 'Answer…', exact: true })).toBeVisible(); // the word cut (C108)
    await shoot(s, 'attention');
    await s.page.keyboard.press('Escape');
    await expect(overview).toHaveCount(0);

    // every modality filled: a radio, checkboxes with Other, a typed text then skipped, the native folder pick, a
    // project picked then delegated
    await sectionOf(form, 'q1').getByRole('radio', { name: 'Blue' }).click();
    await sectionOf(form, 'q2').getByRole('checkbox', { name: 'Mon' }).click();
    await sectionOf(form, 'q2').getByRole('checkbox', { name: 'Wed' }).click();
    await sectionOf(form, 'q2').getByRole('checkbox', { name: 'Other…' }).click();
    await sectionOf(form, 'q2').getByRole('textbox').fill('Fri');
    await sectionOf(form, 'q3').getByRole('textbox').fill('A title I will not send');
    await sectionOf(form, 'q3').getByRole('button', { name: 'Skip' }).click();
    const assets = join(s.repo, 'assets');
    await setPick(s, assets);
    await sectionOf(form, 'q4').getByRole('button', { name: 'Choose folder…' }).click();
    await expect(sectionOf(form, 'q4').getByRole('list')).toHaveText(assets);
    await sectionOf(form, 'q5').getByRole('radio', { name: 'repo' }).click();
    await sectionOf(form, 'q5').getByRole('button', { name: 'Decide for me' }).click();
    await shoot(s, 'ask-form');
    await clearToasts(s.page);
    await form.getByRole('button', { name: 'Submit · 1 skipped' }).click();

    const text = (questionId: string) => opened!.questions.find((q) => q.id === questionId)!.question;
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([
      { id: 'q1', question: text('q1'), status: 'answered', value: ['Blue'] },
      { id: 'q2', question: text('q2'), status: 'answered', value: ['Mon', 'Wed'], otherText: 'Fri' },
      { id: 'q3', question: text('q3'), status: 'skipped' },
      { id: 'q4', question: text('q4'), status: 'answered', value: [assets] },
      { id: 'q5', question: text('q5'), status: 'decide_for_me' },
    ]);
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
    await expect(capsule.locator('[data-ask-chip]')).toHaveText('Answered');
    await expect(form, 'the form leaves the row with its request').toHaveCount(0);
    await expect(capsule.locator('[data-ask-answer]'), 'and the capsule reads its answer lines').toHaveCount(5);
    await expect(sheetOf(s)).toHaveCount(0);
    // the attention item went at Submit
    await expect(questionRow).toHaveCount(0);
    expect(value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === id && item.state === 'pending')).toEqual([]);
    await idle(s, id);
    await shoot(s, 'capsule-answered');

    // the answered capsule's top row opens the ask read-only from the capsule's own data (the word cut, T98: no View
    // answers button; the row is the press, described View answers)
    const answeredTop = capsule.locator('button.transcript-ask-top');
    await expect(answeredTop).toHaveAccessibleDescription('View answers');
    await answeredTop.click();
    const sheet = sheetOf(s);
    const readOnly = sheet.locator('[data-ask-readonly]');
    await expect(readOnly).toBeVisible();
    await expect(sectionOf(readOnly, 'q1')).toContainText('Blue');
    await expect(sectionOf(readOnly, 'q3')).toContainText('Skipped');
    await expect(sheet.getByRole('button', { name: /^Submit/ })).toHaveCount(0);
  });
});

// UX wave U1b, acceptance 8's first sentence (probe 9a; the architect's ruling of 2026-11-15 on it): a message sent from
// the composer while MAWS's blocking ask waits is a message, and waits as any message sent during a turn waits: the
// queue's row above the composer, by U4a's rules. It reaches the agent with the answer. The ask's form does not leave,
// keep less of its draft, or change. Over the engine's own frames (`askWaitJournal`, `uxwave/u1b-askwait-mcp-answer-r1`):
// the replay holds at the recorded message until the composer writes it, and at the ask's answer until the row's form
// submits; then the ask's result, and the message's replay and start (10 to 30 ms after it on the recording).
test('a message sent while a blocking ask waits: its queue row stands while the form keeps its draft; after the answer it leaves the queue and is drawn after the ask', async () => {
  await scene({ titles: ['U1b: a message while the ask waits'] }, async (s) => {
    const [id] = s.ids;
    const MESSAGE = 'Also: end your reply with the word KIWI.'; // the recorded message: its replay draws the recorded words
    await show(s, id);
    await replay(s, id, askWaitJournal(s.scratch.root, id));
    // UX wave U2b: the recording holds no message, so no to-human view is in force (the plain transcript, no switch)
    await expect(s.pane.locator('[data-view-switch]')).toHaveCount(0);

    const capsule = capsuleOf(s);
    const form = formOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending', { timeout: 30_000 });
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    expect(opened).toMatchObject({ blocking: true, questions: [{ id: 'q1', question: 'Which fruit do you prefer?' }] });
    await expect(form).toHaveAttribute('data-hover-ask', opened!.askId);
    const mango = sectionOf(form, 'q1').getByRole('radio', { name: 'Mango' });
    await mango.click(); // a draft, before the message
    await expect(mango).toBeChecked();

    // the message: written at once as a steer, queued by the engine (64), and waiting in the queue's row; nothing of the ask moves
    const box = s.pane.getByRole('textbox', { name: 'Message', exact: true });
    await box.click();
    await box.pressSequentially(MESSAGE);
    await box.press('Enter');
    await expect(box, 'the box is cleared by the send').toHaveText('');
    const stack = s.pane.getByRole('region', { name: 'Queued messages' });
    const row = stack.locator('li[data-queue-state="next"]');
    await expect(row, 'the queue’s row while the ask waits').toContainText(MESSAGE);
    await expect(row.locator('[data-mark]')).toHaveText('Next step');
    const written = () => s.journal(id).find((r) => r.direction === 'out' && (r.frame as Frame).type === 'user' && ((r.frame as Frame).message as { content?: unknown } | undefined)?.content === MESSAGE);
    await expect.poll(() => written() !== undefined, { message: 'written to the engine' }).toBe(true);
    const write = written()!;
    const uuid = (write.frame as Frame).uuid;
    expect(uuid, 'the message’s uuid').toEqual(expect.any(String));
    // its own `queued` frame, after its write (the first prompt has one of its own, earlier); the replay maps the
    // recorded uuid onto the one the host wrote
    await expect
      .poll(() => s.journal(id).some((r) => r.direction === 'in' && r.seq > write.seq && (r.frame as Frame).type === 'command_lifecycle' && (r.frame as Frame).state === 'queued' && (r.frame as Frame).command_uuid === uuid), { message: 'the engine queued it' })
      .toBe(true);
    const transcript = s.pane.locator('[data-transcript-scroller]');
    await expect(transcript.locator('.transcript-row[data-kind="user"]').filter({ hasText: MESSAGE }), 'no bubble while it waits').toHaveCount(0);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending');
    await expect(form, 'the form stays').toHaveAttribute('data-hover-ask', opened!.askId);
    await expect(mango, 'with its draft').toBeChecked();
    await expect(sheetOf(s)).toHaveCount(0);

    // the answer: the ask's result, then the message's replay and start; it leaves the queue and stands after the ask
    await clearToasts(s.page);
    await form.getByRole('button', { name: 'Submit', exact: true }).click();
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([{ id: 'q1', question: 'Which fruit do you prefer?', status: 'answered', value: ['Mango'] }]);
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
    await expect(stack, 'it leaves the queue').toHaveCount(0);
    const bubble = transcript.locator('.transcript-row[data-kind="user"]').filter({ hasText: MESSAGE });
    await expect(bubble, 'drawn as the person’s message').toHaveCount(1);
    const indexOf = (locator: Locator) => locator.evaluate((element) => Number(element.closest<HTMLElement>('[data-row-id]')?.dataset.index ?? -1));
    expect(await indexOf(bubble), 'after the ask’s row').toBeGreaterThan(await indexOf(capsule));
    await idle(s, id);
  });
});

test('a waiting question is answered in its sidebar hover card, never queued as a follow-up', async () => {
  await scene({ titles: ['Acceptance: hover answer'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    const args = { blocking: true, title: 'Release setup', questions: [
      { id: 'filename', question: 'Should the new file be named hello.txt or hi.txt?', modality: 'choice', options: [{ label: 'hello.txt' }, { label: 'hi.txt' }] },
      { id: 'title', question: 'What title?', modality: 'text' },
    ] };
    await replay(s, id, askFixture(s.scratch.root, ASK_BLOCKING, args));
    // This old recording contains the redundant approval; launch.test.ts covers its omission on new launches.
    await allowNext(s, id);
    await showView(s.page, 'Attention');
    const row = waitingRow(s.page, await addressed(s.page, id), 'Question');
    await expect(row).toHaveCount(1);
    const card = s.page.locator('[data-hover-card]');
    await expect(async () => {
      await s.page.mouse.move(700, 20);
      await row.hover();
      await expect(card).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 10_000 });
    await expect(card.getByText(args.questions[0]!.question)).toBeVisible();
    for (const [width, height] of [[1280, 820], [1512, 982], [900, 820], [620, 820]] as const) {
      await s.maws.app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, height), [width, height]);
      await expect.poll(() => s.page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
      if (await sidebarOf(s.page).evaluate((node) => node.hasAttribute('inert'))) await s.page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
      await expect(async () => {
        await s.page.mouse.move(width - 5, 20);
        await row.hover();
        await expect(card).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 10_000 });
      await expect(card.getByRole('button', { name: 'Submit', exact: true })).toBeInViewport();
      await test.info().attach(`acceptance-hover-question-${width}x${height}.png`, { body: await s.page.screenshot(), contentType: 'image/png' });
    }
    await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 820));
    await row.hover();
    await expect(card).toBeVisible();
    await expect(card.getByRole('textbox', { name: /^Reply to / })).toHaveCount(0);
    await card.getByRole('radio', { name: 'hi.txt', exact: true }).click();
    await card.getByRole('textbox', { name: 'What title?' }).fill('Release notes');
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    await card.getByRole('button', { name: 'Submit', exact: true }).click();
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([
      { id: 'filename', question: args.questions[0]!.question, status: 'answered', value: ['hi.txt'] },
      { id: 'title', question: 'What title?', status: 'answered', value: 'Release notes' },
    ]);
    await expect(row).toHaveCount(0);
    await expect(sheetOf(s)).toHaveCount(0);
    await test.info().attach('acceptance-question-answered.png', { body: await s.page.screenshot(), contentType: 'image/png' });
    expect(value(await invoke(s.page, 'session.queue.list', { appSessionId: id })).entries.filter((entry) => entry.content === 'Release notes' || entry.content === 'hi.txt')).toEqual([]);
    expect(s.journal(id).filter((row) => row.direction === 'out' && (row.frame as Frame).type === 'user')).toHaveLength(1);
    await idle(s, id);
  });
});

// ---- G6: the host holds the ask across a renderer reload ------------------------------------------------------------

test('a reload mid-ask: the row holds the form again and the sheet opened beside lists the ask again from the host, and Submit answers it; after another reload the answered capsule reopens it read-only', async () => {
  await scene({ titles: ['E1 tools: reload'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, blockingAsk(s));
    await allowNext(s, id);
    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending');
    const askId = (await capsule.getAttribute('data-ask-id'))!;
    await expect(formOf(s)).toHaveAttribute('data-hover-ask', askId);
    await openBeside(s, askId); // UX wave U1b: the sheet only by the person's open

    await s.page.reload();
    await recordEvents(s.page);
    const sheet = sheetOf(s);
    await expect(sheet).toHaveAttribute('data-ask-id', askId, { timeout: 20_000 }); // the restored tab reads maws.asks.list
    await expect(capsuleOf(s)).toHaveAttribute('data-ask-state', 'pending');
    await expect(formOf(s), 'the row holds the form again, read from the host').toHaveAttribute('data-hover-ask', askId, { timeout: 20_000 });
    const [pending] = value(await invoke(s.page, 'maws.asks.list', { appSessionId: id as never })).asks;
    expect(pending).toMatchObject({ askId, blocking: true });

    // this time the text is typed and the project chosen; the rest delegated or skipped
    await sectionOf(sheet, 'q1').getByRole('button', { name: 'Decide for me' }).click();
    await sectionOf(sheet, 'q3').getByRole('textbox').fill('Release notes');
    await sectionOf(sheet, 'q5').getByRole('radio', { name: 'repo' }).click();
    await clearToasts(s.page);
    // Untouched answers still serialize as skipped; only an intentional Skip appears in the button's count.
    await sheet.getByRole('button', { name: 'Submit', exact: true }).click();
    const text = (questionId: string) => pending!.questions.find((q) => q.id === questionId)!.question;
    expect(await answersWritten(s, id, pending!.requestId)).toEqual([
      { id: 'q1', question: text('q1'), status: 'decide_for_me' },
      { id: 'q2', question: text('q2'), status: 'skipped' },
      { id: 'q3', question: text('q3'), status: 'answered', value: 'Release notes' },
      { id: 'q4', question: text('q4'), status: 'skipped' },
      { id: 'q5', question: text('q5'), status: 'answered', value: s.repo, name: 'repo' },
    ]);
    await expect(capsuleOf(s)).toHaveAttribute('data-ask-state', 'answered');
    await idle(s, id);

    await s.page.reload();
    const capsule2 = capsuleOf(s);
    await expect(capsule2).toHaveAttribute('data-ask-state', 'answered', { timeout: 20_000 });
    await expect(capsule2.locator('button.transcript-ask-top')).toHaveAccessibleDescription('View answers'); // the word cut (T98)
    await capsule2.locator('button.transcript-ask-top').click();
    const readOnly = sheetOf(s).locator('[data-ask-readonly]');
    await expect(readOnly).toBeVisible();
    await expect(sectionOf(readOnly, 'q3')).toContainText('Release notes');
    await expect(sectionOf(readOnly, 'q5')).toContainText('repo');
    await expect(sheetOf(s).getByRole('button', { name: /^Submit/ })).toHaveCount(0);
  });
});

// ---- G6: a stop with an ask pending cancels it ---------------------------------------------------------------------

// The ask lost with the process is counted as a question lost (exit parity with an AskUserQuestion; M5 fix): on the
// transcript's exit row and in the session's interrupted attention item.
test('a stop with a blocking ask pending: the capsule reads cancelled and its form leaves the row, the sheet opened from it says so, the exit names a question lost, and the journal holds maws_ask_cancelled before the exit', async () => {
  await scene({ titles: ['E1 tools: stop'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, blockingAsk(s));
    await allowNext(s, id);
    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending');
    await expect(formOf(s)).toBeVisible();
    value(await invoke(s.page, 'session.stop', { appSessionId: id as never, reason: 'stop' }));
    await expect(capsule).toHaveAttribute('data-ask-state', 'cancelled');
    // the word cut (T97): the chip reads Cancelled; why is its tooltip and its description
    await expect(capsule.locator('[data-ask-chip]')).toHaveText('Cancelled');
    await expect(capsule.locator('[data-ask-chip]')).toHaveAccessibleDescription('The session ended');
    await expect(formOf(s), 'the form leaves the row with its request').toHaveCount(0);
    await expect(sheetOf(s), 'nothing opened by itself').toHaveCount(0);
    await capsule.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(sheetOf(s)).toContainText('This session ended before you answered');
    await expect(s.pane.locator('[data-scope="exit"]')).toHaveText('Session process exited (stop) · 1 question lost');
    await expect
      .poll(async () => value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === id).map((item) => [item.kind, item.summary]))
      .toEqual([['interrupted', 'Session interrupted, 1 question lost']]);
    const meta = metaEvents(s.journal(id));
    expect(meta).toContain('maws_ask_cancelled');
    expect(meta.indexOf('maws_ask_cancelled')).toBeLessThan(meta.lastIndexOf('exit'));
  });
});

// ---- the architect's ruling 2: an ask from a session not shown -----------------------------------------------------

test('an ask from a session not shown never switches the main view; when that session is selected its form is in the capsule’s row and no sheet opens', async () => {
  await scene({ titles: ['E1 tools: shown', 'E1 tools: asking'] }, async (s) => {
    const [shown, asking] = s.ids;
    await show(s, shown);
    await replay(s, asking, blockingAsk(s));
    // the asking session's permission, answered through its card on the Overview (it is not docked anywhere shown)
    await expect.poll(async () => ofKind(await s.events(asking), 'permission.requested').length, { timeout: 30_000 }).toBe(1);
    await s.maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
    const overview = s.page.locator('[data-region="main"]').getByRole('dialog', { name: 'Overview' });
    const approval = overview.getByRole('article').filter({ has: s.page.getByRole('button', { name: 'Allow once', exact: true }) });
    await approval.getByRole('button', { name: 'Allow once', exact: true }).click();
    await expect.poll(async () => ofKind(await s.events(asking), 'maws.ask.opened').length, { timeout: 30_000 }).toBe(1);
    // The ask succeeds the permission in place: inspect it explicitly, never inherit the grant's target.
    await overview.locator(`[data-overview-row="${await addressed(s.page, asking)}"]`).click();
    await expect(overview.getByRole('article').filter({ hasText: 'Questions from the agent' })).toHaveCount(1);
    await s.page.keyboard.press('Escape');

    // nothing moved: the main view still shows the first session, and no sheet opened for the other
    const [opened] = ofKind(await s.events(asking), 'maws.ask.opened');
    await s.page.waitForTimeout(500);
    await expect(s.pane.locator(`[data-composer="${await addressed(s.page, shown)}"]`)).toBeVisible();
    await expect(s.pane.locator(`[data-composer="${await addressed(s.page, asking)}"]`)).toHaveCount(0);
    await expect(sheetOf(s)).toHaveCount(0);
    await showView(s.page, 'Attention');
    const questionRow = waitingRow(s.page, await addressed(s.page, asking), 'Question');
    await expect(questionRow).toHaveCount(1);
    await expect.poll(async () => value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === asking).map((item) => [item.kind, item.state, item.request.requestId]))
      .toEqual([['question', 'pending', opened!.requestId]]);

    // the person goes to the asking session: the ask's form is in its capsule's row, and no sheet opens (UX wave U1b, O-17)
    await show(s, asking);
    await expect(capsuleOf(s)).toHaveAttribute('data-ask-state', 'pending');
    await expect(formOf(s)).toHaveAttribute('data-hover-ask', opened!.askId);
    // the form reads the ask from the ask store (HoverAsk draws `data-hover-ask` only for an ask it holds pending), drawn
    // after the layout write that showed the session: the deferred open M6 removed ran in a microtask after that write,
    // so it would have opened by now; two frames more and any layout write it made would be committed
    await settledFrames(s.page);
    await expect(sheetOf(s)).toHaveCount(0);
    await clearToasts(s.page);
    await formOf(s).getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(capsuleOf(s)).toHaveAttribute('data-ask-state', 'answered');
    await expect(questionRow).toHaveCount(0);
    await idle(s, asking);
  });
});

// ---- UX wave U1b: the ask's form in its capsule's row, beside a file the person reads (acceptance 3; O-17) -----------

// Two questions in place of the blocking recording's five (invented words); the replay matches the ask's result by its id
// alone, so whatever the form answers is written.
const BESIDE_ASK = {
  blocking: true,
  title: 'Release notes',
  questions: [
    { id: 'tone', header: 'Tone', question: 'Which tone should the release notes take?', modality: 'choice', options: [{ label: 'Plain' }, { label: 'Upbeat' }] },
    { id: 'heading', header: 'Heading', question: 'What heading goes on top?', modality: 'text' },
  ],
};

test('an ask beside an open file: its form stands in the capsule’s row under the title line, nothing shows above the composer, the side column keeps the file with no sheet tab added, Open beside opens the sheet on the same draft, and Submit turns the form into the capsule’s answer lines', async () => {
  await scene({ titles: ['U1b: ask beside a file'] }, async (s) => {
    const [id] = s.ids;
    // a code file: a Markdown one opens in the rendered view (`[data-markdown-view]`), not in the editor's `.cm-line`s
    const notes = join(s.repo, 'notes.ts');
    writeFileSync(notes, "export const steps = ['draft', 'review', 'publish'];\n");
    await show(s, id);

    // the file open in the side column, through Files
    await openSurface(s.page, 'Files');
    const files = surface(s.page, 'files');
    const treeRow = (path: string) => files.locator(`[data-tool="files"] [role="treeitem"][data-kind][data-path="${path}"]`);
    await expect(treeRow(s.repo)).toBeVisible();
    if ((await treeRow(s.repo).getAttribute('aria-expanded')) !== 'true') await treeRow(s.repo).click();
    await expect(treeRow(s.repo)).toHaveAttribute('aria-expanded', 'true'); // the tree expands its first root by itself
    await treeRow(notes).click();
    // the file opens beside the chat: a tab in the side column, the session's tab still in front in the main area
    const viewer = sideColumn(s.page).locator(`[data-file-viewer][data-path="${notes}"]`);
    await expect(viewer.locator('.cm-line').first()).toBeVisible();
    const fileTab = sideTab(sideColumn(s.page), 'notes.ts');
    await expect(fileTab).toHaveAttribute('aria-selected', 'true');
    const sessionTab = mainTabById(s.page, `session:${await addressed(s.page, id)}`);
    await expect(sessionTab).toHaveAttribute('aria-selected', 'true');
    const strip = await sideTabNames(s.page, 'upper');
    expect(strip).toContain('notes.ts');

    await replay(s, id, askFixture(s.scratch.root, ASK_BLOCKING, BESIDE_ASK));
    await allowNext(s, id); // mcp__maws__ask (the recording's redundant approval)
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending');
    const form = formOf(s);
    await expect(form).toHaveAttribute('data-hover-ask', opened!.askId);

    // the form under the capsule's title line, whose button reads Open beside
    const top = capsule.locator('.transcript-ask-top');
    await expect(top.locator('.transcript-ask-title')).toHaveText('Release notes');
    await expect(top.getByRole('button', { name: 'Open beside', exact: true })).toBeVisible();
    await expect(async () => {
      const [line, body] = [await box(top), await box(form)];
      expect(body.y, 'the form stands under the title line').toBeGreaterThanOrEqual(line.y + line.height - 1);
    }).toPass({ timeout: 10_000 });
    // nothing above the composer, and the side column as it was: the file in view, no sheet tab
    // the form above reads the ask from the ask store, which the live batch filled: the open M6 removed ran in that same
    // batch's handler, right after the store was filled, so it would have opened by now; two frames more and any layout
    // write it made would be committed
    await settledFrames(s.page);
    await expect(s.pane.locator('[data-composer] [data-request-card]'), 'no notice above the composer').toHaveCount(0);
    await expect(viewer.locator('.cm-line').first()).toBeVisible();
    await expect(sheetOf(s)).toHaveCount(0);
    expect(await sideTabNames(s.page, 'upper'), 'no tab added to the side column').toEqual(strip);
    await expect(fileTab).toHaveAttribute('aria-selected', 'true');
    await expect(sessionTab).toHaveAttribute('aria-selected', 'true');

    // a draft in the row; Open beside opens the sheet on the same draft
    await sectionOf(form, 'tone').getByRole('radio', { name: 'Upbeat' }).click();
    await sectionOf(form, 'heading').getByRole('textbox').fill('What changed this week');
    const sheet = await openBeside(s, opened!.askId);
    await expect(sectionOf(sheet, 'tone').getByRole('radio', { name: 'Upbeat' })).toHaveAttribute('aria-checked', 'true');
    await expect(sectionOf(sheet, 'heading').getByRole('textbox')).toHaveValue('What changed this week');
    await expect(form, 'the row keeps its form beside the sheet').toBeVisible();

    // Submit in the row: the form turns into the capsule's answer lines
    await clearToasts(s.page);
    await form.getByRole('button', { name: 'Submit', exact: true }).click();
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([
      { id: 'tone', question: BESIDE_ASK.questions[0]!.question, status: 'answered', value: ['Upbeat'] },
      { id: 'heading', question: BESIDE_ASK.questions[1]!.question, status: 'answered', value: 'What changed this week' },
    ]);
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
    await expect(form).toHaveCount(0);
    await expect(capsule.locator('[data-ask-answer] .transcript-question-label')).toHaveText(['Tone', 'Heading']);
    await expect(capsule.locator('[data-ask-answer] .transcript-question-answer')).toHaveText(['Upbeat', 'What changed this week']);
    await idle(s, id);
  });
});

// ---- UX wave U1a: the ask form's Dismiss, and a double-click that completes it (§E) ---------------------------------

// One single-choice question in place of the blocking recording's five (invented words). The replay matches the ask's
// result by its id alone, so whatever the form answers is written; the result read back is the form's answer.
const ONE_QUESTION_ASK = { blocking: true, questions: [{ id: 'q1', header: 'Release', question: 'Ship the release notes today?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'Not yet' }] }] };

test('the ask’s Dismiss in its row sends one answer with every question skipped, and the capsule reads Dismissed with its line Skipped', async () => {
  await scene({ titles: ['U1a: ask dismissed'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, askFixture(s.scratch.root, ASK_BLOCKING, ONE_QUESTION_ASK));
    await allowNext(s, id); // mcp__maws__ask
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    const form = formOf(s);
    await expect(form).toHaveAttribute('data-hover-ask', opened!.askId);
    await clearToasts(s.page);
    await form.getByRole('button', { name: 'Dismiss', exact: true }).click(); // the form's own, as the sheet's
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([{ id: 'q1', question: 'Ship the release notes today?', status: 'skipped' }]);
    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
    // UX wave U1b (acceptance 8, decision 10): an ask every answer of which was skipped reads Dismissed, its lines Skipped
    await expect(capsule.locator('[data-ask-chip]')).toHaveText('Dismissed');
    await expect(capsule.locator('[data-ask-answer] .transcript-question-answer')).toHaveText(['Skipped']);
    await expect(sheetOf(s)).toHaveCount(0);
  });
});

test('a double-click on a single-choice option that completes the ask’s form in its row submits it', async () => {
  await scene({ titles: ['U1a: ask by double-click'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, askFixture(s.scratch.root, ASK_BLOCKING, ONE_QUESTION_ASK));
    await allowNext(s, id); // mcp__maws__ask
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    const form = formOf(s);
    await expect(form).toHaveAttribute('data-hover-ask', opened!.askId);
    await clearToasts(s.page);
    await sectionOf(form, 'q1').getByRole('radio', { name: 'Yes' }).dblclick();
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([{ id: 'q1', question: 'Ship the release notes today?', status: 'answered', value: ['Yes'] }]);
    await expect(capsuleOf(s)).toHaveAttribute('data-ask-state', 'answered');
  });
});

// ---- G4: an async ask -----------------------------------------------------------------------------------------------

test('an async ask: acknowledged at once, an async_input item while it waits (P2-C2) with its form in the capsule’s row, Submit there sends the steer by the question’s number with no words of the model’s and retires the item, and the capsule turns answered across the second turn', async () => {
  await scene({ titles: ['E1 tools: async ask'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, ASK_ASYNC);
    await allowNext(s, id); // mcp__maws__ask (seq 97)

    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'asked');
    await expect(capsule.locator('[data-ask-chip]')).toHaveText('Asked, answer when ready');
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    expect(opened).toMatchObject({ blocking: false });
    // the acknowledgement was the host's answer at once
    expect(JSON.parse(resultText(mcpResultOf(s.journal(id), opened!.requestId)!))).toEqual({ status: 'asked', askId: opened!.askId });
    // P2-C2 (the P2 spec's Decision Log 32, reversing E1's "no item for an async ask"): the question waits as an
    // `async_input` item, anchored to the ask by its request, until the answer is committed
    const items = async () => value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === id);
    await expect.poll(async () => (await items()).map((item) => [item.kind, item.state, item.request.requestId])).toEqual([['async_input', 'pending', opened!.requestId]]);

    // UX wave U1b: the waiting async_input names the ask's call, so its form is in the capsule's row; no sheet opened
    const form = formOf(s);
    await expect(form).toHaveAttribute('data-hover-ask', opened!.askId);
    await expect(sheetOf(s)).toHaveCount(0);
    await sectionOf(form, 'q1').getByRole('radio', { name: 'Yes' }).click();
    await clearToasts(s.page);
    await form.getByRole('button', { name: 'Submit', exact: true }).click();

    // the steer written at priority next opens as the recorded one does and then, board ticket 711, holds no text the
    // model wrote: the question by its number, the label picked by its place among the options, the block's question
    // empty (the recording, an earlier build's, has the question's words and the label on its line and in its block)
    const recorded = fixtureRows(ASK_ASYNC).find((r) => r.direction === 'out' && (r.frame as Frame).type === 'user' && (r.frame as Frame).priority === 'next')!.frame as { message: { content: string } };
    let steer: Frame | undefined;
    await expect
      .poll(() => (steer = s.journal(id).find((r) => r.direction === 'out' && (r.frame as Frame).type === 'user' && (r.frame as Frame).priority === 'next')?.frame as Frame | undefined) !== undefined, { timeout: 20_000 })
      .toBe(true);
    const content = (steer!.message as { content: string }).content;
    expect(content.split('\n')[0]).toBe(recorded.message.content.split('\n')[0].replace(/^\[MAWS ask \S+\]/, `[MAWS ask ${opened!.askId}]`));
    expect(content).toBe(
      [
        `[MAWS ask ${opened!.askId}] The user answered the questions you asked:`,
        '1. option 1',
        '```json',
        JSON.stringify({ status: 'answered', askId: opened!.askId, answers: [{ id: 'q1', question: '', status: 'answered', value: ['option 1'] }] }, null, 2),
        '```',
      ].join('\n'),
    );
    for (const words of ['Proceed?', 'Yes']) expect(content).not.toContain(words);
    expect(metaEvents(s.journal(id))).toContain('maws_ask_answered');
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
    await expect.poll(items).toEqual([]); // P2-C2: retired at the committed answer
    expect(ofKind(await s.events(id), 'maws.ask.answered')).toMatchObject([{ askId: opened!.askId, delivery: 'steer', answers: [{ id: 'q1', status: 'answered', value: ['Yes'] }] }]);

    // two main turns (the recording's model ended its first before the answer arrived; Surprises): the reply is the second's
    await expect(s.pane.getByText(/ANSWER: Yes/).first()).toBeVisible({ timeout: 30_000 });
    await idle(s, id);
    const mainTurns = ofKind(await s.events(id), 'turn.ended').filter((e) => e.parentToolUseId === null && !e.isEchoReceipt);
    expect(mainTurns).toHaveLength(2);
    expect(mainTurns[1]!.resultText).toMatch(/^ANSWER: Yes/);
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
  });
});

// ---- Board ticket 420: blocking required -----------------------------------------------------------------------------

// The tool-choice plan's A10 (M2): the ask's `blocking` is required. A call that leaves it out is refused with the one
// sentence that names it, and its capsule reads as the call's error; asked again with `blocking: false`, the call is
// answered `asked` at once, the turn writes on past it and ends, and the question waits in its capsule's row as an
// `async_input` item. Over the ticket 421/420 probe's recording on MAWS's own list (`askRefusedJournal`).
test('an ask without blocking is refused with the sentence, and asked again with blocking: false it leaves the turn running and reads as waiting', async () => {
  await scene({ titles: ['Ticket 420: an ask without blocking'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, askRefusedJournal(s.scratch.root));

    let asks: ReturnType<typeof mcpCalls> = [];
    await expect.poll(() => (asks = mcpCalls(s.journal(id)).filter((call) => call.name === 'ask')).length, { timeout: 30_000 }).toBe(2);
    const [bare, again] = asks as [(typeof asks)[number], (typeof asks)[number]];
    expect([bare.args.blocking, again.args.blocking]).toEqual([undefined, false]);
    let refused: McpResult | null = null;
    await expect.poll(() => (refused = mcpResultOf(s.journal(id), bare.requestId)) !== null, { timeout: 20_000 }).toBe(true);
    expect(refused!.isError).toBe(true);
    expect(resultText(refused!)).toBe(TOOL_ERRORS.askBlockingRequired);
    let acknowledged: McpResult | null = null;
    await expect.poll(() => (acknowledged = mcpResultOf(s.journal(id), again.requestId)) !== null, { timeout: 20_000 }).toBe(true);
    // the host emits each ask's event at its call, before it answers, but the window has it only after the host's 16 ms
    // batch and the hops to the window, while the answer's row is on disk at once: read until both have arrived
    let opened: ReturnType<typeof ofKind<'maws.ask.opened'>> = [];
    await expect.poll(async () => (opened = ofKind(await s.events(id), 'maws.ask.opened')).length, { timeout: 20_000 }).toBe(2);
    expect(opened.map((event) => [event.requestId, event.blocking])).toEqual([[bare.requestId, true], [again.requestId, false]]); // the first read as a record without it is
    expect(JSON.parse(resultText(acknowledged!))).toEqual({ status: 'asked', askId: opened[1]!.askId });

    // the turn went on past the second ask and ended with its question still to answer
    await idle(s, id);
    await expect(s.pane.getByText('meanwhile I will lay out the rest of the chart', { exact: false })).toBeVisible();
    const capsules = capsuleOf(s);
    await expect(capsules).toHaveCount(2);
    await expect(capsules.nth(0)).toHaveAttribute('data-ask-state', 'error');
    await expect(capsules.nth(1)).toHaveAttribute('data-ask-state', 'asked');
    await expect(capsules.nth(1).locator('[data-ask-chip]')).toHaveText('Asked, answer when ready');
    await expect(formOf(s)).toHaveAttribute('data-hover-ask', opened[1]!.askId);
    const items = async () => value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === id);
    await expect.poll(async () => (await items()).map((item) => [item.kind, item.state, item.request.requestId])).toEqual([['async_input', 'pending', again.requestId]]);
  });
});

// ---- P2-C3: previews and notes --------------------------------------------------------------------------------------

// One single-select question whose options carry markdown previews (an ASCII mockup and a tab strip in fences, a JSON
// configuration under a sentence) and one option that has none.
const MOCKUP = ['```', '+-----------+-------------------------+', '| General   | Theme      [ Light  v ] |', '| Editor    | Font size  [ 14     ] |', '| Keys      |                       |', '+-----------+-------------------------+', '```'].join('\n');
const LAYOUT_ASK = {
  blocking: true,
  questions: [{
    id: 'q1', header: 'Layout', question: 'How should the settings page be laid out?', modality: 'choice',
    options: [
      { label: 'Sidebar', description: 'Sections listed on the left', preview: MOCKUP },
      { label: 'Tabs', description: 'Sections as tabs on top', preview: '```text\n[ General | Editor | Keys ]\n  Theme      [ Light v ]\n  Font size  [ 14 ]\n```' },
      { label: 'Config file', description: 'No page; a file to edit', preview: 'The settings live in `settings.json`:\n\n```json\n{\n  "theme": "light",\n  "fontSize": 14\n}\n```' },
      { label: 'Ask me later' },
    ],
  }],
};

test('previews: a single-select question lays its options beside the focused option’s preview when the panel is wide and under it when narrow, and Submit sends the label chosen', async () => {
  await scene({ titles: ['P2-C3: previews'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    // Room for both preview columns when the otherwise narrow Questions surface is maximized.
    await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible())!.setSize(1440, 900));
    await replay(s, id, askFixture(s.scratch.root, ASK_BLOCKING, LAYOUT_ASK));
    await allowNext(s, id); // mcp__maws__ask
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    expect(opened!.questions[0]!.options!.map((option) => option.preview !== undefined)).toEqual([true, true, true, false]);

    const sheet = await openBeside(s, opened!.askId); // UX wave U1b: the sheet opens only from the capsule's row
    // A narrow tool opens 360 px wide (UX wave U8b); maximize it to exercise the existing wide preview layout, from the
    // region's controls at the end of the side column's first strip.
    const column = sideColumn(s.page);
    await column.getByRole('button', { name: 'Expand surface', exact: true }).click();
    await expect(column.getByRole('button', { name: 'Restore surface', exact: true })).toBeVisible();

    const section = sectionOf(sheet, 'q1');
    const radios = section.getByRole('radiogroup');
    const pane = section.locator('[data-ask-preview]');
    // before any focus or pick, the first option's preview: the mockup, monospace in its fence
    await expect(pane).toHaveAttribute('data-preview-of', 'Sidebar');
    await expect(pane).toContainText('| General   | Theme      [ Light  v ] |');
    const mono = async () => pane.locator('pre').first().evaluate((pre) => getComputedStyle(pre.querySelector('code') ?? pre).fontFamily);
    await expect.poll(mono).toMatch(/mono|menlo|monospace/i); // retried: a re-render between locate and read answers ""
    // side by side: the pane right of the options, their tops level
    await expect(async () => {
      const [options, preview] = [await box(radios), await box(pane)];
      expect(preview.x).toBeGreaterThanOrEqual(options.x + options.width);
      expect(preview.y).toBeLessThan(options.y + options.height);
      expect(options.y).toBeLessThan(preview.y + preview.height);
    }).toPass({ timeout: 10_000 });

    // a click, then the arrow keys (they move the focus and the pick together)
    await section.getByRole('radio', { name: 'Tabs' }).click();
    await expect(pane).toHaveAttribute('data-preview-of', 'Tabs');
    await expect(pane).toContainText('[ General | Editor | Keys ]');
    await s.page.keyboard.press('ArrowDown');
    await expect(pane).toHaveAttribute('data-preview-of', 'Config file');
    await expect(pane).toContainText('"fontSize": 14');
    await expect.poll(mono).toMatch(/mono|menlo|monospace/i);
    await s.page.keyboard.press('ArrowDown');
    await expect(pane).toHaveAttribute('data-preview-of', 'Ask me later');
    await expect(pane).toHaveText('No preview for this option');
    await s.page.keyboard.press('ArrowUp');
    await expect(pane).toHaveAttribute('data-preview-of', 'Config file');
    // the pane follows focus; Radix's radios check on an arrow key only while it is still down, which a loaded machine
    // can miss, so the pick is a click
    await section.getByRole('radio', { name: 'Config file' }).click();
    await expect(section.getByRole('radio', { name: 'Config file' })).toHaveAttribute('aria-checked', 'true');
    await shoot(s, 'ask-previews');

    // Restore and take the panel to its narrowest: the pane under the options, as wide as they are.
    await column.getByRole('button', { name: 'Restore surface', exact: true }).click();
    const resizer = s.page.getByRole('separator', { name: 'Resize right panel' });
    await resizer.focus();
    await s.page.keyboard.press('Home');
    await expect(resizer).toHaveAttribute('aria-valuenow', '280');
    await expect(async () => {
      const [options, preview] = [await box(radios), await box(pane)];
      expect(preview.y).toBeGreaterThanOrEqual(options.y + options.height);
      expect(Math.abs(preview.x - options.x)).toBeLessThan(1);
    }).toPass({ timeout: 10_000 });
    await expect(pane).toHaveAttribute('data-preview-of', 'Config file');

    await clearToasts(s.page);
    await sheet.getByRole('button', { name: 'Submit', exact: true }).click();
    expect(await answersWritten(s, id, opened!.requestId)).toEqual([{ id: 'q1', question: LAYOUT_ASK.questions[0]!.question, status: 'answered', value: ['Config file'] }]);
    await expect(capsuleOf(s)).toHaveAttribute('data-ask-state', 'answered');
    await idle(s, id);
  });
});

test('notes: an async ask answered with a note beside one answer and a skip with a note beside another; the steer carries both notes on their lines and in its JSON', async () => {
  const questions = [
    { id: 'q1', question: 'Proceed?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'No' }] },
    { id: 'q2', question: 'Which branch name?', modality: 'text' },
  ];
  await scene({ titles: ['P2-C3: notes'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, askFixture(s.scratch.root, ASK_ASYNC, { blocking: false, questions }));
    await allowNext(s, id); // mcp__maws__ask
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    const sheet = await openBeside(s, opened!.askId); // UX wave U1b: the sheet opens only from the capsule's row

    await sectionOf(sheet, 'q1').getByRole('radio', { name: 'Yes' }).click();
    await sectionOf(sheet, 'q1').getByRole('button', { name: 'Add note' }).click();
    const note1 = sectionOf(sheet, 'q1').getByRole('textbox', { name: 'Note on Proceed?' });
    await expect(note1).toBeFocused();
    await s.page.keyboard.type('Only after the tests pass');
    await sectionOf(sheet, 'q2').getByRole('button', { name: 'Add note' }).click();
    await sectionOf(sheet, 'q2').getByRole('textbox', { name: 'Note on Which branch name?' }).fill('Pick one when you open the PR');
    await sectionOf(sheet, 'q2').getByRole('button', { name: 'Skip' }).click();
    await expect(sectionOf(sheet, 'q2').getByRole('textbox', { name: 'Note on Which branch name?' })).toHaveValue('Pick one when you open the PR');
    await shoot(s, 'ask-notes');
    await clearToasts(s.page);
    await sheet.getByRole('button', { name: 'Submit · 1 skipped' }).click();

    let steer: Frame | undefined;
    await expect
      .poll(() => (steer = s.journal(id).find((r) => r.direction === 'out' && (r.frame as Frame).type === 'user' && (r.frame as Frame).priority === 'next')?.frame as Frame | undefined) !== undefined, { timeout: 20_000 })
      .toBe(true);
    const content = (steer!.message as { content: string }).content;
    // board ticket 711: each question by its number, no words of the model's on the lines or in the block
    expect(content).toContain('1. option 1\n   note: "Only after the tests pass"\n2. skipped\n   note: "Pick one when you open the PR"\n```json\n');
    expect(parseAskSteer(content)?.result.answers).toEqual([
      { id: 'q1', question: '', status: 'answered', value: ['option 1'], note: 'Only after the tests pass' },
      { id: 'q2', question: '', status: 'skipped', note: 'Pick one when you open the PR' },
    ]);
    for (const words of ['Proceed?', 'Which branch name?', 'Yes']) expect(content).not.toContain(words);
    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered');
    await idle(s, id);

    // the answers reopened read-only show each note under its answer (the capsule's top row, described View answers)
    await expect(capsule.locator('button.transcript-ask-top')).toHaveAccessibleDescription('View answers');
    await capsule.locator('button.transcript-ask-top').click();
    const readOnly = sheet.locator('[data-ask-readonly]');
    await expect(sectionOf(readOnly, 'q1').locator('[data-ask-note]')).toContainText('Only after the tests pass');
    await expect(sectionOf(readOnly, 'q2').locator('[data-ask-note]')).toContainText('Pick one when you open the PR');
  });
});

// ---- G5: show_pane --------------------------------------------------------------------------------------------------

test('show_pane: the Terminal opens in the panel, the retired artifact pane and an unknown pane are error cells', async () => {
  await scene({ titles: ['E1 tools: show_pane'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, SHOW_PANE);
    await allowNext(s, id); // terminal (seq 68)
    const terminalSurface = surface(s.page, 'terminal');
    await expect(terminalSurface).toBeVisible();
    await allowNext(s, id); // artifact (seq 85; the recording's deliverable, renamed in the derived fixture)
    await allowNext(s, id); // nope (seq 100)
    await idle(s, id);

    // what the host answered: the renderer's Terminal, the host's refusal of the retired artifact pane (UX wave U6d: no
    // window is asked; the recording itself carried "not available", and the replay compares no bodies), the host's
    // unknown pane
    const calls = mcpCalls(s.journal(id));
    expect(calls.map((c) => c.args)).toEqual([{ pane: 'terminal' }, { pane: 'artifact', target: 'none' }, { pane: 'nope' }]);
    const results = calls.map((c) => mcpResultOf(s.journal(id), c.requestId)!);
    expect(JSON.parse(resultText(results[0]!))).toMatchObject({ status: 'shown', pane: 'terminal', opened: { kind: 'panel-tool', toolId: 'terminal', title: 'Terminal' } });
    expect(results[1]).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.artifactPaneRetired }], isError: true });
    expect(results[2]).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.unknownPane('nope') }], isError: true });
    expect(ofKind(await s.events(id), 'maws.pane.shown').map((e) => [e.pane, e.opened?.kind ?? null, e.error])).toEqual([
      ['terminal', 'panel-tool', null],
      ['artifact', null, TOOL_ERRORS.artifactPaneRetired],
    ]);

    // the cells: what opened, and why nothing did twice. Read on the cells' own labels: the turn's line says what the
    // turn did in its rows' words (UX wave U2, O-15, and the word cut's T1: `<duration> · Loaded 1 tool, opened Terminal, …`)
    await unfoldWork(s.pane);
    const cell = (text: RegExp) => s.pane.locator('.transcript-cell-label').filter({ hasText: text });
    await expect(cell(/^Opened Terminal$/)).toBeVisible();
    // the cell reads the engine's tool_result, which the replay plays as the fixture has it (E1's build answered "not
    // available"), so the refusal's own words are the model's unit test's and the paid live group's (U6d, decision 22)
    await expect(cell(/^Could not open pane: the artifact pane is not available in this build of MAWS$/)).toBeVisible();
    await expect(cell(/^Could not open pane: unknown pane "nope"/)).toBeVisible(); // the host's words go on to list the known panes
    await shoot(s, 'pane');
  });
});

// ---- P3-F wave S (F14, the owner's obs 2): an artifact the agent names opens with a click ---------------------------

// The show_pane recording with its closing reply rewritten to `text` (its streamed deltas and the whole message both), so
// the reply names artifacts as links. Sound as askFixture is: the replay plays the engine's frames as given and matches
// MAWS's writes by kind, and a reply's words are none of them.
function replyFixture(dir: string, fixture: string, text: string): string {
  const rows = fixtureRows(fixture).map((row) => ({ ...row, frame: structuredClone(row.frame) as Frame }));
  const isIn = (k: number, type: string) => rows[k]!.direction === 'in' && rows[k]!.frame.type === type;
  const event = (k: number) => rows[k]!.frame.event as { type: string; delta?: { type: string; text?: string } };
  let last = rows.length - 1;
  while (!(isIn(last, 'assistant') && (rows[last]!.frame.message as { content: { type: string }[] }).content.some((b) => b.type === 'text'))) last--;
  let start = last;
  while (!(isIn(start, 'stream_event') && event(start).type === 'content_block_start')) start--;
  let deltas = 0;
  for (let k = start + 1; k < last; k++) {
    const delta = isIn(k, 'stream_event') ? event(k).delta : undefined;
    if (delta?.type === 'text_delta') delta.text = deltas++ === 0 ? text : '';
  }
  for (const block of (rows[last]!.frame.message as { content: { type: string; text?: string }[] }).content) if (block.type === 'text') block.text = text;
  expect(deltas, `the closing reply of ${fixture} streamed`).toBeGreaterThan(0);
  const path = join(dir, fixture.slice(fixture.lastIndexOf('/') + 1).replace(/\.jsonl$/, '-reply.jsonl'));
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

test('an artifact link in the agent’s reply: link text that wraps, a click opens it in the panel’s Artifacts tool, ⌘-click in its main tab, a click then shows that tab, Enter opens, a drag selects, and an id no record answers to opens the not-found notice', async () => {
  await scene({ titles: ['P3-F: artifact links'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    const { artifact } = value(await invoke(s.page, 'artifacts.create', { kind: 'document', title: 'Linked plan' }));
    // UX wave U6d (A14.2): a mention whose title is longer than a line, after a few words, so that it crosses a line end
    const LONG_TITLE = 'A plan for the spring garden: which beds take the tomatoes and the beans, where the new path runs past the shed, what to sow under glass in March, and which tools to mend before the season starts';
    const { artifact: long } = value(await invoke(s.page, 'artifacts.create', { kind: 'document', title: LONG_TITLE }));
    const GONE = '00000000-0000-4000-8000-00000000f14a';
    await replay(s, id, replyFixture(s.scratch.root, SHOW_PANE, `The plan is [Linked plan](maws-artifact:${artifact.id}); the old one was [Old notes](maws-artifact:${GONE}). Before the season, read [${LONG_TITLE}](maws-artifact:${long.id}) first.`));
    for (let k = 0; k < 3; k++) await allowNext(s, id); // the recording's three show_pane calls
    await idle(s, id);

    const chip = (name: string) => s.pane.locator('[data-chip="artifact"]').filter({ hasText: name });
    await expect(chip('Linked plan')).toHaveAttribute('data-artifact-id', artifact.id);
    await expect(s.pane.locator('a[href^="maws-artifact:"]'), 'no element carries the href').toHaveCount(0);

    // a click: the panel's Artifacts tool on its record, the transcript still in front
    await chip('Linked plan').click();
    await expect(s.panel.locator(`[data-artifact-record="${artifact.id}"]`)).toBeVisible();
    await expect(surface(s.page, 'artifacts')).toBeVisible();
    await expect(chip('Linked plan')).toBeVisible();

    // an id no record answers to: the record's not-found notice in its body, its title in the panel's header, as the tool
    // says them (library/copy.ts's absent and goneTitle; the e2e project lists no renderer copy module)
    await chip('Old notes').click();
    const gone = s.panel.locator(`[data-artifact-record="${GONE}"]`);
    await expect(gone.getByText('This artifact isn’t in the library.')).toBeVisible(); // the word cut (N200): no record, no deletion
    await expect(surface(s.page, 'artifacts').locator('[data-editor-header] [data-header-title]')).toHaveText('Artifact not found');

    // ⌘-click: the artifact in a main tab of its own
    await chip('Linked plan').click({ modifiers: ['Meta'] });
    await expect(s.page.locator(`[data-region="main"] [data-artifact-tab="${artifact.id}"]`)).toBeVisible();
    const linkedTab = mainTabById(s.page, `artifact:${await localRef(s.page)}:${artifact.id}`);
    await expect(linkedTab).toHaveAttribute('aria-selected', 'true');

    // ---- UX wave U6d (O-44; docs/doperpowers/plans/2026-11-14-ux-wave-U6d-artifact-link.md, A14.1 to A14.6) ----
    await show(s, id); // the session's tab selected again; the main tab stays in the strip
    const record = (artifactId: string) => s.panel.locator(`[data-artifact-record="${artifactId}"]`);
    await expect(gone, 'the side column still shows the last record it opened').toBeVisible();

    // A14.1: link text, not a box: inline, no border, the prose's font, the accent colour; an underline only under the
    // pointer. The border is read by its width: the base reset gives every element the style `solid` at width 0
    const accent = await s.page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.color = 'var(--accent)';
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    });
    const look = () =>
      chip('Linked plan').evaluate((el) => {
        const style = getComputedStyle(el);
        return { tag: el.tagName, display: style.display, border: style.borderTopWidth, underline: style.textDecorationLine, colour: style.color, proseFont: style.fontFamily === getComputedStyle(el.parentElement!).fontFamily };
      });
    expect(await look()).toEqual({ tag: 'SPAN', display: 'inline', border: '0px', underline: 'none', colour: accent, proseFont: true });
    await chip('Linked plan').hover();
    await expect.poll(async () => (await look()).underline, { message: 'an underline under the pointer' }).toBe('underline');
    await s.page.mouse.move(700, 20);
    await expect.poll(async () => (await look()).underline).toBe('none');

    // A14.2: the long title wraps across lines as prose does and stays inside the text column
    const wrap = await chip(LONG_TITLE).evaluate((el) => {
      const boxes = Array.from(el.getClientRects());
      const column = (el.closest('.transcript-prose') ?? el.parentElement!).getBoundingClientRect();
      return { lineBoxes: boxes.length, rightmost: Math.max(...boxes.map((box) => box.right)), columnRight: column.right };
    });
    expect(wrap.lineBoxes, 'the long mention crosses a line end').toBeGreaterThanOrEqual(2);
    expect(wrap.rightmost, 'inside the text column').toBeLessThanOrEqual(wrap.columnRight + 0.5);

    // A14.6: a drag inside the mention's words selects them and opens nothing (the side column's record is read again at
    // the end of A14.4); a drag across the passage selects the mention's text with the words around it
    const firstLine = await chip(LONG_TITLE).evaluate((el) => {
      const box = el.getClientRects()[0]!;
      return { x: box.left, y: box.top + box.height / 2, width: box.width };
    });
    await s.page.mouse.move(firstLine.x + 6, firstLine.y);
    await s.page.mouse.down();
    await s.page.mouse.move(firstLine.x + Math.min(160, firstLine.width - 6), firstLine.y, { steps: 6 });
    await s.page.mouse.up();
    const selected = () => s.page.evaluate(() => (document.getSelection()?.toString() ?? '').replace(/\s+/g, ' '));
    expect(await selected(), 'a drag inside the mention selects part of it').not.toBe('');
    // the paragraph's box, from inside its first line to the end of its last
    const passage = await chip(LONG_TITLE).evaluate((el) => {
      const box = el.parentElement!.getBoundingClientRect();
      return { from: { x: box.left + 2, y: box.top + 6 }, to: { x: box.right - 2, y: box.bottom - 6 } };
    });
    await s.page.mouse.move(passage.from.x, passage.from.y);
    await s.page.mouse.down();
    await s.page.mouse.move(passage.to.x, passage.to.y, { steps: 8 });
    await s.page.mouse.up();
    expect(await selected(), 'a swept selection holds the mentions’ text').toContain(`Linked plan; the old one was Old notes. Before the season, read ${LONG_TITLE} first.`);
    await s.page.evaluate(() => document.getSelection()?.removeAllRanges());

    // A14.4: with the artifact open as a main tab, a click on its mention brings that tab forward, and nothing opens or
    // changes beside the chat
    await chip('Linked plan').click();
    await expect(linkedTab).toHaveAttribute('aria-selected', 'true');
    await expect(s.page.locator(`[data-region="main"] [data-artifact-tab="${artifact.id}"]`)).toBeVisible();
    await show(s, id);
    await expect(gone, 'the side column shows what it showed').toBeVisible();
    await expect(record(artifact.id)).toHaveCount(0);
    await expect(record(long.id)).toHaveCount(0);

    // A14.5: the link takes focus (tabindex 0, so Tab reaches it), and Enter opens a mention whose artifact no main tab
    // holds beside the chat; the picture is of the focused, wrapped mention, for the ring's look on each line
    await chip(LONG_TITLE).focus();
    await expect(chip(LONG_TITLE)).toBeFocused();
    await s.page.keyboard.press('Enter');
    await expect(record(long.id)).toBeVisible();
    await expect(chip(LONG_TITLE), 'the transcript stays in place').toBeVisible();
    await shoot(s, 'artifact-link-focus', () => chip(LONG_TITLE).focus());
  });
});

// ---- G1 and G7 in the app: E0a's round trip ------------------------------------------------------------------------

test('the SDK MCP round trip: the app answers the engine’s handshake with the eighteen tools and refuses the probe’s own tool', async () => {
  // The probe's journal: its scratch directory is the engine cwd, and from seq 96 on it holds at the probe's own writes,
  // which the app never makes (M1's decisions), so the case ends after the first turn.
  await scene({ titles: ['E1 tools: round trip'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, ROUNDTRIP);
    await allowNext(s, id); // mcp__maws__echo_file (seq 63)
    await idle(s, id);

    const rows = s.journal(id);
    const handshake = rows.filter((r) => r.direction === 'out' && (r.frame as Frame).type === 'control_response').map((r) => (r.frame as { response: { response?: { mcp_response?: { result?: { tools?: { name: string; annotations: unknown }[]; serverInfo?: { name: string } } } } } }).response.response?.mcp_response?.result).filter((r) => r !== undefined);
    expect(handshake.find((r) => r.serverInfo)?.serverInfo?.name).toBe('maws');
    expect(handshake.find((r) => r.tools)?.tools?.map((t) => [t.name, t.annotations])).toEqual([
      ['ask', { title: 'Ask questions', readOnlyHint: true, openWorldHint: false }],
      ['show_pane', { title: 'Show pane', readOnlyHint: true, openWorldHint: false }],
      // E2: the artifact tools, listed from the first `tools/list`; the two writers are not read-only, so the engine never
      // batches them (E2 execution document, Decision Logs 3 and 4)
      ['artifact_create', { title: 'Create artifact', readOnlyHint: false, openWorldHint: false }],
      ['artifact_list', { title: 'List artifacts', readOnlyHint: true, openWorldHint: false }],
      ['artifact_screenshot', { title: 'Screenshot artifact', readOnlyHint: true, openWorldHint: false }],
      // E4c's six browser tools left on 2026-10-08 (P1 A-54): none listed. P3-A (M6): artifact_update retired into
      // artifact_publish, and the namespace's other tools appended
      ['artifact_describe_type', { title: 'Describe artifact kind', readOnlyHint: true, openWorldHint: false }],
      ['artifact_read', { title: 'Read artifact', readOnlyHint: true, openWorldHint: false }],
      ['artifact_publish', { title: 'Publish artifact', readOnlyHint: false, openWorldHint: false }],
      ['artifact_upload_asset', { title: 'Upload artifact asset', readOnlyHint: false, openWorldHint: false }],
      ['artifact_list_assets', { title: 'List artifact assets', readOnlyHint: true, openWorldHint: false }],
      ['artifact_export', { title: 'Export artifact', readOnlyHint: false, openWorldHint: false }],
      // P3-E (E2 M2, ledger X25): the dashboard's dataset writer, listed after A's tools and before B's; not read-only
      ['artifact_dataset', { title: 'Bind dashboard dataset', readOnlyHint: false, openWorldHint: false }],
      // P3-B (M7): the document tools, appended after A's
      ['artifact_edit', { title: 'Edit document', readOnlyHint: false, openWorldHint: false }],
      ['artifact_comments', { title: 'List document comments', readOnlyHint: true, openWorldHint: false }],
      ['artifact_reply', { title: 'Reply to a document comment', readOnlyHint: false, openWorldHint: false }],
      ['artifact_resolve', { title: 'Resolve a document comment', readOnlyHint: false, openWorldHint: false }],
      // P4-B4 (X33): the search tool, after B's; read-only
      ['artifact_search', { title: 'Search artifacts', readOnlyHint: true, openWorldHint: false }],
      // UX wave U10b (M4, §C.1): the agent's delete of its own draft, last, the one tool annotated destructive
      ['artifact_delete', { title: 'Delete artifact', readOnlyHint: false, destructiveHint: true, openWorldHint: false }],
    ]);
    const [echo] = mcpCalls(rows);
    expect(mcpResultOf(rows, echo!.requestId)).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.unknownTool('echo_file', MAWS_TOOL_NAMES) }], isError: true });
    const [init] = ofKind(await s.events(id), 'session.init');
    expect(init!.mcpServers).toContainEqual({ name: 'maws', status: 'connected', source: 'sdk' });
  });
});

// ---- the question sheet's C7, the flip: a new chat is served no ask ---------------------------------------------------
// A new chat at the factory default, whose question tool is MAWS's `ask`, is served the engine's in its place (no seam:
// MAWS_E2E_SERVE_ASK is unset), and on this build's host, which lists engine.questionSheet, with the run's sminos home
// named, it is a sheet launch. Its one launch, the spine's, plays the round trip above through the replay seam
// (MAWS_E2E_REPLAY_FIXTURES), so the host's own server answers the engine's handshake from the set served: every tool but
// `ask`, and the probe's own tool refused naming those. Nothing stored is rewritten, so the record holds what was served.
test('the flip: a new chat at the default set is served no ask: its spawn row, its line and its record say so, and the host’s tools/list and refusal name every tool but ask', async () => {
  const scratch = scratchProject({ titles: [], label: 'c7-flip' });
  // the folder trusted, so the start takes no bootstrap; the recording made no mode change
  writeFileSync(join(scratch.config, '.claude.json'), `${JSON.stringify({ projects: { [scratch.repo]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
  writeFileSync(join(scratch.config, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
  try {
    const s = await launchScene(scratch, undefined, { MAWS_E2E_REPLAY_FIXTURES: ROUNDTRIP });
    try {
      const { page } = s;
      value(await invoke(page, 'settings.set', { gateway: { defaultRoute: 'direct' } })); // no relay in the run
      const id = value(await invoke(page, 'session.create', { projectId: null, location: { kind: 'directory', path: s.repo } })).appSessionId;
      value(await invoke(page, 'session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } }));
      const wanted = value(await invoke(page, 'session.intent.get', { appSessionId: id }))!.mawsTools ?? FULL_MAWS_TOOL_SET;
      expect(wanted.question, 'the intent asks for MAWS’s ask, the factory default').toBe('maws');
      const prompt = fixtureIdentity(ROUNDTRIP).firstPrompt!;
      expect(value(await invoke(page, 'session.start', { appSessionId: id, message: { content: prompt.content as string, display: prompt.display }, options: {} }))).toMatchObject({ status: 'starting' });

      const served = MAWS_TOOL_NAMES.filter((name) => name !== 'ask');
      type Listed = { response: { response?: { mcp_response?: { result?: { tools?: { name: string }[] } } } } };
      const listed = () =>
        s.journal(id).flatMap((r) => (r.direction === 'out' && (r.frame as Frame).type === 'control_response' ? [(r.frame as Listed).response.response?.mcp_response?.result?.tools?.map((t) => t.name)] : [])).find((names) => names !== undefined) ?? null;
      await expect.poll(listed, { timeout: 30_000, message: 'the host answers the engine’s tools/list' }).toEqual(served);
      const spawn = s.journal(id).find((r) => r.direction === 'meta' && (r.frame as Frame).event === 'spawn')!.frame as { args: string[]; envKeys: string[]; mawsTools?: unknown };
      const set = { ...FULL_MAWS_TOOL_SET, question: 'engine' as const };
      expect(spawn.mawsTools, 'the spawn row: the default with the engine’s question tool').toEqual(set);
      expect(spawn.args, 'no --disallowedTools AskUserQuestion: the engine’s own question tool stays').not.toContain('--disallowedTools');
      expect(spawn.args, 'no --allowedTools mcp__maws__ask').not.toContain('--allowedTools');
      expect(spawn.envKeys, 'a sheet launch').toContain('MAWS_QUESTION_SHEET');
      expect(value(await invoke(page, 'session.get', { appSessionId: id }))!.mawsTools, 'the record holds the set served').toEqual(set);

      // the probe's own tool (seq 63), allowed: the server refuses it naming the tools it lists
      const requests = async () => ofKind(value(await invoke(page, 'session.events', { appSessionId: id, afterSeq: null, limit: null })).events, 'permission.requested');
      await expect.poll(async () => (await requests()).length, { timeout: 30_000, message: 'the probe’s tool asks its permission' }).toBe(1);
      const [request] = await requests();
      value(await invoke(page, 'session.answer', { appSessionId: id, requestId: request!.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
      await idle(s, id);
      const rows = s.journal(id);
      const [echo] = mcpCalls(rows);
      expect(mcpResultOf(rows, echo!.requestId)).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.unknownTool('echo_file', served) }], isError: true });
      expect(metaEvents(rows), 'the replay followed its recording').not.toContain('replay_mismatch');
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// ---- P3-B (M7): the document tools through the real server --------------------------------------------------------

// E2's recorded artifact session (`pass3/p1-maws-artifacts`, as `e2e:deliverables` replays it) with its five `maws` calls
// made a document's: a create from the kind's markdown, the kind's guide, a batch, a batch from a stale base whose quote
// is intact, and a half-invalid batch whose second op quotes text the first batch changed. The host's tool server
// answers each against the real store; the engine's recorded results and the model's words are never asserted.
const ARTIFACTS = `${PASS3}/p1-maws-artifacts.jsonl`;
const DOCUMENT_MARKDOWN = '# Plan ^h1\n\nThe review is scheduled for Friday. ^p1\n\nThe owner signs off after it. ^p2';

test('the document tools on the real server: a document from markdown, its guide, a batch, a stale base with an intact quote applying, a half-invalid batch refused naming the block with nothing written', async () => {
  const repo = recordedCwd(ARTIFACTS);
  const rev0 = FIRST_CREATED_REVISION; // P3-D: the seeded defaults take the first log rows (the P3 spec's Decision Log 67); derived, never a literal
  const replayed = asDocumentReplay(
    ARTIFACTS,
    [
      { name: 'artifact_create', input: { kind: 'document', title: 'Plan', handle: 'dash', content: DOCUMENT_MARKDOWN } },
      { name: 'artifact_describe_type', input: { kind: 'document' } },
      { name: 'artifact_edit', input: { artifact: 'dash', baseRevision: rev0, ops: [{ op: 'replace_text', block: 'p1', old: 'scheduled for Friday', new: 'moved to Monday' }] } },
      { name: 'artifact_edit', input: { artifact: 'dash', baseRevision: rev0, ops: [{ op: 'replace_text', block: 'p2', old: 'The owner signs off', new: 'The lead signs off' }] } },
      { name: 'artifact_edit', input: { artifact: 'dash', baseRevision: rev0, ops: [{ op: 'insert', after: 'h1', markdown: 'Would land first.' }, { op: 'replace_text', block: 'p1', old: 'scheduled for Friday', new: 'set for Tuesday' }] } },
    ],
    'document',
  );
  const existed = existsSync(repo);
  mkdirSync(repo, { recursive: true });
  try {
    await scene({ titles: ['P3-B: document tools'], repo }, async (s) => {
      const [id] = s.ids;
      await show(s, id);
      await replay(s, id, replayed);
      for (let k = 0; k < 7; k++) await allowNext(s, id); // Write, the create, the guide, Edit, the three batches
      await idle(s, id);

      const rows = s.journal(id);
      const calls = mcpCalls(rows);
      expect(calls.map((c) => c.name)).toEqual(['artifact_create', 'artifact_describe_type', 'artifact_edit', 'artifact_edit', 'artifact_edit']);
      const answer = (k: number) => mcpResultOf(rows, calls[k]!.requestId)!;
      const json = (k: number) => {
        const result = answer(k);
        expect(result.isError, resultText(result)).toBeUndefined();
        return JSON.parse(resultText(result)) as Record<string, unknown>;
      };
      expect(json(0)).toMatchObject({ status: 'created', kind: 'document', title: 'Plan', handle: 'dash', revision: rev0 }); // P3-D
      const described = json(1) as { kind: string; guide: string; format: string };
      expect(described.kind).toBe('document');
      expect(described.guide.startsWith('# Document: guide')).toBe(true);
      expect(described.format).toContain('## Limits');
      const first = json(2) as { revision: number; results: { line: string }[] };
      expect(first.revision).toBe(rev0 + 1); // P3-D
      expect(first.results.map((r) => r.line)).toEqual(['replaced 1 occurrence(s) in ^p1']);
      // a stale baseRevision whose quote is intact applies (quote validation, Decision Log 34)
      expect(json(3)).toMatchObject({ status: 'edited', revision: rev0 + 2 }); // P3-D
      // a quote the first batch changed: refused naming the block with its current text, the valid insert not written
      const refused = answer(4);
      expect(refused.isError).toBe(true);
      const refusal = JSON.parse(resultText(refused).slice(resultText(refused).indexOf(' {"reason":') + 1)) as Record<string, unknown>;
      expect(refusal).toMatchObject({ reason: 'notFound', opIndex: 1, liveRevision: rev0 + 2 }); // P3-D
      expect(refusal.candidates).toContainEqual({ id: 'p1', text: 'The review is moved to Monday.' });
    });
  } finally {
    if (!existed) rmSync(repo, { recursive: true, force: true });
  }
});

// P3-B (M9 fix wave 2): the agent's export of a document through the real server: the same recording's five `maws`
// calls made a create from markdown and four `artifact_export` calls, one per format, each answered by main's export
// service through the document exporters this child registers (Markdown, HTML, DOCX, and a PDF on A4).
test('the agent exports a document through the real server: Markdown, HTML, DOCX and a PDF on A4, each written by the document exporters', async () => {
  const repo = recordedCwd(ARTIFACTS);
  const replayed = asDocumentReplay(
    ARTIFACTS,
    [
      { name: 'artifact_create', input: { kind: 'document', title: 'Plan', handle: 'plan', content: DOCUMENT_MARKDOWN } },
      { name: 'artifact_export', input: { artifact: 'plan', format: 'md' } },
      { name: 'artifact_export', input: { artifact: 'plan', format: 'html' } },
      { name: 'artifact_export', input: { artifact: 'plan', format: 'docx' } },
      { name: 'artifact_export', input: { artifact: 'plan', format: 'pdf', pageSize: 'a4' } },
    ],
    'document-export',
  );
  const existed = existsSync(repo);
  mkdirSync(repo, { recursive: true });
  try {
    await scene({ titles: ['P3-B: document export'], repo }, async (s) => {
      const [id] = s.ids;
      await show(s, id);
      await replay(s, id, replayed);
      for (let k = 0; k < 7; k++) await allowNext(s, id); // Write, the create, the four exports' cards as recorded, Edit
      await idle(s, id);
      const rows = s.journal(id);
      const calls = mcpCalls(rows);
      expect(calls.map((c) => c.name)).toEqual(['artifact_create', 'artifact_export', 'artifact_export', 'artifact_export', 'artifact_export']);
      const exported = (k: number) => {
        const result = mcpResultOf(rows, calls[k]!.requestId)!;
        expect(result.isError, resultText(result)).toBeUndefined();
        return JSON.parse(resultText(result)) as { status: string; format: string; path: string };
      };
      const md = exported(1);
      expect(md).toMatchObject({ status: 'exported', format: 'md' });
      expect(readFileSync(md.path, 'utf8')).toContain('The review is scheduled for Friday.');
      expect(readFileSync(md.path, 'utf8')).not.toMatch(/\^[0-9a-z]{2,}/); // no block ids in the file
      expect(readFileSync(exported(2).path, 'utf8').startsWith('<!doctype html>')).toBe(true);
      expect(readFileSync(exported(3).path).subarray(0, 2).toString('latin1')).toBe('PK');
      const pdf = readFileSync(exported(4).path);
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString('latin1'));
      expect(box && [Math.round(Number(box[1])), Math.round(Number(box[2]))], 'an A4 page, in points').toEqual([595, 842]);
    });
  } finally {
    if (!existed) rmSync(repo, { recursive: true, force: true });
  }
});
