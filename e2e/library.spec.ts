// The library in utility mode (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4 Proves; `pnpm e2e:library`):
// against the live engine host through P3-A's IPC and its test writer (an agent stand-in), the Artifacts page shows what
// `artifacts.create` and the writer made; search finds a word in a document's text and in an HTML page; Pin, a Space made
// and an artifact moved into it, Rename and Delete each land. M6b: a profile with X12 records and an index at version 9
// upgrades into the library. UX wave U7b: a transcript keeps its scroll offset across a page and Back. UX wave U10b (M5,
// A4): an agent deletes its own draft while a tab shows it: the transcript's row, the Library without it, the tab's notice
// over an editor that takes no keystroke, and the row's Undo bringing it back.
// `pnpm e2e:library` silences node:sqlite's ExperimentalWarning (the upgrade case opens the index file).
import { showChat } from './support/chat';
import { activeMainTab, backToTabs, openAppDestination } from './support/shell';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ADDED_COLUMNS, ADDED_TABLES, MIGRATIONS } from '../src/services/index/migrations';
import { launchMaws, type MawsLaunch } from './support/launch';
import { ownTitles } from './support/library';
import { DRAFTER, FIRST_REPLY, invoke, openDraftCase, PARENT, startSessionCase, value } from './support/library-session'; // UX wave U10b: DRAFTER, openDraftCase
import { AgentSeam } from './support/dashboards'; // UX wave U10b: the agent's draft, made by its session's own tools
import { SideJournal } from './support/side-replay'; // UX wave U7b
import { closeScene, launchScene, scratchProject, seedArtifact, seedRecord, show, viewerOf, type Scratch } from './support/maws-tools'; // M6b

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

async function ok<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const result = (await page.evaluate(([n, i]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke(n as string, i), [name, input] as const)) as Result<T>;
  if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}

// An HTML page made through the bridge (its bytes are built in the page: a Uint8Array does not cross `evaluate`).
async function createHtml(page: Page, title: string, html: string): Promise<{ id: string }> {
  const result = (await page.evaluate(
    ([t, h]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke('artifacts.create', { kind: 'html', title: t, content: { bytes: new TextEncoder().encode(h), name: 'index.html' } }),
    [title, html] as const,
  )) as Result<{ artifact: { id: string } }>;
  if (!result.ok) throw new Error(`artifacts.create failed: ${result.error.message}`);
  return result.value.artifact;
}

async function hostState(page: Page): Promise<{ state: string; pid: number | null }> {
  return ok(page, 'engine.hostState');
}

const AGENT = 'app-e2e-library-agent';
let launch: MawsLaunch | null = null;
let scratch: string | null = null;
const cleanups: (() => Promise<void>)[] = []; // a session case's

test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  await launch?.cleanup();
  launch = null;
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = null;
});

