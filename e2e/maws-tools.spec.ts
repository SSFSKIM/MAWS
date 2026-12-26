// The `maws` tools' e2e group (docs/doperpowers/plans/2026-10-05-e1-tool-server.md, M5; P1 spec §9 E1): the paths that need
// the whole product, replayed through C3's replay transport (MAWS_ENGINE_REPLAY=1), and no more. The host's tool server
// runs for real against the replay: it answers the engine's calls, holds a blocking ask until the person submits, and
// bridges `show_pane` to the renderer, which opens the pane and answers. What each tool answers, how a call is refused and
// what a form does are proven by the units beside them (src/engine-host/session-maws.test.ts,
// src/engine-host/tool-server/, src/renderer/src/tools/maws/ask/AskSheetTool.test.tsx).
// The blocking ask is `pass3/p1-maws-ask-blocking` with `blocking` stated (`askFixture`, which says why the replay still
// holds); the pane case is a checked-in copy of `pass3/p1-maws-show-pane` with its retired `deliverable` pane renamed
// `artifact` (`e2e/fixtures/derived/`, its provenance in its first row), its closing reply rewritten to hold links.
// The replay matches a `control_response` by request id and behaviour only and a `user` frame by type, so what the form
// submits is asserted on the journal's own rows, never on the model's recorded words. Every case seeds a scratch config
// home with one transcript per session so C4 indexes the scratch directory as a project (the ask's repository list) and
// the sidebar shows the session; no engine runs.
// The replayed launch is the host's own (`session.launch` with no set of tools: the full set), so `ask` is served here,
// which no new session is since the question sheet's C7 (src/services/sessions/served-set.ts).
// Runs under `pnpm e2e:tools` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import type { AskAnswer } from '@shared/maws/tools';
import { addressed, localRef } from './support/address';
import { invoke, value } from './support/c7-replay';
import {
  allowNext, askFixture, clearToasts, fixtureRows, idle, mcpCalls, mcpResultOf, ofKind, PASS3, recordEvents, replay, resultText, scene as sharedScene, show, type Frame, type McpResult, type Scene,
} from './support/maws-tools';
import { mainTabById, surface } from './support/shell';
import { showView, waitingRow } from './support/sidebar';

const ASK_BLOCKING = `${PASS3}/p1-maws-ask-blocking.jsonl`;
// Board ticket 420 (the tool-choice plan's M2): the blocking recording's call carries no `blocking`, which a live call
// must now say, so it is replayed with the call's own arguments and `blocking: true` (askFixture), as its sitting asked
const ASK_BLOCKING_ARGS = { ...mcpCalls(fixtureRows(ASK_BLOCKING)).find((call) => call.name === 'ask')!.args, blocking: true };
const SHOW_PANE = 'e2e/fixtures/derived/p1-maws-show-pane-artifact.jsonl'; // derived, not recorded: pass3/p1-maws-show-pane with its retired `deliverable` pane renamed `artifact`, the pane the host serves now

test.describe.configure({ timeout: 120_000 });

// ---- the scene (support/maws-tools.ts): a scratch project with an `assets` folder, the product app over the replay ----

const scene = (opts: { titles: string[] }, body: (s: Scene) => Promise<void>) => sharedScene({ ...opts, folders: ['assets'], label: 'e1-tools' }, body);

const sheetOf = (s: Scene) => s.panel.locator('[data-ask-sheet]');
const sectionOf = (sheet: Locator, questionId: string) => sheet.locator(`section[data-question-id="${questionId}"]`);
const capsuleOf = (s: Scene) => s.pane.locator('section.transcript-ask');
const formOf = (s: Scene) => capsuleOf(s).locator('.transcript-ask-form [data-hover-ask]'); // UX wave U1b: a waiting ask's form stands in its capsule's row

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

// ---- G3, G6 and the attention item: a blocking ask, held by the host across a reload of the window ---------------------

test('a blocking ask: its form waits in the capsule’s row with every modality and no sheet opens; a reload brings it back from the host; it is a question on the Overview card and under Needs attention; Submit in the row answers it, and after another reload the capsule reopens it read-only', async () => {
  await scene({ titles: ['E1 tools: blocking ask'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    await replay(s, id, askFixture(s.scratch.root, ASK_BLOCKING, ASK_BLOCKING_ARGS));
    await allowNext(s, id); // mcp__maws__ask (seq 129)

    const capsule = capsuleOf(s);
    await expect(capsule).toHaveAttribute('data-ask-state', 'pending');
    const [opened] = ofKind(await s.events(id), 'maws.ask.opened');
    await expect(capsule).toHaveAttribute('data-ask-id', opened!.askId);
    const form = formOf(s);
    await expect(form).toHaveAttribute('data-hover-ask', opened!.askId);

    // the window reloaded mid-ask: the host still holds the ask, and the row holds the form again
    await s.page.reload();
    await recordEvents(s.page);
    await expect(form, 'the row holds the form again, read from the host').toHaveAttribute('data-hover-ask', opened!.askId, { timeout: 20_000 });
    expect(value(await invoke(s.page, 'maws.asks.list', { appSessionId: id as never })).asks).toMatchObject([{ askId: opened!.askId, blocking: true }]);
    await expect(form.locator('section[data-question-id]')).toHaveCount(5);
    await expect(sheetOf(s), 'no sheet opens by itself').toHaveCount(0);

    // the attention item: under Needs attention, and on the session's Overview card
    await showView(s.page, 'Attention');
    const questionRow = waitingRow(s.page, await addressed(s.page, id), 'Question');
    await expect(questionRow).toHaveCount(1);
    const items = async () => value(await invoke(s.page, 'attention.list', undefined)).filter((item) => item.appSessionId === id).map((item) => [item.kind, item.state, item.request.requestId]);
    await expect.poll(items).toEqual([['question', 'pending', opened!.requestId]]);
    await s.maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
    const overview = s.page.locator('[data-region="main"]').getByRole('dialog', { name: 'Overview' });
    await expect(overview.getByRole('article').filter({ hasText: 'Questions from the agent' })).toHaveCount(1);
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
    await sectionOf(form, 'q5').getByRole('radio', { name: 'repo' }).click(); // the scratch project
    await sectionOf(form, 'q5').getByRole('button', { name: 'Decide for me' }).click();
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
    await expect(form, 'the form leaves the row with its request').toHaveCount(0);
    await expect(questionRow, 'the attention item went at Submit').toHaveCount(0);
    await idle(s, id);

    // reloaded again: the answered capsule's top row opens the ask read-only
    await s.page.reload();
    await expect(capsule).toHaveAttribute('data-ask-state', 'answered', { timeout: 20_000 });
    await capsule.locator('button.transcript-ask-top').click();
    const readOnly = sheetOf(s).locator('[data-ask-readonly]');
    await expect(readOnly).toBeVisible();
    await expect(sectionOf(readOnly, 'q1')).toContainText('Blue');
    await expect(sectionOf(readOnly, 'q3')).toContainText('Skipped');
    await expect(sheetOf(s).getByRole('button', { name: /^Submit/ })).toHaveCount(0);
  });
});

// ---- G5, and P3-F wave S (F14, the owner's obs 2): show_pane, then the artifacts the agent's reply links ----------------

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

test('show_pane opens the Terminal in the panel, and the retired artifact pane and an unknown pane are refused; then an artifact link in the reply: a click opens it in the panel’s Artifacts tool, an id no record answers to opens the not-found notice, a drag selects and opens nothing, ⌘-click opens it in its main tab, and a click then shows that tab', async () => {
  await scene({ titles: ['P3-F: artifact links'] }, async (s) => {
    const [id] = s.ids;
    await show(s, id);
    const { artifact } = value(await invoke(s.page, 'artifacts.create', { kind: 'document', title: 'Linked plan' }));
    const GONE = '00000000-0000-4000-8000-00000000f14a';
    await replay(s, id, replyFixture(s.scratch.root, SHOW_PANE, `The plan is [Linked plan](maws-artifact:${artifact.id}); the old one was [Old notes](maws-artifact:${GONE}).`));
    await allowNext(s, id); // terminal (seq 68)
    await expect(surface(s.page, 'terminal')).toBeVisible();
    await allowNext(s, id); // artifact (seq 85; the recording's deliverable, renamed in the derived fixture)
    await allowNext(s, id); // nope (seq 100)
    await idle(s, id);

    // what the host answered: the renderer's Terminal, then its own two refusals
    const calls = mcpCalls(s.journal(id));
    expect(calls.map((c) => c.args)).toEqual([{ pane: 'terminal' }, { pane: 'artifact', target: 'none' }, { pane: 'nope' }]);
    const results = calls.map((c) => mcpResultOf(s.journal(id), c.requestId)!);
    expect(JSON.parse(resultText(results[0]!))).toMatchObject({ status: 'shown', pane: 'terminal', opened: { kind: 'panel-tool', toolId: 'terminal' } });
    expect(results.map((result) => result.isError ?? false)).toEqual([false, true, true]);

    const chip = (name: string) => s.pane.locator('[data-chip="artifact"]').filter({ hasText: name });
    // a click: the panel's Artifacts tool on its record, the transcript still in front
    await chip('Linked plan').click();
    const record = s.panel.locator(`[data-artifact-record="${artifact.id}"]`);
    await expect(record).toBeVisible();
    await expect(chip('Linked plan')).toBeVisible();

    // an id no record answers to: the record's not-found notice (library/copy.ts; the e2e project lists no renderer copy module)
    await chip('Old notes').click();
    const gone = s.panel.locator(`[data-artifact-record="${GONE}"]`);
    await expect(gone.getByText('This artifact isn’t in the library.')).toBeVisible();

    // UX wave U6d (A14.6): a drag across the mention's words selects them and opens nothing: the side column still shows the
    // record above here, and at the end of the case
    const words = (await chip('Linked plan').boundingBox())!;
    const y = words.y + words.height / 2;
    await s.page.mouse.move(words.x + 12, y); // past the first letter: Chromium starts no selection from its left half, whose caret is before the link
    await s.page.mouse.down();
    await s.page.mouse.move(words.x + words.width - 4, y, { steps: 6 });
    await s.page.mouse.up();
    expect(await s.page.evaluate(() => document.getSelection()?.toString() ?? ''), 'the drag selects').not.toBe('');
    await expect(gone, 'and opens nothing').toBeVisible();
    await s.page.evaluate(() => document.getSelection()?.removeAllRanges());

    // ⌘-click: the artifact in a main tab of its own
    await chip('Linked plan').click({ modifiers: ['Meta'] });
    const linkedTab = mainTabById(s.page, `artifact:${await localRef(s.page)}:${artifact.id}`);
    await expect(linkedTab).toHaveAttribute('aria-selected', 'true');
    await expect(s.page.locator(`[data-region="main"] [data-artifact-tab="${artifact.id}"]`)).toBeVisible();
    await show(s, id); // the session's tab selected again; the main tab stays in the strip

    // A14.4: with the artifact open as a main tab, a click on its mention brings that tab forward, and nothing changes
    // beside the chat
    await chip('Linked plan').click();
    await expect(linkedTab).toHaveAttribute('aria-selected', 'true');
    await show(s, id);
    await expect(gone, 'the side column shows what it showed').toBeVisible();
    await expect(record).toHaveCount(0);
  });
});