test('the library lists what the person and an agent made, finds a word inside a document and a page, pins, files into a Space, renames and deletes', async () => {
  test.setTimeout(120_000);
  scratch = mkdtempSync(join(tmpdir(), 'maws-e2e-library-'));
  const filePath = join(scratch, 'budget.csv');
  writeFileSync(filePath, 'month,amount\nOctober,1200\n');
  launch = await launchMaws();
  const { page } = launch;
  await expect.poll(async () => (await hostState(page)).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');

  // what the owner and an agent made
  const pricing = await createHtml(page, 'Pricing page', '<html><head><style>.quokka-style{}</style></head><body><h1>Plans</h1><p>Every quokka plan is billed monthly.</p></body></html>');
  const { artifact: budget } = await ok<{ artifact: { id: string } }>(page, 'artifacts.create', { kind: 'file', title: 'budget.csv', content: { path: filePath } });
  const { artifact: plan } = await ok<{ artifact: { id: string } }>(page, 'artifacts.create', { kind: 'document', title: 'Launch plan' });
  await ok(page, 'artifacts.testWrite', {
    artifactId: plan.id, opId: 'lib-1', appSessionId: AGENT,
    ops: [{ op: 'insertText', index: 0, text: 'The launch waits for the zebra review on Friday.' }],
  });

  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  const library = page.locator('[data-library]');
  const row = (title: string): Locator => library.getByRole('article', { name: title, exact: true });
  const titles = () => ownTitles(page, library); // without the seeded design systems (P3-D)
  for (const title of ['Pricing page', 'budget.csv', 'Launch plan']) await expect(row(title)).toBeVisible({ timeout: 15_000 });
  const headings = () => library.getByRole('heading', { level: 2 }).allTextContents();

  // search: a word inside the document's text (indexed once its revision settles), and inside the HTML page's body
  const search = library.getByRole('searchbox', { name: 'Search artifacts' });
  await search.fill('zebra');
  await expect.poll(titles, { timeout: 15_000, message: 'the document’s text is searchable' }).toEqual(['Launch plan']);
  await search.fill('quokka plan');
  await expect.poll(titles, { timeout: 15_000, message: 'the page’s text is searchable, its style is not' }).toEqual(['Pricing page']);
  await search.fill('quokka-style');
  await expect(library.getByText('No artifacts match “quokka-style”.')).toBeVisible();
  await search.fill('');

  // Pin moves the row into Pinned
  await row('Launch plan').getByRole('button', { name: 'Actions for Launch plan' }).click();
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await expect.poll(headings).toEqual(['Make something new', 'Pinned', 'Today']);
  await expect.poll(async () => (await titles())[0]).toBe('Launch plan');
  await library.getByRole('radio', { name: 'Pinned' }).click();
  await expect.poll(titles).toEqual(['Launch plan']);
  await library.getByRole('radio', { name: 'All' }).click();

  // a Space made, an artifact moved into it, named on its row
  await library.getByRole('button', { name: 'New Space' }).click();
  const sheet = page.getByRole('dialog', { name: 'New Space' });
  await sheet.getByRole('textbox', { name: 'Name' }).fill('Research');
  await sheet.getByRole('button', { name: 'Create' }).click();
  await expect(sheet).toBeHidden();
  await row('budget.csv').getByRole('button', { name: 'Actions for budget.csv' }).click();
  await page.getByRole('menuitem', { name: 'Move to Space' }).hover();
  await page.getByRole('menuitemradio', { name: 'Research' }).click();
  await expect(row('budget.csv').getByRole('button', { name: 'Research' })).toBeVisible();

  // Rename through its sheet, and Delete after its confirmation, each shown once the host's event reached the index
  await row('Pricing page').getByRole('button', { name: 'Actions for Pricing page' }).click();
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename artifact' });
  await rename.getByRole('textbox', { name: 'Title' }).fill('Pricing, 2027');
  await rename.getByRole('button', { name: 'Rename' }).click();
  await expect(row('Pricing, 2027')).toBeVisible();
  expect(await ok<{ artifact: { title: string } }>(page, 'artifacts.get', { artifactId: pricing.id })).toMatchObject({ artifact: { title: 'Pricing, 2027' } });
  await row('budget.csv').getByRole('button', { name: 'Actions for budget.csv' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('dialog', { name: 'Delete “budget.csv”?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(row('budget.csv')).toHaveCount(0);
  // UX wave U10b (§C.5): a deleted artifact's answer says so, `undoable` only for an agent's delete (a person's here)
  expect(await ok(page, 'artifacts.get', { artifactId: budget.id })).toEqual({ artifact: null, deleted: { title: 'budget.csv', kind: 'file', undoable: false } });
  await expect.poll(titles).toEqual(['Launch plan', 'Pricing, 2027']);
  expect(launch.consoleErrors()).toEqual([]);
});

// The index's schema (every table, index and trigger, the FTS shadow tables included) and its version.
function schemaOf(db: DatabaseSync): { version: unknown; objects: unknown[] } {
  return {
    version: (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
    objects: db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all(),
  };
}

// An index at version 9 as an install before P3-L left it: restore the browser's three tables (5 to 7), which P5 O3-A's
// migration 14 moved to the browser's own database, and drop P5 O6 M5's org columns (13), the library tables (10/11) and
// UX1-B's conversation search (12), checked against migrations 1 to 9.
function rewindIndexTo9(path: string): void {
  const db = new DatabaseSync(path);
  try {
    expect(schemaOf(db).version, 'the first launch left the index at 15').toBe(15);
    for (const migration of MIGRATIONS.filter((m) => m.version >= 5 && m.version <= 7)) db.exec(migration.sql);
    db.exec('ALTER TABLE projects DROP COLUMN org_smns_id; ALTER TABLE projects DROP COLUMN org_source; ALTER TABLE projects DROP COLUMN org_name; ALTER TABLE projects DROP COLUMN org_key;');
    db.exec('DROP TRIGGER session_text_delete; DROP TABLE session_text_chunks; DROP TABLE session_text_state; DROP TABLE session_text;');
    db.exec('DROP TABLE library_text; DROP TABLE library_links; DROP TABLE library_artifacts; DROP TABLE library_spaces; PRAGMA user_version = 9;');
    const template = new DatabaseSync(':memory:');
    try {
      for (const migration of MIGRATIONS.filter((m) => m.version <= 9)) template.exec(migration.sql);
      // the opener makes every ADDED_TABLES entry at any version, with its indexes (P5 O8 M7b), which a rewind leaves in place as the build before keeps them
      for (const added of ADDED_TABLES) template.exec(added.sql);
      // Only tables that survive the rewind keep their added columns. For example, session_text_chunks starts at v12.
      const present = template.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
      for (const { table, column, definition } of ADDED_COLUMNS) {
        if (present.get(table)) template.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
      template.exec('PRAGMA user_version = 9');
      expect(schemaOf(db), 'the rewound index is a version-9 index').toEqual(schemaOf(template));
    } finally {
      template.close();
    }
  } finally {
    db.close();
  }
}

// ---- M6b: the X12 upgrade ---------------------------------------------------------------------------------------------

// A profile as a build before P3-L left it: X12 deliverable records under `<userData>/deliverables/`, an index at
// version 9, and an engine transcript whose send_file call was answered with an X12 record's id (E1's answer, in the
// engine's own record of the call: what a relaunch draws the transcript from). The first launch makes the profile (its
// index and the two sessions); between the launches the records are written and the index rewound, so the second
// launch upgrades the index and its host imports the records at its start: the library shows a File and an HTML
// artifact with their sessions, and the transcript's delivery row opens the File artifact the record became.
function seedSendFile(scratch: Scratch, engineSessionId: string, path: string, recordId: string): void {
  const transcript = join(scratch.config, 'projects', scratch.repo.replace(/[^a-zA-Z0-9]/g, '-'), `${engineSessionId}.jsonl`);
  const first = JSON.parse(readFileSync(transcript, 'utf8').split('\n')[0]!) as { uuid: string };
  const common = { isSidechain: false, cwd: scratch.repo, sessionId: engineSessionId, version: '2.1.291', userType: 'external' };
  const toolUseId = 'toolu_01UpgradeSendFile0000000';
  const call = {
    ...common, parentUuid: first.uuid, type: 'assistant', uuid: randomUUID(), timestamp: '2026-10-06T00:00:05.000Z',
    message: { id: 'msg_01UpgradeSendFile', type: 'message', role: 'assistant', model: 'claude-haiku-4-5-20251001', content: [{ type: 'tool_use', id: toolUseId, name: 'mcp__maws__send_file', input: { files: ['hello.txt'] } }], stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
  };
  const answer = JSON.stringify({ status: 'delivered', deliverables: [{ id: recordId, path, name: 'hello.txt' }] });
  const result = {
    ...common, parentUuid: call.uuid, type: 'user', uuid: randomUUID(), timestamp: '2026-10-06T00:00:06.000Z', sourceToolAssistantUUID: call.uuid,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: answer }] }] },
  };
  appendFileSync(transcript, `${JSON.stringify(call)}\n${JSON.stringify(result)}\n`);
}

test('a profile with X12 records and an index at version 9 launches into a library of File and HTML artifacts with their sessions, and a transcript delivery row opens the artifact', async () => {
  test.setTimeout(180_000);
  const project = scratchProject({ titles: ['L: delivered here', 'L: the other session'], label: 'p3l-upgrade' });
  try {
    const path = join(project.repo, 'hello.txt');
    writeFileSync(path, 'HELLO_E1');
    const recordId = randomUUID();
    seedSendFile(project, project.engineIds[0]!, path, recordId);
    const first = await launchScene(project);
    const [here, other] = first.ids;
    await closeScene(first);

    const at = new Date(Date.now() - 3_600_000).toISOString();
    seedRecord(project.userData, { id: recordId, appSessionId: here, kind: 'file', path, title: 'hello.txt', versions: [{ path, at }], createdAt: at });
    const dashboard = seedArtifact(project.userData, other, 'dash', 'Dashboard', ['<!doctype html><html><body><h1 id="heading">DASHBOARD</h1></body></html>'], at);
    rewindIndexTo9(join(project.userData, 'index.sqlite'));

    const second = await launchScene(project, first.ids);
    try {
      const { page } = second;
      await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
      const library = page.locator('[data-library]');
      await expect.poll(async () => (await ownTitles(page, library)).sort(), { timeout: 20_000, message: 'the import filled the library' }).toEqual(['Dashboard', 'hello.txt']);
      const file = library.getByRole('article', { name: 'hello.txt', exact: true });
      await expect(file).toContainText('File');
      await expect(file.getByRole('button', { name: 'L: delivered here', exact: true })).toBeVisible();
      const dashRow = library.getByRole('article', { name: 'Dashboard', exact: true });
      await expect(dashRow).toContainText('HTML page');
      await expect(dashRow.getByRole('button', { name: 'L: the other session', exact: true })).toBeVisible();
      expect(value(await invoke(page, 'artifacts.get', { artifactId: recordId })).artifact!.kind).toBe('file');
      expect(value(await invoke(page, 'artifacts.get', { artifactId: dashboard.id })).artifact!.kind).toBe('html');

      // the transcript's delivery row, naming the X12 record, opens the File artifact the record became
      await show(second, here);
      // UX wave U2b: a delivery row stays in sight in the to-human view and in the full transcript alike
      const name = second.pane.locator('[data-delivery] button.transcript-delivery-open');
      await expect(name).toHaveText('hello.txt', { timeout: 15_000 });
      await name.click();
      await expect(viewerOf(second.panel)).toHaveAttribute('data-artifact-viewer', recordId);
      await expect(viewerOf(second.panel).locator('[data-file-viewer]')).toContainText('HELLO_E1');
    } catch (error) {
      await second.maws.cleanup();
      throw error;
    }
    await closeScene(second);
  } finally {
    rmSync(project.root, { recursive: true, force: true });
  }
});

// UX wave U7b, O-40 (the same document, M8; A7): a destination page keeps the transcript it covers where it was. A
// replayed session whose one reply is long enough to scroll, scrolled up from its end; Customize opens as a page and
// Back returns to the same tab at the same scroll offset. shell.spec.ts's "Settings and a page over a session…"
// proves the rest of the page's return on the nine-sessions stub, which draws no transcript today.
test('a replayed session’s transcript keeps its scroll offset across a page and Back', async () => {
  test.setTimeout(120_000);
  const paragraphs = Array.from({ length: 60 }, (_, n) => `Paragraph ${n + 1} of the long reply: the shell keeps each session’s place while the person moves between the pages beside the sidebar.`);
  const c = await startSessionCase((cwd) => {
    const journal = new SideJournal(PARENT, cwd);
    const prompt = journal.prompt();
    journal.reply(prompt, [FIRST_REPLY, ...paragraphs].join('\n\n'));
    journal.completed(prompt);
    return [journal];
  });
  cleanups.push(c.cleanup);
  const { page } = c;
  const scroller = page.locator('[data-region="main"] [data-transcript-scroller]');
  await expect(scroller.locator('[data-row-id]').first(), 'the transcript’s rows are drawn').toBeVisible();
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight), { message: 'the transcript overflows its pane' }).toBeGreaterThan(0);
  // The offset is read when the wheel's scroll has ended: the scroller's own `scrollend`, which the browser fires once a
  // scroll, smooth or not, has finished (bounded, so a wheel that moved nothing fails here rather than at the timeout).
  await scroller.evaluate((el) => {
    (window as unknown as { __scrollEnded: Promise<number | null> }).__scrollEnded = new Promise((resolve) => {
      el.addEventListener('scrollend', () => resolve(el.scrollTop), { once: true });
      setTimeout(() => resolve(null), 10_000);
    });
  });
  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  const offset = await page.evaluate(() => (window as unknown as { __scrollEnded: Promise<number | null> }).__scrollEnded);
  expect(offset, 'the wheel’s scroll ended').not.toBeNull();
  expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop), 'the transcript scrolled up from its end').toBeGreaterThan(0);
  const front = () => activeMainTab(page).getAttribute('aria-label');
  const tab = await front();
  expect(tab, 'the session’s tab is in front').toBeTruthy();

  await openAppDestination(page, 'Customize');
  await backToTabs(page);
  await expect.poll(front, { message: 'the same tab in front' }).toBe(tab);
  await expect(scroller).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollTop), 'the transcript kept its scroll offset').toBe(offset);
  expect(c.maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
});

// UX wave U10b (M5; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, A4, §C.4, §C.5): the session's own tools
// make its draft (the host's agent seam, as the session), a main tab shows it, and the session's turn deletes it
// (`artifact_delete`, served by the host's real tool server; the journal answers the engine's side as the host does).
// An edit is typed while the window's document port holds its outgoing frames (the e2e window's hold,
// src/renderer/src/artifacts/held-frames.ts), so the host has not seen it when the agent deletes the draft; released, the
// fence refuses it. The transcript's row reads "Deleted Draft plan" with Undo; the Library no longer lists the draft; the
// tab keeps the editor's text under the notice that the last edit is not saved, read-only, and a keystroke changes
// nothing. The row's Undo brings the draft back: the row reads "Restored Draft plan" with Open, the Library lists it,
// the notice goes, the edit typed before the notice is the store's, and the editor takes edits again.
test('an agent deletes its own draft while a tab shows it: the row reads Deleted with Undo, the Library leaves it out, the tab’s notice says an edit typed before it is not saved and holds an editor that takes no keystroke; Undo brings it back, Restored with Open, that edit saved, the editor writable again', async () => {
  const PROMPT = 'Delete the draft plan you made.';
  const REPLY = 'The draft plan is deleted.';
  const drafted = await openDraftCase();
  try {
    const { page, parent, maws } = drafted;
    const agent = new AgentSeam(join(maws.userData, 'dashboard-e2e'));
    const draft = await agent.ok<{ artifactId: string; title: string }>(parent, 'artifact_create', { kind: 'document', title: 'Draft plan', handle: 'draft-plan', content: '# Draft plan\n\nAn agent wrote this first.' });
    expect(draft.title).toBe('Draft plan');

    // the draft in a main tab, from the Library
    await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
    const library = page.locator('[data-library]');
    await library.getByRole('article', { name: 'Draft plan', exact: true }).click({ timeout: 15_000 });
    const tab = page.locator(`[data-region="main"] [data-artifact-tab="${draft.artifactId}"]`);
    const editor = tab.locator('.ProseMirror[data-editor="live"]');
    await expect(editor).toContainText('An agent wrote this first.', { timeout: 20_000 });
    await expect(editor).toHaveAttribute('contenteditable', 'true');

    // an edit the host has not seen: typed while the window's document port holds what it sends
    type Frames = { hold(): void; release(): void; held(): number };
    const frames = (act: 'hold' | 'release' | 'held') => page.evaluate((name) => (window as unknown as { __maws_docFrames: Frames }).__maws_docFrames[name](), act);
    await frames('hold');
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed before the notice.');
    await expect.poll(() => frames('held'), { message: 'the edit’s frames are held' }).toBeGreaterThan(0);

    // the session's turn: its delete, which the host's tool server runs against the store
    const journal = new SideJournal(DRAFTER, drafted.repo.root);
    const prompt = journal.prompt();
    journal.mawsToolCall('artifact_delete', { artifact: draft.artifactId }, { status: 'deleted', artifactId: draft.artifactId, kind: 'document', title: 'Draft plan' }, { asked: false });
    journal.reply(prompt, REPLY);
    journal.completed(prompt);
    await drafted.start(journal, PROMPT);
    await expect.poll(async () => value(await invoke(page, 'artifacts.get', { artifactId: draft.artifactId })).deleted ?? null, { timeout: 30_000, message: 'the host deleted the draft, as an agent’s delete Undo can take back' }).toEqual({ title: 'Draft plan', kind: 'document', undoable: true });

    // released: the fence refuses the edit; the tab: the editor's text under the notice, read-only; a keystroke changes nothing
    await frames('release');
    const notice = tab.locator('[data-artifact-deleted]');
    await expect(notice).toContainText('An agent deleted this artifact. Your last edit is not saved; restoring the artifact saves it.', { timeout: 20_000 });
    await expect(editor).toContainText('Typed before the notice.');
    await expect(editor).toContainText('An agent wrote this first.');
    await expect(editor).toHaveAttribute('contenteditable', 'false', { timeout: 10_000 });
    await editor.click();
    await page.keyboard.type('Ignored. ');
    await expect(editor).not.toContainText('Ignored.');
    await expect(notice.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();

    // the Library leaves it out
    await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
    await expect(library.getByRole('article', { name: 'Draft plan', exact: true })).toHaveCount(0, { timeout: 15_000 });

    // the session's row: Deleted with Undo; Undo brings the draft back
    await showChat(page, parent); // the draft is a tab of this session's space, left in front
    const main = page.locator('[data-region="main"]');
    await expect(main.locator('[data-transcript-scroller]').getByText(REPLY)).toBeVisible({ timeout: 20_000 });
    const row = main.locator(`section.transcript-artifact[data-artifact="${draft.artifactId}"]`);
    await expect(row.locator('[data-artifact-heading]')).toHaveText('Deleted Draft plan');
    const undo = row.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeEnabled({ timeout: 15_000 }); // once the library has answered
    await undo.click();
    await expect(row.locator('[data-artifact-heading]')).toHaveText('Restored Draft plan', { timeout: 20_000 });
    const opens = row.getByRole('button', { name: 'Restored Draft plan', exact: true }); // the word cut (T103): the heading is the press
    await expect(opens).toBeVisible();
    await expect(opens).toHaveAccessibleDescription('Open');
    await expect(row.locator('[data-artifact-line]')).toHaveCount(0);
    expect(value(await invoke(page, 'artifacts.get', { artifactId: draft.artifactId })).artifact?.title).toBe('Draft plan');

    // the Library lists it again; the tab's editor is writable, and what is typed there is the store's
    await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
    await library.getByRole('article', { name: 'Draft plan', exact: true }).click({ timeout: 15_000 });
    await expect(tab.locator('[data-artifact-deleted]')).toHaveCount(0, { timeout: 20_000 });
    await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 20_000 });
    await expect(editor).toContainText('An agent wrote this first.');
    const read = async () => JSON.stringify(await agent.ok(parent, 'artifact_read', { artifact: draft.artifactId }));
    await expect.poll(read, { timeout: 20_000, message: 'the edit typed before the notice is the store’s once restored' }).toContain('Typed before the notice.');
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' The person kept it.');
    await expect.poll(read, { timeout: 20_000, message: 'the edit made after the restore is the store’s' }).toContain('The person kept it.');
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await drafted.cleanup();
  }
});
