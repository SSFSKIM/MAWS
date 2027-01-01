// Remote lane B over RL2 in the built app (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M2's "The
// e2e scene" and its `e2e:remote` Proves entry; Interfaces §Q). Two machines on this Mac, joined as production joins them
// (e2e/support/remote-scene.ts): profile B a private `mawsd` enrolled in a local org, its endpoint's direct listener behind
// a fake tailnet address, its lane B records and listings from sminos on its RL10 socket (the harness's fake); profile A the
// app under test, signed in to the org through MAWS_DEV_ORG with its own device keys, reaching B over the link main holds.
//
// What is here is what only two processes and a drawn page show: each scene walks a path a person takes on another
// machine. What an endpoint, a link or a pane decides on its own (a grade, an older build's missing capability, an
// offline sentence, a greyed control) is held by test/lane-b/remote.test.ts, test/lane-a/remote.test.ts, test/endpoint/ and
// the renderer's own tests.
//
// The first scene's session of B's runs the replay engine (C3's transport behind the services' replay seam,
// MAWS_E2E_REPLAY_FIXTURES) on a journal of its own (e2e/support/side-replay.ts's builder), started over B's machine.sock as
// an app's composer starts one (`session.create`, `.intent.patch`, `.start`), and listed through sminos. A is launched twice
// over one profile:
//   1. through the hub: the dev session's map sends B's advertised address to a closed port, so the link comes `up` over
//      the relay; B's listed row reaches A's org rows and sidebar, and a click opens it in A's pane (M2's opener) with B's
//      history; then A drives it: a send that B's transcript records and whose reply streams to A, a permission card A
//      answers, a pasted image B's transcript records;
//      then (M4) a text file dropped into the composer goes up to B's desk-uploads and the message names its path there;
//      the panel's tools work on B's checkout (a git repository of B's): the Files tool lists it and the editor saves a
//      file there, read back over B's machine.sock; a file the spec writes on B shows in A's tree and in Source control's
//      Uncommitted count with no click, and so does one written while A's way to B is cut (the scene's pipe to the
//      hub), once the link is up again; Source control's page lists a commit made on B first under "Not pushed", which
//      opens in Review with its diff read on B;
//      then (M3) the Terminal tool opens a shell on B in the session's checkout, where `pwd` prints it; a reload of A's
//      window re-attaches the same shell (one pty on B, its label the tab's) and shows what it printed; a dev server
//      started in that shell opens from the `[::]` link B's reply names in A's in-app browser, its tab marked "forwarded
//      from B", its page the listing B's server sent, and stops at ⌃C.
//      A runs this launch with no harness confirmation, so the owner's terminal and forward ask nothing: a step-up
//      would stop the act at a sheet nobody answers;
//   2. directly: the map sends it to B's listener, so the link comes `up` over the direct carrier and the pane shows B's
//      history again; then (M5a) at A's ask B's session makes two artifacts through its `maws` tools (a text file of B's
//      checkout as a File artifact, and an HTML page), linked to it on B: the session's Artifacts tool in A lists them and
//      reads the text; a rename in A's Library on B shows in B's own library (read over B's machine.sock); Export › PDF of
//      the page renders on B and Save As lands it in A's folder (the save seam, MAWS_E2E_SAVE_PATH); an HTML file of B's
//      checkout is drawn from a copy, and Open externally opens a copy paged to A (the open-log seam, MAWS_E2E_OPEN_LOG);
//      then (M5b) the page renders in the Artifacts tool's frame with what B's store holds, and a document B's session
//      starts at A's ask opens in A's editor, where what A types reads back from B's store (B's own export over its
//      machine.sock); then (M4, under MAWS_E2E_STEP_UP=accept) "+ Session" in A's own checkout of the same org project (a
//      `.smns` naming B's project) starts sessions on B through the machine menu: one with its text as the brief, opening in
//      A's pane with its reply and recording A's member as its requester; one in a new worktree with a dropped file, which
//      goes up under the worktree's desk-uploads before the one message that names it; then (M6) B starts a session of its
//      own that A has no tab of and whose first turn asks a permission: its listed row is under A's Needs attention and it
//      counts in the dock badge (`app.dock` read in main), ⌘⇧J (its menu item) opens it in A's pane, and the answer there
//      clears both.
// B's spawned sessions and its M6 session run on journals of their own, the next fixtures on B's replay list.
// No wall-clock bound beyond Playwright's own timeouts: the measured numbers are remote-latency.spec.ts's.
// Run by `pnpm e2e:remote` (MAWS_REMOTE_E2E=1).
import { heardCalls, installedStandIn, seedStore, stageStep, TASK_BOARD_FIXTURES } from '../test/support/task-board-records';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '../src/shared/graph/events';
import type { SessionRecord } from '../src/shared/graph/session'; // RW10 G3
import { addressOf } from '../src/shared/machine/address';
import { machineProjectId } from '../src/shared/machine/project-ids'; // the UX wave, U9: a plain folder's project, as sminos derives it
import type { MachineRef } from '../src/shared/machine/ref';
import { REMOTE_INPUT_MAX } from '../src/shared/machine/keys-away';
import { worktreeDirName } from '../src/shared/sessions/worktree';
import { launchMaws, quitForRestart, REPO_ROOT, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { shellQuoted } from './support/connector-direct-checks';
import { startRemoteScene, B_NAME, type RemoteScene } from './support/remote-scene';
import { B_LOGIN, B_ORGANIZATION, START_FILE, START_REPO, startScene, TRUST_BOOTSTRAP, type Held } from './support/remote-folder';
import { DEV_SERVER as FOLDER_SERVER } from './support/dev-server';
import { chatText, chooseMachine, composerOf, dropTextFile, git, invoke, keepMainLines, listening, machineOf, main, mainLines, mainSaid, movedTo, newChatInNoProject, paneSaid, placeItem, placesMenu, projectChip, quietPort, quoting, shownTerminal, terminalRows, terminalSaid, typeInTerminal, uploadMention, uploadedFiles } from './support/remote-page';
import { NativeRoute } from '../test/support/rw/route'; // RW9 F4: a slow way to B
import type { PlaneRow } from './support/fake-sminos'; // 2026-11-06
import { answered, BUTTON, FIELD, startPages } from './support/headless-browser'; // P5 O17 M10
import { connectorControl, writeCuaEngine, type ConnectorControl } from '../test/support/cua-engine'; // P5 O17 M10
import { backToTabs, cardHeading, mainTabById, mainTabs, moveSideTab, openAppDestination, openSurface, showSessionCards, sideColumn, sideGroup, sideTab, sideTabNames, surface, unfoldSessionCard } from './support/shell';
import { terminalSession, type TerminalSession } from './support/lane-a'; // RW10 G1
import { FULL_CAPABILITIES } from '../test/support/fake-bridge'; // RW10 G3
import { rowOf as fleetRow } from './support/fleet-scene'; // RW10 G1
import { goOnWithTranscript, seedTranscript, SideJournal, slugOf } from './support/side-replay';
import { FINISHED_TURN_LINE } from './support/turn-line';
import { listHeading, newChatIn, openEveryList, openFolds, projectLine, projectRow, showProjectList, showView, sidebarOf, sidebarRow, waitingRow } from './support/sidebar';
import { clickRevealed } from './support/hover';
import type { AttentionItem } from '../src/shared/graph/attention'; // the question sheet's C6.2
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy'; // the question sheet's C6.2
import { FAKE_SMINOS, seedRecord } from '../test/support/sheet-records'; // the question sheet's C6.2
import { sendNowJournal, steerStopJournal } from './support/c7-replay'; // the UX wave, U4b: U4a's journals, run on B

test.skip(process.env.MAWS_REMOTE_E2E !== '1', 'the remote scenes run under pnpm e2e:remote (MAWS_REMOTE_E2E=1)');
test.setTimeout(900_000);

const B_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000b2'; // the engine session id B's journal pins
const PROJECT = 'e2e-remote-project'; // sminos's project id for B's checkout
const FIRST = 'Say hello from B.';
const FIRST_REPLY = 'Hello from B.';
const TITLE = 'B’s lane B session';
// What A sends, and what B's replayed engine answers to each (the replay matches a prompt by type, so A's words are A's)
const SECOND = 'A asks B over the link.';
// The reply streams a strict prefix of itself, then the engine holds before the whole message, so A's pane can only show
// the prefix by drawing the deltas
const SECOND_DELTAS = ['Streamed ', 'from B '];
const SECOND_PARTIAL = 'Streamed from B';
const SECOND_REPLY = 'Streamed from B to A.';
const THIRD = 'Run the one command, then answer.';
const APPROVED = 'remote-approved';
const THIRD_REPLY = 'The command ran on B.';
const IMAGE_TEXT = 'What is in this picture?';
const IMAGE_REPLY = 'B saw the picture.';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='; // 1×1
// M4: a text file dropped into the composer, which goes up to B; the message A sends with it, and B's answer
const DROPPED = { name: 'dropped-notes.txt', content: 'Dropped on A, uploaded to B.\n' };
const PICKED = { name: 'picked-notes.txt', content: 'Selected on A, uploaded to B.\n' };
const UPLOAD_TEXT = 'Read the two files.';
const UPLOAD_REPLY = 'B read the dropped file.';
// M4: B's checkout, a git repository whose `.smns` names sminos's project (so its org project is `smns:<PROJECT>`)
const A_PROJECT = 'remote-project'; // the org project's name, and the directory name of A's own checkout of it
const NOTES = 'notes.txt'; // committed in B's checkout
const NOTES_TEXT = 'A line B committed.\n';
const TYPED = '// typed on A';
const ON_B = 'written-on-b.txt'; // the spec writes it on B while A watches
const WHILE_CUT = 'written-while-cut.txt'; // the spec writes it on B while A's way to B is cut
const COMMIT = 'Committed from A';
// M4: "+ Session" on B: a session started with its text as the brief, and one in a new worktree with a dropped file
const SPAWNED_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000b3';
const SPAWN_BRIEF = 'Start on B, please.';
const SPAWN_REPLY = 'Started on B from A.';
// P5 O12 M11: a spawned session opens in the pane before B's sminos lists it (B's endpoint ranks its spawner from the
// spine's launchedBy until sminos's record arrives), so the pane never gives up on it and any waiting line clears unlisted
const LISTING_WAIT = (machine: string) => `Waiting for ${machine} to list the new session…`;
const CANT_PLACE = (machine: string) => `${machine} can’t place this session`;
const WORKTREE_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000b4';
const WORKTREE_FILE = { name: 'worktree-notes.txt', content: 'Goes up to the worktree on B.\n' };
const WORKTREE_TEXT = 'Read the file in the worktree.';
const WORKTREE_REPLY = 'B read it in the worktree.';
// M3: the dev server's link in B's reply, as `python3 -m http.server` with no `--bind` prints it: dual-stack on `::`, so
// `http://[::]:<port>/`, the common case a forward has to take (its port chosen when the journal is written, since the
// reply is recorded before B's server listens)
const LINK_ASK = 'Where does the dev server listen?';
const LINK_TEXT = 'the dev server';
const devServerUrl = (port: number) => `http://[::]:${port}/`;
const linkReply = (port: number) => `It serves B’s checkout at [${LINK_TEXT}](<${devServerUrl(port)}>).`;
// The dev server itself, a small one of the same shape and words: python's looks up its own address before it prints its line,
// which a hosted runner's resolver answers only after its timeouts (72 s in run 41321392450)
const DEV_SERVER = `import { readdirSync } from 'node:fs';
import { createServer } from 'node:http';
const port = Number(process.argv[2]);
createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<h1>Directory listing for /</h1>' + readdirSync('.').map((name) => '<p>' + name + '</p>').join(''));
  console.log('"' + req.method + ' ' + req.url + ' HTTP/1.1" 200');
}).listen(port, '::', () => console.log('Serving HTTP on :: port ' + port + ' (http://[::]:' + port + '/)'));
process.on('SIGINT', () => {
  console.log('Keyboard interrupt received, exiting.');
  process.exit(0);
});
`;
// M6: B's own session that asks a permission at its first turn while A has no tab of it, started on B as B's owner starts one
const WAITING_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000b5';
const WAITING_TITLE = 'B’s waiting session';
const WAITING_ASK = 'Check the build on B.';
const WAITING_FIRST = 'first-asked';
const WAITING_REPLY = 'The build on B is fine.';
// M5a: what B's first session makes at A's ask, through its `maws` tools (served by B's engine host, so each artifact is
// linked to the session): a text file it wrote in B's checkout, delivered as a File artifact, and an HTML page, whose
// PDF B's render host exports; the title A renames the File artifact to; an HTML file of B's checkout A opens a copy of
// (UX wave U6b-2: and draws from a copy, its inline script marking that it ran)
const MAKE_ASK = 'Make the notes and the report.';
const MADE_REPLY = 'Both are in B’s library.';
const NOTES_ARTIFACT = { file: 'b-notes.txt', title: 'B notes', text: 'Notes the session on B delivered.\n' };
const RENAMED = 'B notes, renamed on A';
const REPORT = { title: 'B report', html: '<!doctype html><html><body><h1>Report from B</h1><p>Rendered on B, saved on A.</p></body></html>' };
const PAGE_ON_B = { name: 'b-page.html', content: '<!doctype html><title>B page</title><p id="said">A page in the checkout on B.</p><script>document.body.dataset.ran = "yes";</script>\n' };
// M5b: a document B's first session starts at A's ask (an empty one, linked to the session on B), and what A types in it
const PLAN_ASK = 'Start the plan.';
const PLAN_MADE = 'The plan is in B’s library.';
const PLAN = { title: 'B plan' };
const TYPED_PLAN = 'Typed on A into the plan on B.';

// The repository's own settings, so the runner's global ones (a hooks path, signing, an identity) change nothing B's
// commit does (e2e/support/scm-scratch.ts's rule); B's `mawsd` runs git as a terminal there would.
function checkoutRepository(dir: string, hooks: string): void {
  git(dir, 'init', '--quiet', '-b', 'main');
  git(dir, 'config', 'user.name', 'MAWS Fixture');
  git(dir, 'config', 'user.email', 'fixture@maws.invalid');
  git(dir, 'config', 'core.hooksPath', hooks);
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, '.smns'), JSON.stringify({ project: PROJECT, name: A_PROJECT }));
  writeFileSync(join(dir, NOTES), NOTES_TEXT);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'B’s checkout');
}

type Row = { machine: string; session: string; lane: string; title: string; owners: string[] };
const rowsOf = async (page: Page) => (await invoke<{ rows: Row[] }>(page, 'org.rows', undefined)).rows;

// A transcript artifact row's heading, which is the press that opens it, "Open" its description (the word cut, T103).
const artifactOpener = (row: Locator, title: string) => row.getByRole('button', { name: new RegExp(`^(Artifact|Updated artifact) ${title}( · v\\d+)?$`) });
// A row of the sidebar expanded (read back until it holds: a restored layout may expand it under the click): a machine's
// row (T3: another machine's sessions whose project is listed nowhere, design §12's `known` included), or a registry
// project's row, keyed by main's key table (the project registry, docs/doperpowers/plans/2026-11-10-project-registry.md,
// Interfaces §J.1: a project with a declared location on some machine is a row here, though this Mac has no checkout of
// it); and the row of a session at `address` in it: its listed row, or its record's once main said it (one row per address).
const machineRow = (page: Page, ref: MachineRef) => sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${ref}"]`);
async function expandSidebarRow(page: Page, row: ReturnType<typeof machineRow>): Promise<void> {
  await showProjectList(page);
  await expect(async () => {
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.locator('[data-project-line]').click();
    await expect(row).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await openFolds(page, row);
}
const expandMachine = (page: Page, ref: MachineRef) => expandSidebarRow(page, machineRow(page, ref));
// The row of a session that comes after its machine's row was opened, in whichever of its lists: a replayed session's last
// turn is weeks old, which makes it Quiet unless it runs or is in front. The pointer is off the list, which lists nothing
// new under it.
async function arrivedRow(page: Page, ref: MachineRef, address: string): Promise<void> {
  await expect(async () => {
    await openFolds(page, machineRow(page, ref));
    await expect(machineRow(page, ref).locator(`[role="treeitem"][data-tree-id="s:${address}"]`)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}
async function expandRegistryProject(page: Page, id: string): Promise<void> {
  const keyOf = async () => (await invoke<{ keys: Record<string, string> }>(page, 'org.projects', undefined)).keys[id] ?? null; // never changes once given
  await expect.poll(keyOf, { timeout: 60_000, message: `project ${id} has a row key in A's main\n${mainSaid(page)}` }).not.toBeNull();
  await expandSidebarRow(page, sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:${(await keyOf())!}"]`));
}
const sessionRow = (page: Page, address: string) => sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${address}"]`);
// "+ Session" in a project: its New chat tab, and the intent the tab holds (A's own), in the mode B's journals and
// B's ceiling take (`default`; the composer's mode is what a spawn sends).
async function newChat(page: Page, project: string): Promise<string> {
  type Intents = { intents: { appSessionId: string }[] };
  const known = new Set((await invoke<Intents>(page, 'session.intent.list', undefined)).intents.map((i) => i.appSessionId));
  await newChatIn(page, project);
  let tab: string | undefined;
  await expect.poll(async () => (tab = (await invoke<Intents>(page, 'session.intent.list', undefined)).intents.find((i) => !known.has(i.appSessionId))?.appSessionId), { timeout: 30_000 }).toBeDefined();
  await invoke(page, 'session.intent.patch', { appSessionId: tab!, patch: { permissionMode: 'default' } });
  return tab!;
}
const bareOf = (address: string) => address.slice(address.indexOf('/') + 1);
// M6: a session's row under A's Needs attention while something in it waits (by its address, the Attention view shown),
// the heading that counts them, and the dock badge main sets ('' at none)
async function waitingRowOnA(page: Page, address: string, asks?: string): Promise<Locator> {
  await showView(page, 'Attention');
  return waitingRow(page, address, asks);
}
const needsAttentionCounts = (page: Page, count: number, message?: string) => expect(listHeading(page, 'Needs attention'), message).toHaveAccessibleName(`Needs attention, ${count}`);
const dockBadge = (app: ElectronApplication) => app.evaluate(({ app }) => app.dock?.getBadge() ?? '');
// A paste into the focused composer: one PNG file, as a screenshot is pasted (composer.spec.ts's synthetic paste)
async function pastePng(page: Page): Promise<void> {
  await page.locator('[data-region="main"] [contenteditable="true"]').waitFor();
  await page.evaluate((base64) => {
    const target = document.querySelector('[data-region="main"] [contenteditable="true"]') as HTMLElement;
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, PNG);
}

// Whether the shell printed `text` as a line of its own, from a row's start, however many rows the terminal's width
// wrapped it over (a wrapped row is full, so the rows read on into one another).
const printedLine = (rows: string[], text: string) =>
  rows.some((_, i) => {
    let line = '';
    for (let j = i; j < rows.length && line.length < text.length; j++) line += rows[j];
    return line === text;
  });
// Whether `text` shows anywhere in the terminal, a wrap included.
const printedAnywhere = (rows: string[], text: string) => rows.join('').includes(text);
test('A reaches B’s mawsd over RL2, through the hub and then directly, and drives B’s lane B session from its listed row: history, a streamed reply, a permission, an image', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-'));
  const checkout = join(root, 'b-checkout');
  const journals = join(root, 'journals');
  const hooks = join(root, 'no-hooks'); // B's repository's hooks path: none run
  const aCheckout = join(root, A_PROJECT); // A's own checkout of the org project, for "+ Session"
  const savedOnA = join(root, 'saved-on-a'); // M5a: where A's Save As lands (MAWS_E2E_SAVE_PATH, A's second launch)
  const openLog = join(root, 'a-open.log'); // M5a: what A's main hands the OS to open (MAWS_E2E_OPEN_LOG)
  for (const dir of [checkout, journals, hooks, aCheckout, savedOnA]) mkdirSync(dir);
  checkoutRepository(checkout, hooks);
  // UX wave U5b-2 (M11): B's checkout tracks a bare `origin` of its own, so Source control's page measures B's commits
  // against `origin/main` and says which are not pushed
  const bOrigin = join(root, 'b-origin.git');
  git(root, 'init', '--quiet', '--bare', '-b', 'main', bOrigin);
  git(checkout, 'remote', 'add', 'origin', bOrigin);
  git(checkout, 'push', '--quiet', '-u', 'origin', 'main');
  git(checkout, 'remote', 'set-head', 'origin', 'main');
  checkoutRepository(aCheckout, hooks); // a repository too: New chat offers Worktree only in git
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  let app = '';
  try {
    // B's session: C3's prelude, one whole turn for B's own first message, then A's: a send whose reply streams, a
    // command the engine asks permission for (the replay holds at the `allow`), and a message with a pasted image.
    const journal = new SideJournal(B_SESSION, checkout);
    journal.turn(FIRST_REPLY);
    const second = journal.prompt();
    journal.reply(second, SECOND_REPLY, SECOND_DELTAS, () => journal.holdAtContextUsage());
    journal.completed(second);
    const third = journal.prompt();
    journal.permission(third, 'Bash', { command: `echo ${APPROVED}`, description: 'Print a word' }, APPROVED);
    journal.reply(third, THIRD_REPLY);
    journal.completed(third);
    journal.turn(IMAGE_REPLY);
    journal.turn(UPLOAD_REPLY); // M4: the message naming the dropped file's path on B
    const devPort = await quietPort();
    journal.turn(linkReply(devPort)); // M3: the reply naming B's dev server
    // M5a: A's ask in its second launch, answered by two `artifact_create` calls (a rule allows them: nothing asked) that
    // B's engine host serves, linking each artifact to the session; the tool results are the engine's words, the host's
    // own answers are what B's store holds
    const make = journal.prompt();
    journal.mawsToolCall('artifact_create', { kind: 'file', title: NOTES_ARTIFACT.title, path: NOTES_ARTIFACT.file }, { status: 'created', kind: 'file', title: NOTES_ARTIFACT.title }, { asked: false });
    journal.mawsToolCall('artifact_create', { kind: 'html', title: REPORT.title, content: REPORT.html }, { status: 'created', kind: 'html', title: REPORT.title }, { asked: false });
    journal.reply(make, MADE_REPLY);
    journal.completed(make);
    // M5b: A's next ask, answered by one `artifact_create` of a document, linked to the session as M5a's are
    const plan = journal.prompt();
    journal.mawsToolCall('artifact_create', { kind: 'document', title: PLAN.title }, { status: 'created', kind: 'document', title: PLAN.title }, { asked: false });
    journal.reply(plan, PLAN_MADE);
    journal.completed(plan);
    const fixture = journal.write(journals, 'b-session');
    // M4: the sessions "+ Session" starts on B, the next fixtures on B's list: one whose brief is its first turn, and one
    // in a new worktree, whose journal is written once A's tab names the worktree (its init's directory)
    const spawned = new SideJournal(SPAWNED_SESSION, checkout);
    spawned.turn(SPAWN_REPLY);
    const spawnedFixture = spawned.write(journals, 'b-spawned');
    const worktreeFixture = join(journals, 'b-spawned-worktree.jsonl');
    // M6: the session B starts last, while A has no tab of it: a permission its first turn asks (answered from A)
    const waiting = new SideJournal(WAITING_SESSION, checkout);
    const asked = waiting.prompt();
    waiting.permission(asked, 'Bash', { command: `echo ${WAITING_FIRST}`, description: 'Print a word' }, WAITING_FIRST);
    waiting.reply(asked, WAITING_REPLY);
    waiting.completed(asked);
    const waitingFixture = waiting.write(journals, 'b-waiting');
    const bHome = join(root, 'b-home'); // B's HOME: nothing on B reads the runner's
    mkdirSync(bHome);
    scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // P5 O17 M10: the session's cua socket within a Unix socket's bound (the runner's tmpdir is long)
        env: {
          MAWS_ENGINE_REPLAY: '1',
          MAWS_E2E_REPLAY_FIXTURES: [fixture, spawnedFixture, worktreeFixture, waitingFixture].join(','),
          HOME: bHome,
          DISABLE_AUTOUPDATER: '1',
        },
        // B's checkout trusted and the default mode the journal was recorded under (sessions.spec.ts's launchCase)
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    });
    const { b } = scene;
    // B's transcript, as its own machine.sock serves it: the messages its engine was written (not its echoes)
    type UserMessage = Extract<SessionEvent, { kind: 'user.message' }>;
    const writtenOn = async (session: string): Promise<UserMessage['content'][]> => {
      const { events } = await b.request<{ events: SessionEvent[] }>('session.events', { appSessionId: session, afterSeq: null, limit: null });
      return events.filter((e): e is UserMessage => e.kind === 'user.message' && !e.isReplay).map((e) => e.content);
    };
    const writtenOnB = () => writtenOn(app);
    const turnOverOnB = async () => (await b.request<{ turn: unknown; process: string }>('session.status', { appSessionId: app })).turn === null;

    // B's own sessions take the direct route (B's owner's choice, its machine settings): what B's journals answer, and
    // what a session "+ Session" starts on B runs on.
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    // B starts its session over its machine.sock, as its own app's composer would, and its first turn ends.
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    const address = addressOf(b.ref, app);
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: FIRST, display: FIRST }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    type Status = { process: string; turn: unknown; engineSessionId: string | null };
    await expect
      .poll(async () => {
        const status = await b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
        return status !== null && status.process === 'ready' && status.turn === null ? status.engineSessionId : null;
      }, { timeout: 60_000, message: `B's session ends its first turn\n${b.log().slice(-4000)}` })
      .toBe(B_SESSION);
    await scene.sminos.list({ engine: B_SESSION, app, owners: [scene.member], project: PROJECT, title: TITLE, cwd: checkout });

    // 1. Through the hub: B's address maps to a closed port, so the link comes up over the relay. UX wave U6b-4b: what A's
    // main would hand the system browser is written to `openLog` here too.
    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A', MAWS_E2E_OPEN_LOG: openLog } });
    keepMainLines(a);
    const page = a.page;
    await expect
      .poll(async () => {
        const m = await machineOf(page, b.ref);
        return m === undefined ? null : { state: m.state, carrier: m.carrier ?? null, name: m.name, local: m.local };
      }, { timeout: 60_000, message: `A's link to B comes up over the relay\n${mainSaid(page)}` })
      .toEqual({ state: 'up', carrier: 'relay', name: B_NAME, local: false });
    console.log(`[e2e:remote] A's first launch: B (${b.ref}) up over relay`);
    // B's listed row: sminos's member frame, B's signed listing at the hub, A's feed and rows.
    await expect
      .poll(async () => (await rowsOf(page)).find((row) => row.machine === b.ref && row.session === app) ?? null, {
        timeout: 60_000,
        message: `B's session is a row of A's\n${mainSaid(page)}\nB's log:\n${b.log().slice(-4000)}`,
      })
      .toMatchObject({ lane: 'B', title: TITLE, owners: [scene.member] });

    // The row in A's sidebar, under its project's row: B's checkout is declared on B and its `.smns` names PROJECT, so
    // B's projects record lists the project and A has a row of it (the project registry, Interfaces §J.1); a click opens it
    // in A's pane, which reads B's history over the link.
    await expandRegistryProject(page, PROJECT);
    const row = sessionRow(page, address);
    await expect(row, `B's row in A's sidebar\n${mainSaid(page)}`).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect(chatText(page, FIRST_REPLY).first(), `B's history in A's pane\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });

    // A sends: B's engine is written A's words, and its reply reaches A as it streams.
    await composerOf(page).click();
    await page.keyboard.type(SECOND);
    await page.keyboard.press('Enter');
    await expect.poll(async () => JSON.stringify(await writtenOnB()), { timeout: 60_000, message: `B's transcript records A's send\n${mainSaid(page)}` }).toContain(SECOND);
    // While B's engine holds before the whole message, A's pane draws the streamed prefix, and only that.
    await expect(chatText(page, SECOND_PARTIAL).first(), `the streamed text in A's pane before the whole reply\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
    await expect(main(page).getByText(SECOND_REPLY)).toHaveCount(0);
    // P5 O7 M10 (a busy remote session's state): mid-turn, its tab open here, A holds its record with no digest, and the
    // row reads B's listing. sminos's observer restates the session busy at its turn's start; the scene plays that.
    const listing = { engine: B_SESSION, app, owners: [scene.member], project: PROJECT, title: TITLE, cwd: checkout };
    await scene.sminos.list({ ...listing, state: 'busy' });
    await expect(row.getByRole('img', { name: 'Running', exact: true }), `B's row says that it runs mid-turn, from its listing\n${mainSaid(page)}`).toBeVisible({ timeout: 30_000 });
    await b.request('session.getContextUsage', { appSessionId: app, detail: 'summary' }); // lets B's engine go on
    await expect(chatText(page, SECOND_REPLY).first(), 'the whole reply in A’s pane').toBeVisible({ timeout: 60_000 });
    await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);
    await scene.sminos.list({ ...listing, state: 'idle' }); // the turn over, restated idle
    await expect(row.getByRole('img', { name: 'Open, nothing running', exact: true }), `B's row says nothing runs once its listing does\n${mainSaid(page)}`).toBeVisible({ timeout: 30_000 });

    // Prompt recall is B's own, independent of the transcript that A also uses for ArrowUp.
    await expect.poll(async () => (await b.request<{ entries: { display: string }[] }>('session.history.list', { appSessionId: app, limit: 10 })).entries.map((entry) => entry.display)).toContain(SECOND);

    // A permission B's engine asks for, answered in A's pane: the replay goes on only on the `allow` it holds at.
    await composerOf(page).click();
    await page.keyboard.type(THIRD);
    await page.keyboard.press('Enter');
    const card = main(page).getByRole('group', { name: 'Approval needed' });
    await expect(card, `the permission card in A's pane\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
    await expect(card).toContainText(`echo ${APPROVED}`);
    await card.getByRole('button', { name: 'Allow once', exact: true }).click();
    await expect(card).toBeHidden({ timeout: 30_000 });
    await expect(chatText(page, THIRD_REPLY).first(), `the turn goes on on B\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 60_000 });
    await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);

    // A pasted image goes with the message, inline, and B's engine is written it.
    await composerOf(page).click();
    await pastePng(page);
    await expect(main(page).getByRole('list', { name: 'attachments' }).getByText('shot.png')).toBeVisible();
    await page.keyboard.type(IMAGE_TEXT);
    await page.keyboard.press('Enter');
    type Block = { type: string; source?: { media_type?: string } };
    await expect
      .poll(async () => (await writtenOnB()).filter((c): c is Block[] => Array.isArray(c)).map((blocks) => blocks.map((x) => [x.type, x.source?.media_type ?? null])), { timeout: 60_000, message: 'B’s transcript records the image' })
      .toContainEqual([['image', 'image/png'], ['text', null]]);
    await expect(chatText(page, IMAGE_REPLY).first()).toBeVisible({ timeout: 60_000 });
    await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);

    await test.step('A dropped and a picked file arrive as bytes on B, and the message names their paths there', async () => {
      await composerOf(page).click();
      await dropTextFile(page, DROPPED);
      const path = join(root, PICKED.name);
      writeFileSync(path, PICKED.content);
      await a!.app.evaluate((_electron, file) => void (process.env.MAWS_E2E_PICK_PATHS = file), path);
      await main(page).getByRole('button', { name: 'Add files, photos or commands' }).click();
      await page.getByRole('menuitem', { name: 'Files…' }).click();
      await expect(main(page).getByRole('list', { name: 'attachments' }).getByText(PICKED.name)).toBeVisible();
      await a!.app.evaluate(() => void delete process.env.MAWS_E2E_PICK_PATHS);
      await composerOf(page).click();
      await page.keyboard.type(UPLOAD_TEXT);
      await page.keyboard.press('Enter');
      await expect
        .poll(async () => (await writtenOnB()).map((content) => uploadMention(content, app)).find((m) => m !== null) ?? null, {
          timeout: 60_000,
          message: `B's transcript records a message naming the upload's path on B\n${mainSaid(page)}`,
        })
        .not.toBeNull();
      expect(JSON.stringify(await writtenOnB()), 'the text went with it').toContain(UPLOAD_TEXT);
      const files = uploadedFiles(checkout, app).map((name) => join('.claude', 'desk-uploads', app, name));
      const sent = JSON.stringify(await writtenOnB());
      expect(sent).not.toContain(path);
      expect(files.map((file) => readFileSync(join(checkout, file), 'utf8')).sort()).toEqual([DROPPED.content, PICKED.content]);
      for (const file of files) expect(sent).toContain('@' + file);
      await expect(chatText(page, UPLOAD_REPLY).first()).toBeVisible({ timeout: 60_000 });
      await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);
    });

    // The panel's tools over B's checkout. Each surface's rows, by path.
    const files = surface(page, 'files');
    // UX wave U6b-3a (Decision Log 14, ruling 1): tree rows by their `data-kind`, which a Changed row of the same path lacks
    const treeRow = (name: string) => files.locator(`[role="treeitem"][data-kind][data-path="${name === '' ? checkout : join(checkout, name)}"]`);
    // UX wave U5b-2: Source control is a page to read; its Uncommitted count is B's status
    const scm = surface(page, 'source-control').locator('[data-scm-page]');
    const uncommittedCount = scm.locator('[data-scm-part="uncommitted"] [data-scm-count]');

    await test.step('M4: the Files tool lists B’s checkout, and the editor saves a file there', async () => {
      await openSurface(page, 'Files');
      const checkoutRow = treeRow('');
      await expect(checkoutRow, `B's checkout in A's Files tool\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await expect(async () => {
        if ((await checkoutRow.getAttribute('aria-expanded')) !== 'true') await checkoutRow.click();
        await expect(checkoutRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
      await expect(treeRow(NOTES), 'the checkout’s committed file').toBeVisible({ timeout: 60_000 });

      // UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §G): the file opens
      // beside the chat, a tab of the side column, read on B; the main strip is as it was, the session's tab in front
      const strip = await mainTabs(page).locator('[role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id') ?? ''));
      await treeRow(NOTES).click();
      const viewer = page.locator(`[data-file-viewer][data-path="${join(checkout, NOTES)}"]`);
      await expect(sideColumn(page).locator(`[data-files-tab][data-file="${join(checkout, NOTES)}"] [data-file-viewer]`), `B's file beside the chat\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await expect(mainTabById(page, `session:${address}`), 'the session’s tab still in front').toHaveAttribute('aria-selected', 'true');
      expect(await mainTabs(page).locator('[role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id') ?? '')), 'the main strip as it was').toEqual(strip);
      await expect(viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 });
      await expect(viewer.locator('.cm-content')).toHaveAttribute('contenteditable', 'true');
      await expect(viewer.locator('.cm-content .cm-line').first()).toHaveText(NOTES_TEXT.trim());
      await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } }); // the line's start
      await page.keyboard.type(TYPED);
      await page.keyboard.press('Enter');
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
      await viewer.locator('[data-editor-controls]').getByRole('button', { name: 'Save', exact: true }).click();
      await expect
        .poll(async () => (await b.request<{ content: string }>('files.read', { appSessionId: app, path: join(checkout, NOTES) })).content, {
          timeout: 60_000,
          message: `the saved file, read over B's machine.sock\n${mainSaid(page)}`,
        })
        .toBe(`${TYPED}\n${NOTES_TEXT}`);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      // the session's tab never left the front: the panel's tools are the session's
      await expect(mainTabById(page, `session:${address}`)).toHaveAttribute('aria-selected', 'true');
    });

    await test.step('M4: files written on B show in A’s tree and status with no click, one written while A is cut off after the reconnect', async () => {
      await openSurface(page, 'Source control');
      // UX wave U8b: one tab is in view per group, so Source control came into view in Files' place; moved below, it is
      // the lower group's, and Files, the tab it left, is in view above it
      await moveSideTab(page, 'Source control', 'below');
      await expect(sideGroup(page, 'lower')).toHaveAttribute('aria-label', 'Source control');
      await expect(sideGroup(page, 'upper'), 'the Files tab, named by the file beside its tree').toHaveAttribute('aria-label', NOTES);
      await expect(scm.locator('[data-scm-where-branch]'), `B's repository in A's Source control page\n${mainSaid(page)}`).toHaveText('⎇ main', { timeout: 60_000 });
      await expect(scm.locator('[data-scm-where]'), 'the page names B').toContainText(B_NAME);
      await expect(uncommittedCount, 'the saved file is a change in B’s status').toHaveText('1', { timeout: 60_000 });
      await expect(files, 'both tools are on screen').toBeVisible();
      await expect(treeRow(NOTES)).toBeVisible();

      // Nothing is clicked from here on in this step: each change reaches the tools through the checkout's feed.
      writeFileSync(join(checkout, ON_B), 'Written on B.\n');
      await expect(treeRow(ON_B), `B's new file in A's tree\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await expect(uncommittedCount, 'and in B’s status').toHaveText('2', { timeout: 60_000 });

      // A's way to B cut (the relay through the hub; the direct dial already fails): the link goes down, the file is
      // written, and A is let back.
      scene!.aHub.cut();
      await expect
        .poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 60_000, message: `A's link to B goes down once cut\n${mainSaid(page)}` })
        .toBe('down');
      writeFileSync(join(checkout, WHILE_CUT), 'Written on B while A was cut off.\n');
      scene!.aHub.restore();
      await expect
        .poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 120_000, message: `A's link to B comes up again\n${mainSaid(page)}` })
        .toBe('up');
      await expect(treeRow(WHILE_CUT), `the file written while cut off, in A's tree after the reconnect\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await expect(uncommittedCount, 'and in B’s status').toHaveText('3', { timeout: 60_000 });
    });

    await test.step('UX wave U5b-2: a commit made on B is first under Not pushed on the page, and opens in Review read on B', async () => {
      // the commit is made on B by git itself, as the agent would make it: the window commits nothing
      git(checkout, 'add', NOTES);
      git(checkout, 'commit', '--quiet', '-m', COMMIT, '--', NOTES);
      const sha = git(checkout, 'rev-parse', 'HEAD');
      expect(git(checkout, 'show', 'HEAD:notes.txt'), 'with the saved file').toBe(`${TYPED}\n${NOTES_TEXT}`.trim());
      const row = scm.locator('[data-scm-part="commits"] button[data-scm-commit]').first();
      await expect(row, `the commit first on A's page, read on B\n${mainSaid(page)}`).toHaveAccessibleName(`Open commit ${sha.slice(0, 7)} in Review`, { timeout: 60_000 });
      await expect(row).toContainText(COMMIT);
      await expect(scm.locator('[data-scm-commit-group="not-pushed"]')).toContainText('Not pushed');
      await expect(scm.locator('[data-scm-commit-group="not-pushed"] [data-scm-count]')).toHaveText('1');
      await expect(uncommittedCount, 'the two files written on B are left').toHaveText('2', { timeout: 60_000 });
      await row.click();
      const review = surface(page, 'review');
      await expect(review.locator('[data-chip="commit"]')).toHaveText(`Commit ${sha.slice(0, 7)}`, { timeout: 60_000 });
      await expect(review.locator('[data-chip="commit"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(review.locator('[data-review-header]'), `the commit's diff, read on B\n${mainSaid(page)}`).toHaveText('1 file · +1 −0', { timeout: 60_000 }); // the word cut (T356): no "changed"
      await expect(review.locator(`[data-review-file="${NOTES}"] [data-review-block]`).first()).toContainText(TYPED, { timeout: 60_000 });
    });

    // M3: the session's shells on B, as B's own pty host lists them
    type Pty = { ptyId: string; appSessionId: string; label: string; cwd: string; alive: boolean };
    const shellsOnB = async () => (await b.request<{ ptys: Pty[] }>('pty.list')).ptys.filter((p) => p.appSessionId === app && p.alive);
    const bPtyLines = () => b.log().split('\n').filter((line) => /pty|stream|forward|endpoint/i.test(line)).slice(-30).join('\n');
    let terminal = ''; // the Terminal tool's terminal on screen, the shell on B under it

    await test.step('M3: the Terminal tool opens a shell on B in the session’s checkout, and a reload re-attaches the same shell', async () => {
      await openSurface(page, 'Terminal');
      terminal = await shownTerminal(page);
      const id = terminal;
      await expect
        .poll(async () => (await terminalRows(page, id)).some((row) => row.trim() !== ''), { timeout: 60_000, message: 'the shell on B draws its prompt' })
        .toBe(true)
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await terminalSaid(page, id)}\n${mainSaid(page)}\nB's log:\n${bPtyLines()}`);
        });
      await expect.poll(async () => (await shellsOnB()).length, { timeout: 30_000, message: 'one shell for the session on B' }).toBe(1);
      const [shell] = await shellsOnB();
      expect(shell!.cwd, 'in the session’s checkout').toBe(checkout);

      await typeInTerminal(page, id, 'pwd');
      await expect
        .poll(async () => printedLine(await terminalRows(page, id), checkout), { timeout: 30_000, message: 'pwd prints B’s checkout' })
        .toBe(true)
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await terminalSaid(page, id)}`);
        });

      // A reload of A's window: the tab comes back from the layout and re-attaches to the shell under its label.
      type Space = { side: { tabs: { id: string; toolId: string }[] } } | null;
      await expect
        .poll(async () => ((await invoke<{ value: Space }>(page, 'layout.get', { key: `space.${address}` })).value?.side.tabs ?? []).map((tab) => [tab.id, tab.toolId]), {
          timeout: 30_000,
          message: 'the Terminal tab reaches the layout under the shell’s label',
        })
        .toContainEqual([shell!.label, 'terminal']);
      await page.reload();
      await expect(chatText(page, UPLOAD_REPLY).first(), `B's session in A's pane after the reload\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await openSurface(page, 'Terminal');
      terminal = await shownTerminal(page);
      const reattached = terminal;
      await expect
        .poll(async () => printedLine(await terminalRows(page, reattached), checkout), { timeout: 60_000, message: 'the re-attached terminal shows what the shell printed' })
        .toBe(true)
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await terminalSaid(page, reattached)}\n${mainSaid(page)}\nB's log:\n${bPtyLines()}`);
        });
      const bars = surface(page, 'terminal');
      await expect(bars.locator('[data-terminal-pending]'), 'the tab adopted its shell').toHaveCount(0, { timeout: 30_000 });
      await expect(bars.getByRole('status', { name: 'previous shell' }), 'no lost-shell line: the shell is the same').toHaveCount(0);
      expect((await shellsOnB()).map((p) => p.ptyId), 'still the one shell on B').toEqual([shell!.ptyId]);
    });

    await test.step('M3: a dev server in that shell opens from B’s localhost link in A’s browser, at its own address and from B', async () => {
      const id = terminal;
      const devServer = join(root, 'dev-server.mjs');
      writeFileSync(devServer, DEV_SERVER);
      await typeInTerminal(page, id, `'${process.execPath}' '${devServer}' ${devPort}`);
      await expect
        .poll(async () => printedAnywhere(await terminalRows(page, id), `Serving HTTP on :: port ${devPort} (${devServerUrl(devPort)})`), {
          timeout: 60_000,
          message: 'B’s dev server listens dual-stack and prints the link B’s reply names',
        })
        .toBe(true)
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await terminalSaid(page, id)}\n${mainSaid(page)}\nB's log:\n${bPtyLines()}`);
        });
      expect(await listening(devPort), 'B’s loopback reaches it').toBe(true);

      // B names it in its reply as the server printed it, and the link opens in the in-app browser through
      // B's port (the endpoint connects to B's 127.0.0.1, which the dual-stack listener accepts).
      await composerOf(page).click();
      await page.keyboard.type(LINK_ASK);
      await page.keyboard.press('Enter');
      const link = main(page).getByRole('link', { name: LINK_TEXT });
      await expect(link, `B's reply names the dev server\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await link.click();
      const mark = page.locator('[data-browser-view="panel"] [data-browser-chip] [data-forward-mark]');
      await expect(mark, `the browser's tab, marked forwarded\n${mainSaid(page)}\nB's log:\n${bPtyLines()}`).toHaveText(`forwarded from ${B_NAME}`, { timeout: 60_000 });
      type Tab = { tabId: string; url: string; machine?: string };
      const tabs = async () => (await invoke<{ tabs: Tab[] }>(page, 'browser.tabs.list', { appSessionId: app }, b.ref)).tabs.map(({ url, machine }) => ({ url, machine }));
      const home = `http://localhost:${devPort}/`; // every interface of B is named as B's localhost
      await expect.poll(tabs, { timeout: 30_000, message: 'the session’s browser holds B’s page under its own address' }).toContainEqual({ url: home, machine: b.ref });

      // The page is the directory listing B's server sent for the checkout.
      const pageText = () =>
        a!.app.evaluate(async ({ webContents }, origin) => {
          const view = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin));
          return view ? ((await view.executeJavaScript('document.body ? document.body.innerText : ""')) as string) : null;
        }, home);
      await expect.poll(pageText, { timeout: 60_000, message: 'the page shows B’s checkout' }).toContain('Directory listing for /');
      const listed = (await pageText())!;
      for (const name of [NOTES, ON_B, WHILE_CUT]) expect(listed, `the listing names ${name}`).toContain(name);
      // Back in the Terminal tool (the browser may have taken its place): B's server logged the page's request, and ⌃C
      // stops it.
      await openSurface(page, 'Terminal');
      const shown = await shownTerminal(page);
      await expect
        .poll(async () => printedAnywhere(await terminalRows(page, shown), '"GET / HTTP/1.1" 200'), { timeout: 30_000, message: 'B’s server logged the page’s request' })
        .toBe(true);
      await surface(page, 'terminal').locator(`[data-terminal-id="${shown}"] textarea`).focus();
      await page.keyboard.press('Control+C');
      await expect
        .poll(async () => printedAnywhere(await terminalRows(page, shown), 'Keyboard interrupt received, exiting.'), { timeout: 30_000, message: 'the server ends at ⌃C' })
        .toBe(true)
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await terminalSaid(page, shown)}`);
        });
      await expect.poll(() => listening(devPort), { timeout: 30_000, message: 'nothing listens on B’s port' }).toBe(false);
      await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);
    });
    await a.cleanup();
    a = null;

    // 2. Directly: B's address maps to its listener, so the link comes up over the direct carrier.
    // MAWS_E2E_STEP_UP=accept: the step-up sheet a spawn always asks for is accepted with no sheet and no Touch ID
    // (src/main/device/step-up-sheet.ts's harness confirmation); the signed action is still the device's.
    // M5a: Save As lands in `savedOnA` with no dialog, and what main would hand the OS is written to `openLog` instead.
    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(true), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept', MAWS_E2E_SAVE_PATH: savedOnA, MAWS_E2E_OPEN_LOG: openLog } });
    keepMainLines(a);
    const again = a.page;
    const againApp = a.app;
    await expect
      .poll(async () => {
        const m = await machineOf(again, b.ref);
        return m === undefined ? null : { state: m.state, carrier: m.carrier ?? null };
      }, { timeout: 60_000, message: `A's link to B comes up directly\n${mainSaid(again)}` })
      .toEqual({ state: 'up', carrier: 'direct' });
    console.log(`[e2e:remote] A's second launch: B (${b.ref}) up over direct`);
    await expect
      .poll(async () => (await rowsOf(again)).some((row) => row.machine === b.ref && row.session === app), { timeout: 60_000, message: `B's row again\n${mainSaid(again)}` })
      .toBe(true);
    await expandRegistryProject(again, PROJECT); // under its project's row, as in the first launch
    const rowAgain = sessionRow(again, address);
    await expect(rowAgain).toBeVisible({ timeout: 30_000 });
    await rowAgain.click();
    await expect(chatText(again, IMAGE_REPLY).first(), `B's history over the direct carrier\n${mainSaid(again)}`).toBeVisible({ timeout: 60_000 });

    await test.step('M5a: B’s session’s artifacts list and read in A, a rename shows in B’s library, a PDF export of B’s saves on A, and an HTML file of B’s checkout is drawn from a copy and opens as a copy', async () => {
      const sessionTab = mainTabById(again, `session:${address}`);
      const bLines = (pattern: RegExp) => b.log().split('\n').filter((line) => pattern.test(line)).slice(-30).join('\n');

      // B's session makes its artifacts at A's ask: the text file it wrote in B's checkout, and a page
      writeFileSync(join(checkout, NOTES_ARTIFACT.file), NOTES_ARTIFACT.text);
      await composerOf(again).click();
      await again.keyboard.type(MAKE_ASK);
      await again.keyboard.press('Enter');
      await quoting(expect(chatText(again, MADE_REPLY).first(), 'B’s reply once its artifacts are made').toBeVisible({ timeout: 60_000 }), () => `${mainSaid(again)}\nB's log:\n${bLines(/artifact|tool|maws|replay/i)}`);
      await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);
      type Linked = { artifacts: { id: string; title: string; kind: string }[] };
      const linked = (await b.request<Linked>('artifacts.list', { filter: { appSessionId: app } })).artifacts;
      expect(linked.map((x) => [x.kind, x.title]).sort(), 'both linked to B’s session in B’s store').toEqual([['file', NOTES_ARTIFACT.title], ['html', REPORT.title]]);
      const notes = linked.find((x) => x.kind === 'file')!;
      const report = linked.find((x) => x.kind === 'html')!;

      // The page's transcript row (B's host registered it: `maws.delivery.artifact`) opens it in the session's Artifacts
      // tool, the way to that tool now (it is no longer a surface of its own to launch); Back is the session's list, read
      // from B, and the text artifact reads there
      const pageCall = main(again).locator('section.transcript-artifact[data-artifact-state="registered"]').filter({ hasText: REPORT.title });
      await quoting(expect(pageCall, 'the page’s row in B’s transcript, registered').toBeVisible({ timeout: 60_000 }), () => mainSaid(again));
      await expect(artifactOpener(pageCall, REPORT.title)).toHaveAccessibleDescription('Open');
      await artifactOpener(pageCall, REPORT.title).click();
      const tool = surface(again, 'artifacts');
      const pageRecord = tool.locator(`[data-artifact-record="${report.id}"]`);
      await quoting(expect(pageRecord, 'the page in the session’s Artifacts tool').toBeVisible({ timeout: 60_000 }), async () => `${await paneSaid(again)}\n${mainSaid(again)}`);
      await pageRecord.getByRole('button', { name: 'Back to list', exact: true }).click();
      await tool.getByRole('button', { name: 'This session', exact: true }).click();
      const toolRow = (id: string) => tool.locator(`button[data-artifact-row][data-artifact-id="${id}"]`);
      await quoting(expect(toolRow(notes.id), 'the text artifact in the session’s Artifacts tool').toBeVisible({ timeout: 60_000 }), () => mainSaid(again));
      await expect(toolRow(report.id), 'and the page').toBeVisible();
      await toolRow(notes.id).click();
      const record = tool.locator(`[data-artifact-record="${notes.id}"]`);
      await quoting(expect(record, 'the text read from B').toContainText(NOTES_ARTIFACT.text.trim(), { timeout: 60_000 }), async () => `the record: ${await record.innerText().catch(() => '')}\n${mainSaid(again)}`);
      await record.getByRole('button', { name: 'Back to list', exact: true }).click();

      // Open library opens B's library; a rename there is B's store's, as B's own library reads it
      await tool.getByRole('button', { name: 'Open library', exact: true }).click();
      const library = again.locator('[data-library]');
      await expect(library.locator('button[data-library-machine]'), 'the library is B’s').toHaveAttribute('data-library-machine', b.ref, { timeout: 30_000 });
      await expect(library.getByRole('button', { name: `Library on ${B_NAME}` })).toBeVisible();
      const libraryRow = (id: string) => library.locator(`article[data-artifact-row="${id}"]`);
      await expect(libraryRow(notes.id)).toHaveAttribute('aria-label', NOTES_ARTIFACT.title, { timeout: 60_000 });
      await libraryRow(notes.id).getByRole('button', { name: `Actions for ${NOTES_ARTIFACT.title}` }).click();
      await again.getByRole('menuitem', { name: 'Rename…' }).click();
      const rename = again.getByRole('dialog', { name: 'Rename artifact' });
      await rename.getByRole('textbox', { name: 'Title' }).fill(RENAMED);
      await rename.getByRole('button', { name: 'Rename', exact: true }).click();
      await expect(rename).toBeHidden();
      type Rows = { rows: { id: string; title: string }[] };
      await expect
        .poll(async () => (await b.request<Rows>('library.list', {})).rows.find((row) => row.id === notes.id)?.title, { timeout: 60_000, message: `B's own library, over its machine.sock, holds the new title\n${mainSaid(again)}` })
        .toBe(RENAMED);
      await expect(libraryRow(notes.id), 'and A’s view of B’s library follows').toHaveAttribute('aria-label', RENAMED, { timeout: 60_000 });

      // Export › PDF of B's page: B's render host exports it, and Save As pages it to A's folder (the save seam)
      await libraryRow(report.id).getByRole('button', { name: `Actions for ${REPORT.title}` }).click();
      await again.getByRole('menuitem', { name: 'Export', exact: true }).click();
      await again.getByRole('menuitem', { name: 'PDF', exact: true }).click();
      const pdf = join(savedOnA, `${REPORT.title}.pdf`);
      await expect
        .poll(() => (existsSync(pdf) ? readFileSync(pdf).subarray(0, 5).toString('latin1') : ''), { timeout: 180_000, message: 'the PDF B exported, saved in A’s folder' })
        .toBe('%PDF-')
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await paneSaid(again)}\n${mainSaid(again)}\nB's log:\n${bLines(/render|export/i)}`);
        });
      await expect(again.getByRole('region', { name: /^Notifications/ }).getByText(`Saved to ${pdf}`)).toBeVisible();
      console.log(`[e2e:remote] M5a: B's PDF export saved on A, ${readFileSync(pdf).length} bytes`);

      // An HTML file of B's checkout, drawn here from a copy, and Open externally in its bar: a copy paged here is what main
      // hands the OS (the open seam; docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M6)
      writeFileSync(join(checkout, PAGE_ON_B.name), PAGE_ON_B.content);
      // UX wave U7b (O-40): Open library opened the library as a page beside the sidebar; its Back shows the session's space
      // again (its tabs are inert under a page, so the tab is not clicked)
      await backToTabs(again);
      await expect(sessionTab).toHaveAttribute('aria-selected', 'true');
      await openSurface(again, 'Files');
      const files = surface(again, 'files');
      const checkoutRow = files.locator(`[role="treeitem"][data-kind][data-path="${checkout}"]`);
      await expect(checkoutRow, `B's checkout in A's Files tool\n${mainSaid(again)}`).toBeVisible({ timeout: 60_000 });
      await expect(async () => {
        if ((await checkoutRow.getAttribute('aria-expanded')) !== 'true') await checkoutRow.click();
        await expect(checkoutRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
      const pageRow = files.locator(`[role="treeitem"][data-kind][data-path="${join(checkout, PAGE_ON_B.name)}"]`); // UX wave U6b-3a: the tree's row
      await expect(pageRow, 'the page written on B, in A’s tree').toBeVisible({ timeout: 60_000 });
      await pageRow.click();
      const pageViewer = again.locator(`[data-file-viewer][data-path="${join(checkout, PAGE_ON_B.name)}"]`);
      await quoting(expect(pageViewer, 'B’s page drawn here from a copy').toHaveAttribute('data-frame', 'html', { timeout: 60_000 }), async () => `the viewer: ${await pageViewer.innerText().catch(() => '')}\n${mainSaid(again)}`);
      const pageFrame = pageViewer.locator('[data-artifact-frame="html"]');
      const tokenUrl = new RegExp(`^maws-artifact://[0-9a-f]{32}/${PAGE_ON_B.name.replace('.', '\\.')}$`);
      const pageSrc = (await pageFrame.getAttribute('src'))!;
      expect(pageSrc, 'a token and the file’s name, no folder of B’s').toMatch(tokenUrl);
      // the page read through the viewer's iframe as it is at each try: an event in the file's folder (B's writes just
      // above can reach the watch after it is taken) reads the file again and makes the frame again from a new token, which
      // detaches a frame found by the first token's URL. On a failure: the iframe's src now against the first, and the
      // responder's entries for the page (each token's requests)
      const pageDoc = pageViewer.frameLocator('[data-artifact-frame="html"]');
      const srcNow = async () => {
        const now = await pageFrame.getAttribute('src', { timeout: 1_000 }).catch(() => null);
        const entries = (existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n') : []).filter((line) => line.startsWith('frame-entry ') && line.endsWith(`/${PAGE_ON_B.name}`));
        return `the page's iframe src now: ${now ?? '(none)'}; first: ${pageSrc}\nthe responder's entries for the page:\n${entries.join('\n')}`;
      };
      await quoting(expect(pageDoc.locator('#said')).toHaveText('A page in the checkout on B.'), srcNow);
      await quoting(expect(pageDoc.locator('body'), 'its inline script ran').toHaveAttribute('data-ran', 'yes'), srcNow);
      await expect(pageFrame, 'the page drawn is a token’s too').toHaveAttribute('src', tokenUrl);
      await expect(pageViewer.locator('[data-external-row]'), 'no row').toHaveCount(0);
      const open = pageViewer.getByRole('button', { name: 'Open externally', exact: true }); // the bar's
      await open.click();
      // the open seam's lines for the file, less the file frames' own (`frame-decision`, `frame-entry`), which share its log
      const opened = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n') : []).filter((line) => line.endsWith(`/${PAGE_ON_B.name}`) && !line.startsWith('frame-'));
      await quoting(expect.poll(() => opened().length, { timeout: 60_000, message: 'main hands the OS a copy of B’s file' }).toBe(1), async () => `the viewer: ${await pageViewer.innerText().catch(() => '')}\n${mainSaid(again)}`);
      const [copy] = opened();
      expect(copy, 'a copy under this Mac’s copies of B’s files, not B’s path').toContain(`/maws-remote-copies/${b.ref}/`);
      expect(readFileSync(copy!, 'utf8'), 'holding the file’s bytes').toBe(PAGE_ON_B.content);
      await expect(pageViewer.getByRole('alert'), 'nothing refused').toHaveCount(0);
      rmSync(dirname(copy!), { recursive: true, force: true });
    });

    await test.step('M5b: B’s page renders in A’s frame with what B’s store holds, and a document B’s session starts, typed in A’s editor, reads back from B’s store', async () => {
      const sessionTab = mainTabById(again, `session:${address}`);
      const bLines = (pattern: RegExp) => b.log().split('\n').filter((line) => pattern.test(line)).slice(-30).join('\n');

      // B's session starts the plan at A's ask
      await sessionTab.click();
      await composerOf(again).click();
      await again.keyboard.type(PLAN_ASK);
      await again.keyboard.press('Enter');
      await quoting(expect(chatText(again, PLAN_MADE).first(), 'B’s reply once the plan is made').toBeVisible({ timeout: 60_000 }), () => `${mainSaid(again)}\nB's log:\n${bLines(/artifact|tool|maws|replay/i)}`);
      await expect.poll(turnOverOnB, { timeout: 30_000 }).toBe(true);
      type Linked = { artifacts: { id: string; title: string; kind: string }[] };
      const linked = (await b.request<Linked>('artifacts.list', { filter: { appSessionId: app } })).artifacts;
      const report = linked.find((x) => x.kind === 'html' && x.title === REPORT.title)!;
      const plan = linked.find((x) => x.kind === 'document' && x.title === PLAN.title);
      expect(plan, `the plan linked to B’s session in B’s store: ${JSON.stringify(linked)}`).toBeDefined();

      // The page in the Artifacts tool's frame: what B's store holds, read here only over the link (A's own store has no
      // such artifact), the bridge script B's scheme inserts left aside
      const onB = (await b.request<{ content: string }>('library.read', { artifactId: report.id })).content;
      const [heading, paragraph] = [/<h1>([^<]*)<\/h1>/.exec(onB)?.[1], /<p>([^<]*)<\/p>/.exec(onB)?.[1]];
      expect([heading, paragraph], 'B’s store holds the page').toEqual(['Report from B', 'Rendered on B, saved on A.']);
      const pageCall = main(again).locator('section.transcript-artifact[data-artifact-state="registered"]').filter({ hasText: REPORT.title });
      await artifactOpener(pageCall, REPORT.title).click();
      const tool = surface(again, 'artifacts');
      const pageRecord = tool.locator(`[data-artifact-record="${report.id}"]`);
      await quoting(expect(pageRecord, 'the page in the session’s Artifacts tool').toBeVisible({ timeout: 60_000 }), async () => `${await paneSaid(again)}\n${mainSaid(again)}`);
      const frame = pageRecord.frameLocator('[data-artifact-frame="html"]');
      await quoting(expect(frame.locator('h1'), 'B’s page in A’s frame').toHaveText(heading!, { timeout: 60_000 }), async () => `the record: ${await pageRecord.innerText().catch(() => '')}\n${mainSaid(again)}`);
      await expect(frame.locator('p')).toHaveText(paragraph!);
      console.log(`[e2e:remote] M5b: B's page renders in A's frame: ${heading}`);

      // The plan in A's editor: what A types there lands in B's store, as B's own export of it reads it
      await pageRecord.getByRole('button', { name: 'Back to list', exact: true }).click();
      await tool.getByRole('button', { name: 'This session', exact: true }).click();
      const planRow = tool.locator(`button[data-artifact-row][data-artifact-id="${plan!.id}"]`);
      await quoting(expect(planRow, 'the plan in the session’s Artifacts tool').toBeVisible({ timeout: 60_000 }), () => mainSaid(again));
      await planRow.click();
      const editor = tool.locator(`[data-artifact-record="${plan!.id}"] .ds-doc .ProseMirror`);
      await quoting(expect(editor, 'B’s plan in A’s editor').toBeVisible({ timeout: 60_000 }), async () => `${await paneSaid(again)}\n${mainSaid(again)}`);
      await expect(editor, 'writable: A owns B').toHaveAttribute('contenteditable', 'true', { timeout: 30_000 });
      await editor.click();
      await again.keyboard.type(TYPED_PLAN);
      await expect(editor).toContainText(TYPED_PLAN);
      const exported = async () => {
        const { path } = await b.request<{ path: string }>('artifacts.export', { artifactId: plan!.id, format: 'md' });
        return readFileSync(path, 'utf8');
      };
      await expect
        .poll(exported, { timeout: 60_000, message: 'B’s store holds what A typed (B’s own export of the plan)' })
        .toContain(TYPED_PLAN)
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await paneSaid(again)}\n${mainSaid(again)}\nB's log:\n${bLines(/document|artifact|endpoint|stream/i)}`);
        });
      console.log(`[e2e:remote] M5b: what A typed reads back from B's store`);
    });

    // M4: A's own checkout of the org project B's checkout belongs to, so "+ Session" in it offers B. (Added only now, so
    // the steps above show B's project listed by B's declared checkout alone; the row keeps its key, a key table's entry
    // never changing, Interfaces §I.)
    await invoke(again, 'session.projects.add', { directory: aCheckout });
    type Projects = { projects: { directory: string; org?: { key: string } }[] };
    await expect
      .poll(async () => (await invoke<Projects>(again, 'session.projects.list', undefined)).projects.find((p) => p.directory === aCheckout)?.org?.key ?? null, { timeout: 30_000 })
      .toBe(`smns:${PROJECT}`);

    // B's own lines about the spawn and the sessions it started, for a failure
    const bSaid = async () => {
      const intents = await b.request<{ intents: { appSessionId: string; location: unknown }[] }>('session.intent.list').catch((error: unknown) => String(error));
      const engines = await b.request<unknown[]>('engine.sessions').catch((error: unknown) => String(error));
      const lines = b.log().split('\n').filter((line) => /spawn|session\.(create|start|intent)|machine\.op|step-up|refus|setup|replay|endpoint/i.test(line));
      return `B's intents: ${JSON.stringify(intents)}\nB's engine sessions: ${JSON.stringify(engines)}\nB's log:\n${lines.slice(-40).join('\n')}`;
    };
    // sminos's part in a spawn (the harness's fake stands in for it, as for B's first session): B's sminos lists every
    // session on its machine, which then decides its owners' rank on it at B's endpoint; until it does, B's endpoint
    // ranks the spawner as its owner from the spine's launchedBy (P5 O12 M11). `runsOnB`: the session B's engine host
    // runs as the pinned engine session; `listSpawned` lists it then, as sminos would on its start.
    const runsOnB = async (engine: string): Promise<string> => {
      type Live = { appSessionId: string; engineSessionId: string | null };
      let spawnedApp: string | undefined;
      await expect
        .poll(async () => (spawnedApp = (await b.request<Live[]>('engine.sessions')).find((s) => s.engineSessionId === engine)?.appSessionId), {
          timeout: 120_000,
          intervals: [100],
          message: `B's engine host runs the spawned session ${engine}`,
        })
        .toBeDefined()
        .catch(async (error: unknown) => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await paneSaid(again)}\n${mainSaid(again)}\n${await bSaid()}`);
        });
      return spawnedApp!;
    };
    const listOnB = (engine: string, app: string, cwd: string, title: string) => scene!.sminos.list({ engine, app, owners: [scene!.member], project: PROJECT, title, cwd });
    const listSpawned = async (engine: string, cwd: string, title: string): Promise<string> => {
      const spawnedApp = await runsOnB(engine);
      await listOnB(engine, spawnedApp, cwd, title);
      return spawnedApp;
    };
    let first = '';
    await test.step('M4 and O12 M11: "+ Session" on B starts a session that opens in A’s pane before B’s sminos lists it', async () => {
      await newChat(again, A_PROJECT);
      await chooseMachine(again, B_NAME);
      await composerOf(again).click();
      await again.keyboard.type(SPAWN_BRIEF);
      await again.keyboard.press('Enter');
      const spawnedApp = await runsOnB(SPAWNED_SESSION);
      // Nothing listed on B: B's endpoint ranks A's member as the spawner (the bridge), so the pane opens the session and
      // never gives up with "can't place"; a waiting line it shows before B's engine host runs the session clears unlisted
      let gaveUp = false;
      let watching = true;
      const watch = (async () => {
        while (watching) {
          if ((await main(again).getByText(CANT_PLACE(B_NAME)).count().catch(() => 0)) > 0) gaveUp = true;
          await again.waitForTimeout(250).catch(() => (watching = false));
        }
      })();
      try {
        first = await movedTo(again, b.ref, address, bSaid); // the pane showed B’s first session before the New chat tab
      } finally {
        watching = false;
        await watch;
      }
      expect(gaveUp, `the pane never said it can't place the session\n${await paneSaid(again)}`).toBe(false);
      await expect(main(again).getByText(LISTING_WAIT(B_NAME)), `no waiting line once the session opened, nothing listed on B\n${await paneSaid(again)}`).toHaveCount(0);
      expect(bareOf(first), 'the tab moved to the session B started').toBe(spawnedApp);
      // B's sminos records it later with the spawner as owner (its M11 record), and the record taking over changes nothing
      await listOnB(SPAWNED_SESSION, spawnedApp, checkout, 'B’s spawned session');
      await expect(chatText(again, SPAWN_REPLY).first(), `the new session's reply in A's pane\n${mainSaid(again)}\nB's log:\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 60_000 });
      expect(JSON.stringify(await writtenOn(bareOf(first))), 'B’s new session was written the brief').toContain(SPAWN_BRIEF);
      type Spawned = { directory: string; launchedBy?: { member: string } };
      const record = await b.request<Spawned | null>('session.get', { appSessionId: bareOf(first) });
      expect(record?.directory, 'started in B’s checkout').toBe(checkout);
      expect(record?.launchedBy?.member, 'the requester recorded on B’s session').toBe(scene!.member);
    });

    await test.step('M4: "+ Session" on B in a new worktree with a dropped file: the file goes up under the worktree, then one message names it', async () => {
      const tab = await newChat(again, A_PROJECT);
      await chooseMachine(again, B_NAME);
      // the box shows the intent's location, so it holds checked once main's patch of the intent is back
      const worktreeBox = again.locator('[data-project-row]').getByRole('checkbox', { name: 'Worktree' });
      await worktreeBox.click();
      await expect(worktreeBox).toBeChecked({ timeout: 30_000 });
      type Intents = { intents: { appSessionId: string; location: { kind: string; name?: string } | null }[] };
      let name: string | undefined;
      await expect
        .poll(async () => {
          const location = (await invoke<Intents>(again, 'session.intent.list', undefined)).intents.find((i) => i.appSessionId === tab)?.location;
          return (name = location?.kind === 'newWorktree' ? location.name : undefined);
        }, { timeout: 30_000 })
        .toBeDefined();
      const worktree = join(checkout, '.claude', 'worktrees', worktreeDirName(name!));
      const inWorktree = new SideJournal(WORKTREE_SESSION, worktree);
      inWorktree.turn(WORKTREE_REPLY);
      expect(inWorktree.write(journals, 'b-spawned-worktree')).toBe(worktreeFixture);

      await composerOf(again).click();
      await dropTextFile(again, WORKTREE_FILE);
      await again.keyboard.type(WORKTREE_TEXT);
      await again.keyboard.press('Enter');
      const worktreeApp = await listSpawned(WORKTREE_SESSION, worktree, 'B’s worktree session');
      const second = bareOf(await movedTo(again, b.ref, first, bSaid));
      expect(second, 'the tab moved to the session B started').toBe(worktreeApp);
      await expect(chatText(again, WORKTREE_REPLY).first(), `the worktree session's reply in A's pane\n${mainSaid(again)}\nB's log:\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 120_000 });
      type Spawned = { worktree: { path: string } | null };
      expect((await b.request<Spawned | null>('session.get', { appSessionId: second }))?.worktree?.path, 'B’s session runs in the new worktree').toBe(worktree);
      const written = await writtenOn(second);
      expect(written, 'one message, the first the session was written').toHaveLength(1);
      expect(JSON.stringify(written)).toContain(WORKTREE_TEXT);
      const mention = uploadMention(written[0], second);
      expect(mention, `the message names the upload's path on B: ${JSON.stringify(written)}`).not.toBeNull();
      expect(readFileSync(join(worktree, mention!), 'utf8'), 'the path, from the worktree, holds the dropped bytes').toBe(WORKTREE_FILE.content);
      expect(uploadedFiles(worktree, second), 'under the worktree’s desk-uploads').toHaveLength(1);
    });

    // M6: B's own session, started on B as B's owner starts one (its journal the last on B's replay list), which A has
    // never shown and has no record of; sminos lists it, sharing it with A's member, and the endpoint's attention feed then
    // says what waits on it.
    let waitingApp = '';
    let waitingAddress = '';
    const waitingComposer = () => main(again).locator(`[data-composer="${waitingAddress}"]`);
    await test.step('M6: a permission B’s session asks with no tab of it on A shows under Needs attention as its listed row and in the dock badge; ⌘⇧J opens it in A’s pane, and the answer there clears both', async () => {
      await showView(again, 'Attention');
      await again.mouse.move(700, 400); // off the list, which holds still under the pointer
      await expect.poll(() => dockBadge(againApp), { timeout: 30_000, message: 'nothing waits before B asks' }).toBe('');
      waitingApp = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
      waitingAddress = addressOf(b.ref, waitingApp);
      await b.request('session.intent.patch', { appSessionId: waitingApp, patch: { gateway: 'direct' } });
      const begun = await b.request<{ status: string }>('session.start', { appSessionId: waitingApp, message: { content: WAITING_ASK, display: WAITING_ASK }, options: {} });
      expect(begun.status, `B's session starts: ${JSON.stringify(begun)}`).not.toBe('needs_trust');
      await scene!.sminos.list({ engine: WAITING_SESSION, app: waitingApp, owners: [scene!.member], project: PROJECT, title: WAITING_TITLE, cwd: checkout });
      // With no record of A's the listed row stands in: the listing's title, and B's name beside it
      const row = await waitingRowOnA(again, waitingAddress, 'Needs approval');
      await quoting(expect(row, 'B’s permission under A’s Needs attention').toHaveAccessibleName(WAITING_TITLE, { timeout: 60_000 }), async () => `${mainSaid(again)}\n${await bSaid()}`);
      await expect(row, 'only listed: A holds no record of it').toHaveAttribute('data-kind', 'listed');
      await expect(row.locator('[data-machine-chip]')).toHaveText(`@${B_NAME}`);
      await needsAttentionCounts(again, 1);
      await expect.poll(() => dockBadge(againApp), { timeout: 30_000, message: 'the dock badge counts it' }).toBe('1');
      // RW10 G1: its card has the request itself, to be answered there
      await row.hover();
      const asked = again.getByRole('dialog', { name: WAITING_TITLE });
      await quoting(expect(asked).toContainText(`echo ${WAITING_FIRST}`, { timeout: 30_000 }), bSaid);
      await expect(asked.getByRole('button', { name: 'Allow once', exact: true })).toBeEnabled();
      await again.mouse.move(700, 400);
      await expect(asked).toHaveCount(0);
      // ⌘⇧J is the menu item's chord; the item is clicked in main, since a menu accelerator never reaches the menu
      // through Playwright's keys (support/menu.ts)
      expect(await againApp.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('attention.next')?.accelerator ?? null)).toBe('Cmd+Shift+J');
      await menu(againApp, 'attention.next');
      await quoting(expect(waitingComposer(), '⌘⇧J opens B’s session in A’s pane').toBeVisible({ timeout: 60_000 }), async () => `${await paneSaid(again)}\n${mainSaid(again)}`);
      const card = main(again).getByRole('group', { name: 'Approval needed' });
      await expect(card, 'the permission card in A’s pane').toBeVisible({ timeout: 60_000 });
      await expect(card).toContainText(`echo ${WAITING_FIRST}`);
      await card.getByRole('button', { name: 'Allow once', exact: true }).click();
      await expect(card).toBeHidden({ timeout: 30_000 });
      await quoting(expect(chatText(again, WAITING_REPLY).first(), 'the turn goes on on B').toBeVisible({ timeout: 60_000 }), () => b.log().slice(-3000));
      await expect(row, 'answered: nothing in it waits any more').toHaveCount(0, { timeout: 30_000 });
      await expect.poll(() => dockBadge(againApp), { timeout: 30_000, message: 'answered: gone from the dock badge' }).toBe('');
      console.log(`[e2e:remote] M6: B's permission (${waitingAddress}) under Needs attention and in the badge, opened by ⌘⇧J, answered in A's pane, both cleared`);
    });
  } finally {
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// P5 O17 M10 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M10's Proves): the agent's browser on B, seen and
// driven from A's Browser tool. B runs no app: its session's engine is the cua engine stub coming ready
// (test/support/cua-engine.ts), started through the ordinary start path, whose connector plays cua's host and drives
// cua's creation sequence against a page B serves on its loopback (e2e/support/headless-browser.ts's `/remote`), so the
// tab is a headless one in B's render host. A opens B's session from its listed row and the Browser tool shows the
// agent's group on B; then A sees the tab and its pixels under `view` (it owns the session), and after Take control A's
// click on the page's button changes B's page and the next frame shows it, what A types reaches B's field once, and A's
// Enter submits a form and breaks a text area's line (the producer's character event).
// Held below e2e level: a `view`-only member, another session's tab, a non-owner's step-up, a revocation and a slow
// carrier (test/endpoint/browser-screencast.test.ts); a hidden tool, an older peer and an engine change
// (src/renderer/src/tools/browser/remote/View.test.tsx and client.test.ts); B's app arriving
// (src/mawsd/daemon-browser.test.ts).
const BROWSER_PROJECT = 'e2e-remote-browser';
const BLANK_AT = { x: 900, y: 600 }; // a point of `/remote` nothing is drawn at, in the viewport's DIP
// a form of one field and a text area the agent adds to B's `/remote`, in the viewport's DIP
const FORM_FIELD = { x: 40, y: 220, width: 200, height: 30 } as const;
const AREA = { x: 40, y: 270, width: 200, height: 60 } as const;
const centre = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

// A viewport point of the agent's tab A shows, as client coordinates through its canvas's fitted image
function remotePoint(page: Page, at: { x: number; y: number }): Promise<{ x: number; y: number }> {
  return page.evaluate(([x, y]) => {
    const box = document.querySelector<HTMLElement>('[data-browser-view="panel"] [data-remote-browser]')!;
    const canvas = box.querySelector('canvas')!;
    const [vw, vh] = box.dataset.remoteViewport!.split('x').map(Number) as [number, number];
    const r = canvas.getBoundingClientRect();
    const scale = Math.min(r.width / canvas.width, r.height / canvas.height);
    const left = r.left + (r.width - canvas.width * scale) / 2;
    const top = r.top + (r.height - canvas.height * scale) / 2;
    return { x: left + (x / vw) * canvas.width * scale, y: top + (y / vh) * canvas.height * scale };
  }, [at.x, at.y] as const);
}

// The colour A's canvas holds at a viewport point of the shown tab, or null before a frame
function remotePixel(page: Page, at: { x: number; y: number }): Promise<number[] | null> {
  return page.evaluate(([x, y]) => {
    const box = document.querySelector<HTMLElement>('[data-browser-view="panel"] [data-remote-browser]');
    const canvas = box?.querySelector('canvas');
    if (!box?.dataset.remoteViewport || !canvas || canvas.width === 0) return null;
    const [vw, vh] = box.dataset.remoteViewport.split('x').map(Number) as [number, number];
    const data = canvas.getContext('2d')!.getImageData(Math.floor((x / vw) * canvas.width), Math.floor((y / vh) * canvas.height), 1, 1).data;
    return [data[0]!, data[1]!, data[2]!];
  }, [at.x, at.y] as const);
}
const isWhite = (rgb: number[] | null) => rgb !== null && rgb.every((c) => c > 200);
const isClicked = (rgb: number[] | null) => rgb !== null && rgb[0]! > 150 && rgb[1]! < 100 && rgb[2]! < 100; // CLICKED_RGB through JPEG

test('O17 M10: the agent’s tab on B, which runs no app, seen and driven from A’s Browser tool', async () => {
  test.setTimeout(600_000);
  const root = realpathSync(mkdtempSync('/tmp/mrv-')); // short: the connectors' control sockets are in the sessions' directories
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-'));
  const repo = join(root, 'r0');
  mkdirSync(repo);
  const bin = writeCuaEngine(join(root, 'cua-engine'), { ready: true, retry: true, control: true, lifeMs: 600_000 });
  const pages = await startPages();
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // short: the session's cua socket is under B's profile
        env: { MAWS_E2E_ENGINE_BIN: bin },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [repo]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    });
    const { b } = scene;
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    // B's session, through the ordinary start path, listed through sminos
    type Status = { process: string; turn: unknown; pid: number | null; engineSessionId: string | null };
    const added = await b.request<{ id: string }>('session.projects.add', { directory: repo });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: added.id, location: { kind: 'directory', path: repo } })).appSessionId;
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: 'o17 m10', display: 'o17 m10' }, options: { gateway: 'direct' } });
    expect(started.status, `B's session starts (${JSON.stringify(started)})`).toBe('starting');
    let engine: string | null = null;
    await expect
      .poll(async () => {
        const st = await b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
        engine = st?.engineSessionId ?? null;
        return st !== null && st.process === 'ready' && st.turn === null && st.pid !== null && engine !== null;
      }, { timeout: 60_000, message: `${app}'s engine ready on B, its first turn ended\n${b.log().slice(-3000)}` })
      .toBe(true);
    await scene.sminos.list({ engine: engine!, app, owners: [scene.member], project: BROWSER_PROJECT, title: 'B’s browsing session', cwd: repo });
    const address = addressOf(b.ref, app);
    // the agent's tab, against B's loopback; the session's connector keeps its lease (its debugger attached)
    const connector = async (): Promise<ConnectorControl> => {
      let control: ConnectorControl | null = null;
      await expect.poll(async () => (control = await connectorControl(repo).catch(() => null)) !== null, { timeout: 30_000, message: `the connector in ${repo} listens on its control socket` }).toBe(true);
      return control!;
    };
    const cua = await connector();
    const created = await answered('the agent’s creation sequence on B', cua.sequence(pages.url('/remote')));
    const onB = async (expression: string): Promise<unknown> => {
      const answer = await cua.call<{ result: { value: unknown } }>('debugger.sendCommand', { debuggee: { tabId: created.tabId }, method: 'Runtime.evaluate', params: { expression, returnByValue: true }, timeoutMs: 3_000 });
      if (!answer.ok) throw new Error(answer.error);
      return answer.result.result.value;
    };

    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(true), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
    keepMainLines(a);
    const page = a.page;
    await expect
      .poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B comes up\n${mainSaid(page)}` })
      .toBe('up');
    await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === app), { timeout: 60_000, message: `B's browsing session is a row of A's\n${mainSaid(page)}` }).toBe(true);
    await expandMachine(page, b.ref);
    const row = sessionRow(page, address);
    await expect(row, `B's row in A's sidebar\n${mainSaid(page)}`).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect(mainTabById(page, `session:${address}`)).toBeVisible({ timeout: 30_000 });
    await openSurface(page, 'Browser');
    const tool = surface(page, 'browser');
    const group = tool.locator('[data-browser-agent-group]');
    const canvas = tool.locator('[data-remote-browser]');
    const toolSaid = async () => `the tool: ${(await tool.innerText().catch(() => '')).replace(/\s+/g, ' ')}\nthe canvas: ${JSON.stringify(await canvas.evaluate((el) => ({ ...(el as HTMLElement).dataset })).catch(() => null))}\n${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`;

    await test.step('A sees the tab B’s agent made against B’s loopback, its title, address and pixels, under view', async () => {
      await quoting(expect(group, 'the agent’s group on B').toContainText(`Agent on ${B_NAME}`, { timeout: 60_000 }), toolSaid);
      await quoting(expect(canvas, 'the agent’s tab shown of itself, live').toHaveAttribute('data-remote-stream', 'live', { timeout: 60_000 }), toolSaid);
      const chips = group.locator('[data-browser-agent-chip]');
      await expect(chips).toHaveCount(1);
      await expect(chips).toContainText('remote');
      await expect(tool.locator('[data-browser-remote-url]')).toHaveText(pages.url('/remote'));
      await expect.poll(async () => isWhite(await remotePixel(page, BLANK_AT)), { timeout: 30_000, message: 'the page’s white, drawn' }).toBe(true);
      console.log(`[e2e:remote] M10: A shows B's agent tab ${await canvas.getAttribute('data-remote-tab')}, frame ${await canvas.getAttribute('data-remote-seq')}, ${await canvas.getAttribute('data-remote-viewport')}`);
    });

    await test.step('after Take control, A’s click changes B’s page and the next frame shows it; what A types reaches B’s field once', async () => {
      await tool.getByRole('button', { name: 'Take control', exact: true }).click();
      await quoting(expect(tool.locator('[data-remote-control-state="held"]'), 'A has control').toHaveText('You have control', { timeout: 60_000 }), toolSaid);
      const button = await remotePoint(page, { x: BUTTON.x + BUTTON.width / 2, y: BUTTON.y + BUTTON.height / 2 });
      await page.mouse.click(button.x, button.y);
      await quoting(expect.poll(async () => isClicked(await remotePixel(page, BLANK_AT)), { timeout: 30_000, message: 'the next frame shows the click' }).toBe(true), toolSaid);
      const field = await remotePoint(page, { x: FIELD.x + FIELD.width / 2, y: FIELD.y + FIELD.height / 2 });
      await page.mouse.click(field.x, field.y);
      await page.keyboard.type('hi');
      // the agent's commands wait out the person's input (3 s after the last), then read B's page
      await expect(async () => expect(await onB(`[document.querySelector('#state').textContent, document.querySelector('#field').value, document.activeElement?.id ?? null]`)).toEqual(['clicked', 'hi', 'field'])).toPass({ timeout: 30_000 });
      // Enter acts at its keypress: a form of one field submits, and a text area breaks its line
      const place = (id: string, box: { x: number; y: number; width: number; height: number }) => `#${id}{position:absolute;left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px;box-sizing:border-box}`;
      await onB(
        `(() => { window.__submitted = 0; const style = document.createElement('style'); style.textContent = ${JSON.stringify(place('submit-field', FORM_FIELD) + place('area', AREA))}; ` +
          `const form = document.createElement('form'); form.addEventListener('submit', (e) => { e.preventDefault(); window.__submitted += 1; }); form.innerHTML = '<input id="submit-field">'; ` +
          `const area = document.createElement('textarea'); area.id = 'area'; document.head.append(style); document.body.append(form, area); return true; })()`,
      );
      const formField = await remotePoint(page, centre(FORM_FIELD));
      await page.mouse.click(formField.x, formField.y);
      await page.keyboard.press('Enter');
      const area = await remotePoint(page, centre(AREA));
      await page.mouse.click(area.x, area.y);
      await page.keyboard.type('a');
      await page.keyboard.press('Enter');
      await page.keyboard.type('b');
      await expect(async () => expect(await onB(`[window.__submitted, document.querySelector('#area').value]`), 'the form submitted once; the text area has two lines').toEqual([1, 'a\nb'])).toPass({ timeout: 30_000 });
    });
  } finally {
    await a?.cleanup();
    await scene?.stop();
    await pages.close();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Machine first (the owner's ask of 2026-11-06: "let machine be chosable without choosing project. If I just want to open
// a session on mini, in a certain directory with no git, I should be able to"), on e2e:remote's scene over the relay, B's
// HOME a folder of the scene's own, nothing trusted on B. A New chat tab's machine chip opens whenever A reaches
// another machine, project or none, and with B chosen the project chip offers B's places. From A, which has no project
// of its own: a New chat tab, B chosen; "New project" on B walks B's home to a folder that no git repository holds, B's
// trust card for it, Trust and the registration, and the brief's Send starts the session there (B's trust bootstrap, then
// the session); then a second New chat tab, B and "Don't work in a project": the first Send is refused
// untrusted (B's home is trusted nowhere) and the tab keeps its text, the Review trust… of the line above its box shows B's trust card for
// its home, Trust and start sends again, and B starts the session in its home with no project. Claude Code never saves
// trust for a home folder, so that start runs no bootstrap (services/sessions/launch-mapping.ts, `trustMapping`: each
// launch attests it), and B's replay list holds none before the home session's journal.
// In A's sidebar both sessions sit under B's machine row: each is listed under a project the key table gives no row key
// (a listing's `orgKey` is the table's entry for its project, main/org/rows.ts), so its listing files under its machine,
// and the record A reads over the link files where its listing is, whether or not B's registry entry for the folder
// has reached A (stores/org-projects.ts, ticket 644).
const MF_FOLDER_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c8'; // the engine session ids the journals pin
const MF_HOME_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c9';
const MF_FOLDER = ['Scratch', 'loose-notes'] as const; // the folder's path from B's home, no git repository on it
const MF_FOLDER_BRIEF = 'Start on B in the loose folder.';
const MF_FOLDER_REPLY = 'Started on B in a folder with no git.';
const MF_HOME_BRIEF = 'Start on B in no project.';
const MF_HOME_REPLY = 'Started on B in its home.';
// sminos's projects and titles for the two sessions' listings: no `.smns` names either folder, and no project of A's joins
const MF_FOLDER_LISTED = { project: 'e2e-remote-loose', title: 'B’s session in a folder with no git' };
const MF_HOME_LISTED = { project: 'e2e-remote-home', title: 'B’s session in its home' };
const NO_PROJECT = 'No project'; // the project menu's last action (the word cut, C70: "Don't work in a project" before it)
test('machine first: a New chat tab with no project starts on B, in a folder with no git that New project registers there, and with Don’t work in a project in B’s home once its trust is reviewed', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-mf-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-mf-'));
  const journals = join(root, 'journals');
  const bHome = join(root, 'b-home');
  const folder = join(bHome, ...MF_FOLDER);
  const folderName = MF_FOLDER[MF_FOLDER.length - 1];
  mkdirSync(journals);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'notes.txt'), 'Notes on B, in no repository.\n');
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    // B keeps its own default route, the machine's own, which the login its engine reports verifies
    const login = [{ label: 'Login', value: B_LOGIN }, { label: 'Organization', value: B_ORGANIZATION }];
    const inFolder = new SideJournal(MF_FOLDER_SESSION, folder, login);
    inFolder.turn(MF_FOLDER_REPLY);
    const folderFixture = inFolder.write(journals, 'b-mf-folder');
    const atHome = new SideJournal(MF_HOME_SESSION, bHome, login);
    atHome.turn(MF_HOME_REPLY);
    const homeFixture = atHome.write(journals, 'b-mf-home');
    scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // the replay writes a session's transcript only into a config home that is its own real path
        // B's launches in order: the folder's trust bootstrap, the folder's session, then the home's session, which no
        // bootstrap precedes (a home's trust is attested at each launch); the refused start launches nothing
        env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: [join(REPO_ROOT, TRUST_BOOTSTRAP), folderFixture, homeFixture].join(','), HOME: bHome, DISABLE_AUTOUPDATER: '1' },
        // onboarding done and the journals' mode; nothing trusted, B's home included, so both trust cards are B's own
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: {} }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    });
    const { b } = scene;
    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } }); // the registration's and the spawns' step-ups, accepted
    keepMainLines(a);
    const { page } = a;
    await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B comes up over the relay\n${mainSaid(page)}` }).toBe('up');
    const bSaid = async () => {
      const engines = await b.request<unknown[]>('engine.sessions').catch((error: unknown) => String(error));
      const lines = b.log().split('\n').filter((line) => /spawn|session\.(create|start|intent|projects|trust)|machine\.(op|folders|setupTrust)|step-up|refus|setup|trust|replay|endpoint|route/i.test(line));
      return `B's engine sessions: ${JSON.stringify(engines)}\nB's log:\n${lines.slice(-40).join('\n')}`;
    };
    type Live = { appSessionId: string; engineSessionId: string | null };
    const enginesOnB = async () => (await b.request<Live[]>('engine.sessions')).map((s) => s.engineSessionId);
    const projectsOnB = async () => (await b.request<{ projects: { id: string; directory: string }[] }>('session.projects.list')).projects;
    const recordOnB = (app: string) => b.request<{ directory: string; projectId: string | null } | null>('session.get', { appSessionId: app });
    // The app session B's engine host runs under the engine session id `engine`, once it runs it.
    const runsOnB = async (engine: string, what: string): Promise<string> => {
      let app = '';
      await quoting(
        expect.poll(async () => (app = (await b.request<Live[]>('engine.sessions')).find((s) => s.engineSessionId === engine)?.appSessionId ?? ''), { timeout: 120_000, intervals: [100], message: what }).not.toBe(''),
        async () => `${await paneSaid(page)}\n${mainSaid(page)}\n${await bSaid()}`,
      );
      return app;
    };
    // A session's row under B's machine row in A's sidebar (`p:machine:<B>`, named B); a failure names every row there is.
    const sidebarSaid = async () => {
      const projects = await sidebarOf(page).locator('[data-kind="project"]').evaluateAll((els) => els.map((el) => `${el.getAttribute('data-tree-id')} "${el.getAttribute('aria-label')}"`)).catch(() => []);
      const sessions = await sidebarOf(page).locator('[role="treeitem"][data-tree-id^="s:"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-tree-id'))).catch(() => []);
      return `the sidebar's project rows: ${projects.join('; ') || 'none'}\nits session rows: ${sessions.join('; ') || 'none'}\n${mainSaid(page)}`;
    };
    const underB = async (address: string, what: string) => {
      await showProjectList(page);
      await quoting(expect(machineRow(page, b.ref), 'B’s machine row in A’s sidebar').toBeVisible({ timeout: 60_000 }), sidebarSaid);
      await expandMachine(page, b.ref);
      await quoting(arrivedRow(page, b.ref, address), async () => `${what}\n${await sidebarSaid()}`);
    };

    await test.step('a New chat tab with no project: its machine chip is enabled and opens, and B is chosen; on B no place is chosen yet', async () => {
      await newChatInNoProject(page);
      await chooseMachine(page, B_NAME);
      await expect(projectChip(page, null), 'on B, no place chosen yet').toBeVisible();
    });

    const sheet = page.getByRole('dialog', { name: `New project on ${B_NAME}` });
    let folderAddress = '';
    await test.step('New project on B: B’s folder sheet walked to a folder in B’s home that no git repository holds, trusted on B and registered there; the chip names B’s new project, and Send starts the session in it on B, after B’s trust bootstrap', async () => {
      await projectChip(page, null).click();
      await expect(placesMenu(page).getByPlaceholder('Search projects'), 'the menu this Mac’s project chip has').toBeVisible();
      await expect(placeItem(page, NO_PROJECT)).toBeVisible();
      await placeItem(page, 'New project').click();
      await quoting(expect(sheet, 'B’s folder sheet').toBeVisible({ timeout: 30_000 }), async () => `the dialogs: ${(await page.getByRole('dialog').allInnerTexts().catch(() => [])).join(' | ') || 'none'}\n${mainSaid(page)}\n${await bSaid()}`);
      const folders = sheet.getByRole('list', { name: `Folders on ${B_NAME}` });
      for (const name of MF_FOLDER) await folders.getByRole('button', { name, exact: true }).click();
      await expect(sheet.getByText(`~/${MF_FOLDER.join('/')}`, { exact: true }), 'the folder shown').toBeVisible();
      await sheet.getByRole('button', { name: 'Use this folder', exact: true }).click();
      const card = page.getByRole('dialog', { name: `Trust this folder on ${B_NAME}?` });
      await quoting(expect(card, 'B’s trust card: the folder isn’t trusted there').toBeVisible({ timeout: 60_000 }), async () => `the sheet: ${await sheet.innerText({ timeout: 1_000 }).catch(() => 'gone')}\n${mainSaid(page)}\n${await bSaid()}`);
      await expect(card).toContainText(folder);
      await card.getByRole('button', { name: 'Trust', exact: true }).click();
      await quoting(expect(page.getByRole('dialog', { name: /^(New project|Trust this folder) on / }), 'the sheet closes once B registered the folder').toHaveCount(0, { timeout: 60_000 }), async () => `${mainSaid(page)}\n${await bSaid()}`);
      await expect.poll(async () => (await projectsOnB()).map((p) => p.directory), { timeout: 30_000, message: 'B registered the folder' }).toContain(folder);
      await expect(projectChip(page, folderName), 'the chip names B’s new project').toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: `Machine ${B_NAME}`, exact: true }), 'still on B').toBeVisible();

      await composerOf(page).click();
      await page.keyboard.type(MF_FOLDER_BRIEF);
      await page.keyboard.press('Enter');
      // the session's pin is the second launch on B's replay list: the first, the trust bootstrap, ran before it
      const app = await runsOnB(MF_FOLDER_SESSION, 'B’s engine host runs the folder’s session, after its trust bootstrap');
      folderAddress = addressOf(b.ref, app);
      await scene!.sminos.list({ engine: MF_FOLDER_SESSION, app, owners: [scene!.member], ...MF_FOLDER_LISTED, cwd: folder });
      expect(bareOf(await movedTo(page, b.ref, null, bSaid)), 'the New chat tab moved to the session B started').toBe(app);
      await expect(chatText(page, MF_FOLDER_REPLY).first(), `its turn in A's pane\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      const record = await recordOnB(app);
      expect(record?.directory, 'it runs in the folder on B').toBe(folder);
      expect(record?.projectId, 'in the project B registered for the folder').toBe((await projectsOnB()).find((p) => p.directory === folder)?.id);
      await underB(folderAddress, 'its row under B’s machine row: its listing’s project has no row key on A');
    });

    await test.step('a second New chat tab, B and Don’t work in a project: the first Send is refused untrusted, Review trust… shows B’s trust card for its home, and Trust and start sends again, so B starts the session in its home with no project', async () => {
      await newChatInNoProject(page);
      await chooseMachine(page, B_NAME);
      await projectChip(page, null).click();
      await expect(placeItem(page, folderName), 'B’s own projects, the folder registered there among them').toBeVisible({ timeout: 30_000 });
      await placeItem(page, NO_PROJECT).click();
      await expect(projectChip(page, 'No project'), 'the chip says so').toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: `Machine ${B_NAME}`, exact: true }), 'still on B').toBeVisible();

      await composerOf(page).click();
      await page.keyboard.type(MF_HOME_BRIEF);
      await page.keyboard.press('Enter');
      // B's home is trusted nowhere: B refuses the start (`untrusted`), launching nothing, and the tab keeps its text; the
      // line above the box offers the trust card (read before the card's sheet hides the composer)
      const review = page.getByRole('status', { name: 'Starting', exact: true }).getByRole('button', { name: 'Review trust…', exact: true });
      await quoting(expect(review, 'the refusal’s line offers B’s trust card').toBeVisible({ timeout: 120_000 }), async () => `${await paneSaid(page)}\n${mainSaid(page)}\n${await bSaid()}`);
      expect(await enginesOnB(), 'nothing started on B').not.toContain(MF_HOME_SESSION);
      await expect(composerOf(page), 'the refused Send kept the brief').toContainText(MF_HOME_BRIEF);
      await review.click();
      const card = page.getByRole('dialog', { name: `Trust this folder on ${B_NAME}?` });
      await quoting(expect(card, 'B’s trust card names its home').toContainText(bHome, { timeout: 60_000 }), async () => `the card: ${await card.innerText({ timeout: 1_000 }).catch(() => 'none')}\n${mainSaid(page)}\n${await bSaid()}`);
      await card.getByRole('button', { name: 'Trust and start', exact: true }).click();

      // no bootstrap for a home: the session's pin is the next launch on B's replay list
      const app = await runsOnB(MF_HOME_SESSION, 'B’s engine host runs the home’s session, its trust attested at the launch');
      const address = addressOf(b.ref, app);
      await scene!.sminos.list({ engine: MF_HOME_SESSION, app, owners: [scene!.member], ...MF_HOME_LISTED, cwd: bHome });
      expect(bareOf(await movedTo(page, b.ref, folderAddress, bSaid)), 'the second New chat tab moved to the session B started').toBe(app);
      await expect(chatText(page, MF_HOME_REPLY).first(), `its turn in A's pane\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      expect(await recordOnB(app), 'it runs in B’s home, in no project').toMatchObject({ directory: bHome, projectId: null });
      await underB(address, 'its row under B’s machine row, where another machine’s sessions in no project sit');
      console.log(`[e2e:remote] machine first: ${folderAddress} in ${folder}, ${address} in B's home, both under B's machine row`);
    });
  } finally {
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// RW9 F1 (docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md): a folder of B's in a New chat tab that has no
// session yet. Files shows it over the link; another folder in its place is refused, before and after B restarts, though
// its bytes and remote are the same; B restarted under the same folder asks nothing; and Send starts the
// chat in it (F6's scenes have the rest of that). `[rw9-f1]` lines: the first tree and file against the same of a session in the same folder on B.
const OF_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000d1';
const OF_FOLDER = 'studio-repo';
const OF_BRIEF = 'Start in the folder I looked at.';
const OF_REPLY = 'Started in the folder on B.';
const OF_FILE = 'notes.txt';
const OF_TEXT = 'Read on A before any chat.';

test('a folder first: Files shows a folder on B before a chat starts there, tells another folder in its place from it, and Send starts the chat in it', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-of-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-of-'));
  const journals = join(root, 'journals');
  const bHome = join(root, 'b-home');
  const folder = join(bHome, OF_FOLDER);
  mkdirSync(journals);
  // The same folder each time: the same bytes, commit and remote (the dates are fixed), so nothing but the folder differs.
  const makeFolder = (at: string) => {
    mkdirSync(join(at, 'src'), { recursive: true });
    writeFileSync(join(at, OF_FILE), `${OF_TEXT}\n`);
    writeFileSync(join(at, 'src', 'main.ts'), 'export const here = true;\n');
    writeFileSync(join(at, 'dot.png'), Buffer.from(PNG, 'base64'));
    git(at, 'init', '-q', '-b', 'main');
    git(at, 'remote', 'add', 'origin', 'https://example.invalid/studio.git');
    git(at, 'add', '.');
    git(at, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '--date', '2026-12-30T00:00:00Z', '-m', 'first');
  };
  makeFolder(folder);
  let past = 0;
  const replaceFolder = () => {
    renameSync(folder, join(root, `was-${past++}`)); // kept, so its inode is not given to the next
    makeFolder(folder);
  };
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    const journal = new SideJournal(OF_SESSION, folder, [{ label: 'Login', value: B_LOGIN }, { label: 'Organization', value: B_ORGANIZATION }]);
    journal.turn(OF_REPLY);
    scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // as machine first's
        env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(journals, 'b-of'), HOME: bHome, DISABLE_AUTOUPDATER: '1' },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [folder]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    });
    const { b } = scene;
    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
    keepMainLines(a);
    const { page } = a;
    const files = surface(page, 'files');
    const said = async () => `Files: ${(await files.innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 1_000)}\n${mainSaid(page)}\nB's log:\n${b.log().split('\n').filter((line) => /folder|bind|refus|endpoint|session\.projects/i.test(line)).slice(-30).join('\n')}`;
    const linkUp = () => expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B is up\n${mainSaid(page)}` }).toBe('up');
    await linkUp();
    const treeRow = (name: string) => files.locator(`[role="treeitem"][data-kind][data-path="${name === '' ? folder : join(folder, name)}"]`);
    const listed = async (what: string) => {
      await quoting(expect(treeRow(''), what).toBeVisible({ timeout: 60_000 }), said);
      await expect(async () => {
        if ((await treeRow('').getAttribute('aria-expanded')) !== 'true') await treeRow('').click();
        await expect(treeRow(OF_FILE)).toBeVisible({ timeout: 2_000 });
      }, what).toPass({ timeout: 30_000 });
    };
    const shown = async (from: number, wait: Promise<unknown>) => (await wait, Date.now() - from);
    const projectsOnB = async () => (await b.request<{ projects: { directory: string }[] }>('session.projects.list')).projects.map((p) => p.directory);
    const took: Record<string, number> = {};
    const shots = join(REPO_ROOT, 'test-results', 'rw9-f1');
    mkdirSync(shots, { recursive: true });

    await test.step('Open folder… on B: the folder is in the chat, Files shows its tree, and a file opens beside the chat', async () => {
      await newChatInNoProject(page);
      await chooseMachine(page, B_NAME);
      await openSurface(page, 'Files');
      await expect(files.getByText('No folder yet'), 'Files says there is no folder yet').toBeVisible({ timeout: 30_000 });
      await projectChip(page, null).click();
      await placeItem(page, 'Open folder').click();
      const sheet = page.getByRole('dialog', { name: `Open a folder on ${B_NAME}` });
      await quoting(expect(sheet).toBeVisible({ timeout: 30_000 }), said);
      await sheet.getByRole('list', { name: `Folders on ${B_NAME}` }).getByRole('button', { name: OF_FOLDER, exact: true }).click();
      await expect(sheet.getByText(`~/${OF_FOLDER}`, { exact: true })).toBeVisible();
      const from = Date.now();
      await sheet.getByRole('button', { name: 'Open', exact: true }).click();
      took.folderTree = await shown(from, listed('B’s folder in Files, no chat started'));
      await expect(projectChip(page, OF_FOLDER), 'the chip names the folder').toBeVisible({ timeout: 30_000 });
      const read = Date.now();
      await treeRow(OF_FILE).click();
      const viewer = page.locator(`[data-file-viewer][data-path="${join(folder, OF_FILE)}"]`);
      took.folderFile = await shown(read, quoting(expect(viewer.getByText(OF_TEXT)).toBeVisible({ timeout: 30_000 }), said));
      await expect(viewer, 'and can be edited').toHaveAttribute('data-editable', 'true', { timeout: 60_000 }); // RW9 F3
      expect(await projectsOnB(), 'opening registered nothing on B').not.toContain(folder);
      for (const theme of ['dark', 'light'] as const) {
        await invoke(page, 'settings.set', { theme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.screenshot({ path: join(shots, `folder-before-chat-${theme}.png`) });
      }
    });

    await test.step('a picture opens', async () => {
      await treeRow('dot.png').click();
      const picture = page.locator(`[data-file-viewer][data-path="${join(folder, 'dot.png')}"] img`).first();
      await quoting(expect(picture).toBeVisible({ timeout: 30_000 }), said);
      expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth), 'drawn from B’s bytes').toBe(1);
      await treeRow(OF_FILE).click();
    });

    await test.step('a file written on B shows with no click', async () => {
      writeFileSync(join(folder, 'added.txt'), 'new\n');
      await quoting(expect(treeRow('added.txt')).toBeVisible({ timeout: 30_000 }), said);
    });

    const another = files.getByText('Another folder is here now').first();
    const openThis = async () => {
      await files.getByRole('button', { name: 'Open this one', exact: true }).first().click();
      await listed('the folder there now, once the person opens it');
    };
    await test.step('another folder of the same bytes and remote in its place, while B runs: said, and opened by one press', async () => {
      replaceFolder();
      await quoting(expect(another).toBeVisible({ timeout: 60_000 }), said);
      await page.screenshot({ path: join(shots, 'another-folder-light.png') });
      await openThis();
    });

    await test.step('B restarted under the same folder: the tree again, and no question', async () => {
      await b.restart();
      await linkUp();
      writeFileSync(join(folder, 'after-restart.txt'), 'new\n');
      await quoting(expect(treeRow('after-restart.txt'), 'the tree is B’s of now').toBeVisible({ timeout: 60_000 }), said);
      await expect(another).toHaveCount(0);
    });

    await test.step('another folder in its place while B was down: said once B is back, and opened by one press', async () => {
      await b.restart({ between: replaceFolder });
      await linkUp();
      await quoting(expect(another).toBeVisible({ timeout: 60_000 }), said);
      await openThis();
    });

    await test.step('Send starts the chat in it, and adds nothing first', async () => {
      await composerOf(page).click();
      await page.keyboard.type(OF_BRIEF);
      expect(await projectsOnB(), 'nothing registered before Send').not.toContain(folder);
      await page.keyboard.press('Enter');
      type Live = { appSessionId: string; engineSessionId: string | null };
      let app = '';
      await quoting(expect.poll(async () => (app = (await b.request<Live[]>('engine.sessions')).find((s) => s.engineSessionId === OF_SESSION)?.appSessionId ?? ''), { timeout: 120_000, message: 'B runs the session' }).not.toBe(''), async () => `${await paneSaid(page)}\n${await said()}`);
      await scene!.sminos.list({ engine: OF_SESSION, app, owners: [scene!.member], project: 'e2e-remote-of', title: 'B’s session in the folder', cwd: folder });
      expect(bareOf(await movedTo(page, b.ref, null, said))).toBe(app);
      await expect(chatText(page, OF_REPLY).first()).toBeVisible({ timeout: 60_000 });
      expect((await b.request<{ directory: string } | null>('session.get', { appSessionId: app }))?.directory).toBe(folder);

      // the session's own Files, on the same folder and link
      const from = Date.now();
      await openSurface(page, 'Files');
      took.sessionTree = await shown(from, listed('the session’s tree'));

      // the same reads by each name, the link and B warm: medians of 25, each kind in turn
      const opened = await invoke<{ status: string; binding: string }>(page, 'folder.open', { path: folder }, b.ref);
      expect(opened.status).toBe('open');
      const timed = async (name: string, input: unknown) => {
        const begun = performance.now();
        await invoke(page, name, input, b.ref);
        return performance.now() - begun;
      };
      const kinds: [string, string, unknown][] = [
        ['folder.list', 'folder.list', { binding: opened.binding }],
        ['files.list', 'files.list', { appSessionId: app, path: folder }],
        ['folder.read', 'folder.read', { binding: opened.binding, path: join(folder, OF_FILE) }],
        ['files.read', 'files.read', { appSessionId: app, path: join(folder, OF_FILE) }],
      ];
      const reads: Record<string, number[]> = {};
      for (let i = 0; i < 25; i++) for (const [label, name, input] of kinds) (reads[label] ??= []).push(await timed(name, input));
      const median = (all: number[]) => [...all].sort((x, y) => x - y)[Math.floor(all.length / 2)]!;
      for (const [label, all] of Object.entries(reads)) took[label] = Number(median(all).toFixed(1));
      console.log(`[rw9-f1] ms: ${JSON.stringify(took)}`);
    });
  } finally {
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// Put a real watch refresh across the cut. Stop at main's door, after the window sent the reads but before
// they can reach B. Once down, let the normal handlers answer them, and check that the cut did catch each read.
async function holdFolderReads(app: ElectronApplication, file: string, tree: boolean) {
  const gate = await app.evaluateHandle(({ ipcMain }, { file, folder, tree }) => {
    type Handler = (event: unknown, input: { path: string }, ...rest: unknown[]) => Promise<{ ok: boolean; error?: { code: string } }>;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const held = new Set<string>();
    const answers: Promise<string | undefined>[] = [];
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const reads = new Map([['maws:cmd:folder.read', file]]);
    if (tree) reads.set('maws:cmd:folder.list', folder);
    const originals = new Map<string, Handler>();
    for (const [channel, path] of reads) {
      const read = handlers.get(channel)!;
      originals.set(channel, read);
      handlers.set(channel, (event, input, ...rest) => {
        if (input.path !== path) return read(event, input, ...rest);
        held.add(channel);
        const answer = wait.then(() => read(event, input, ...rest));
        answers.push(answer.then((result) => result.error?.code));
        return answer;
      });
    }
    return {
      ready: () => held.size === reads.size,
      finish() {
        for (const [channel, read] of originals) handlers.set(channel, read);
        release();
        return Promise.all(answers);
      },
    };
  }, { file, folder: dirname(file), tree });
  writeFileSync(file, readFileSync(file)); // a change event without changing the text or its hash
  await expect.poll(() => gate.evaluate((g) => g.ready()), { timeout: 30_000, message: 'the watch has sent its refresh' }).toBe(true);
  return async () => {
    const codes = await gate.evaluate((g) => g.finish());
    await gate.dispose();
    for (const code of codes) expect(code).toBe('host_unavailable');
  };
}

// RW9 F2 (docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, F2): a folder on another machine is a place
// to leave, find and come back to, in a chat that isn't started. Both routes to the machine. The machine runs on this Mac,
// so the folder's path is a folder here too: what is shown while the way there is cut could only be this Mac's.
const CB_NAME = 'studio';
const CB_FILE = 'README.md';
const CB_TEXT = 'Atlas keeps the maps in step.';
const CB_AWAY = `${CB_NAME} doesn’t answer`;
type HeldChat = { appSessionId: string; elsewhere?: { checkout: string | null; folder?: { path: string } } };

for (const direct of [false, true]) {
  test(`coming back to a folder on another machine, ${direct ? 'straight to it' : 'through the hub'}: found from its project, there after a restart before its machine answers, still while it is away, and told apart when it moved or another took its place`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-cb-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-cb-'));
    const bHome = join(root, 'b-home');
    const folder = join(bHome, 'code', 'atlas');
    // a repository with a remote, which is what makes a folder a project of its own in the other machines' lists
    const makeFolder = (at: string, name = 'atlas') => {
      mkdirSync(join(at, 'src'), { recursive: true });
      writeFileSync(join(at, CB_FILE), `${CB_TEXT}\n`);
      writeFileSync(join(at, 'src', 'index.ts'), 'export const zoom = 4;\n');
      git(at, 'init', '-q', '-b', 'main');
      git(at, 'remote', 'add', 'origin', `https://example.invalid/dana/${name}.git`);
      git(at, 'add', '.');
      git(at, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '--date', '2026-12-30T00:00:00Z', '-m', 'first');
    };
    makeFolder(folder);
    const site = join(root, 'site'); // this Mac's own
    makeFolder(site, 'site');
    let scene: RemoteScene | null = null;
    let a = null as MawsLaunch | null; // set in `launch`, which a narrowing doesn't see
    try {
      scene = await startRemoteScene({
        scratch: join(root, 'scene'),
        aUserData,
        directPipe: direct,
        b: { name: CB_NAME, env: { HOME: bHome, DISABLE_AUTOUPDATER: '1' } },
      });
      const { b, aHub, aDirect } = scene;
      const cut = () => (aHub.cut(), aDirect?.cut());
      const restore = () => (aHub.restore(), aDirect?.restore());
      const launch = async () => {
        a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene!.devOrgDir(direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
        keepMainLines(a);
        return a.page;
      };
      let page = await launch();
      const files = () => surface(page, 'files');
      const line = () => main(page).locator('[data-place-line]');
      const said = async () => `the line: ${await line().innerText({ timeout: 1_000 }).catch(() => 'none')}\nFiles: ${(await files().innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 800)}\nthe sidebar: ${(await sidebarOf(page).innerText({ timeout: 1_000 }).catch(() => '')).slice(0, 800)}\n${mainSaid(page)}\nB's log:\n${b.log().split('\n').filter((l) => /folder|bind|refus|endpoint/i.test(l)).slice(-25).join('\n')}`;
      const linkUp = () => expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 90_000, message: `A's link to B is up\n${mainSaid(page)}` }).toBe('up');
      await linkUp();
      const treeRow = (path: string) => files().locator(`[role="treeitem"][data-kind][data-path="${path}"]`);
      const listed = async (at: string, what: string) => {
        await quoting(expect(treeRow(at), what).toBeVisible({ timeout: 60_000 }), said);
        await expect(async () => {
          if ((await treeRow(at).getAttribute('aria-expanded')) !== 'true') await treeRow(at).click();
          await expect(treeRow(join(at, CB_FILE))).toBeVisible({ timeout: 2_000 });
        }, what).toPass({ timeout: 30_000 });
      };
      const viewer = (at: string) => page.locator(`[data-file-viewer][data-path="${join(at, CB_FILE)}"]`);
      const says = (state: string, what: string) => quoting(expect(line(), what).toHaveAttribute('data-place-line', state, { timeout: 90_000 }), said);
      const chatsThere = async () => (await invoke<{ intents: HeldChat[] }>(page, 'session.intent.list', undefined)).intents.filter((i) => i.elsewhere != null);
      const row = () => sidebarOf(page).getByRole('treeitem', { name: new RegExp(`^atlas on ${CB_NAME}`) });
      const away = async () => { // somewhere else in the app, with no chat made for it
        await openAppDestination(page, 'Customize');
      };
      const openMenu = async (project: string, item: string) => {
        await showProjectList(page);
        await quoting(expect(projectRow(page, project)).toBeVisible({ timeout: 60_000 }), said);
        await projectLine(projectRow(page, project)).click({ button: 'right' });
        await page.getByRole('menu').getByRole('menuitem', { name: item, exact: true }).click();
      };

      await test.step('Open folder in the project’s menu shows the folder, and asked again goes to where it is open', async () => {
        await b.request('session.projects.addFolder', { directory: folder });
        await openMenu('atlas', `Open folder on ${CB_NAME}`);
        await listed(folder, 'the folder’s tree');
        await says('here', 'the chat says where it is');
        await treeRow(join(folder, CB_FILE)).click();
        await quoting(expect(viewer(folder).getByText(CB_TEXT)).toBeVisible({ timeout: 30_000 }), said);
        await away();
        await openMenu('atlas', `Open folder on ${CB_NAME}`);
        await expect(viewer(folder).getByText(CB_TEXT), 'as it was left').toBeVisible({ timeout: 30_000 });
        expect(await chatsThere()).toHaveLength(1);
      });

      await test.step('its row is named after the folder and its machine, in its project’s list', async () => {
        await expandSidebarRow(page, projectRow(page, 'atlas'));
        await quoting(expect(projectRow(page, 'atlas').locator('[role="treeitem"]').filter({ hasText: CB_NAME })).toHaveCount(1), said);
        await expect(row()).toBeVisible();
      });

      await test.step('MAWS started again with the way there cut: the row and its tabs are there, nothing of this Mac’s folder of that path is, and it says so once it is past a moment', async () => {
        cut();
        await a!.cleanup();
        page = await launch();
        await showView(page, 'Attention');
        await openEveryList(page);
        await quoting(expect(row(), 'before its machine answered').toBeVisible({ timeout: 30_000 }), said);
        await row().click();
        await expect(files()).toBeVisible({ timeout: 30_000 });
        await expect(line()).toBeVisible();
        await expect(line(), 'nothing claimed').not.toContainText(/isn’t|another|Choose/);
        await says('away', 'it is said');
        await expect(line()).toContainText(CB_AWAY);
        await expect(page.getByText(CB_TEXT), 'this Mac’s file of that path').toHaveCount(0);
        await expect(treeRow(join(folder, CB_FILE)), 'this Mac’s tree of that path').toHaveCount(0);
        await expect(line().getByRole('button'), 'waiting is what helps, and its page says for what').toHaveText([`See ${CB_NAME}`]);
      });

      await test.step('and by itself as it was once the machine answers', async () => {
        restore();
        await says('here', 'the machine is back');
        await quoting(expect(viewer(folder).getByText(CB_TEXT), 'the file that was open').toBeVisible({ timeout: 60_000 }), said);
        await listed(folder, 'and the tree');
      });

      await test.step('cut while it is shown: what is drawn stays where it is, and what is typed too', async () => {
        await composerOf(page).click();
        await page.keyboard.type('Redraw the coast');
        const box = async () => [await composerOf(page).boundingBox(), await main(page).getByRole('heading', { level: 1 }).boundingBox(), await treeRow(join(folder, CB_FILE)).boundingBox()];
        const before = await box();
        const finish = await holdFolderReads(a!.app, join(folder, CB_FILE), true);
        cut();
        await says('away', 'the machine is away');
        await finish();
        await expect(viewer(folder)).toHaveAttribute('data-pending', '0');
        expect(await box()).toEqual(before);
        await expect(viewer(folder).getByText(CB_TEXT)).toBeVisible();
        await expect(composerOf(page)).toContainText('Redraw the coast');
        await expect(main(page).locator('[data-submit-state]'), 'nothing is sent there meanwhile').toHaveAttribute('aria-disabled', 'true');
        restore();
        await says('here', 'back');
        await expect.poll(box, { timeout: 30_000, message: 'the tree is read again, in its place' }).toEqual(before);
      });

      const another = join(root, 'atlas-before');
      await test.step('another folder in its place is told, and opened by one press', async () => {
        renameSync(folder, another);
        makeFolder(folder);
        writeFileSync(join(folder, CB_FILE), 'Someone else’s.\n');
        await says('replaced', 'another folder is there');
        await expect(page.getByText('Someone else’s.')).toHaveCount(0);
        await files().getByRole('button', { name: 'Open this one', exact: true }).click();
        await says('here', 'the one that is there now');
        await listed(folder, 'its tree');
      });

      const moved = join(bHome, 'work', 'atlas');
      await test.step('a folder that moved: gone, back as the person comes back to it, and gone on with where they say it is', async () => {
        mkdirSync(join(bHome, 'work'));
        await treeRow(join(folder, CB_FILE)).click();
        await expect(viewer(folder).getByText('Someone else’s.')).toBeVisible({ timeout: 30_000 });
        renameSync(folder, moved);
        await says('gone', 'it is not there');
        renameSync(moved, folder);
        await away();
        await row().click();
        await says('here', 'it is there again');
        renameSync(folder, moved);
        await says('gone', 'and not again');
        await files().getByRole('button', { name: 'Choose another…', exact: true }).click();
        const sheet = page.getByRole('dialog', { name: `Open a folder on ${CB_NAME}` });
        for (const name of ['work', 'atlas']) await sheet.getByRole('list', { name: `Folders on ${CB_NAME}` }).getByRole('button', { name, exact: true }).click();
        await sheet.getByRole('button', { name: 'Open', exact: true }).click();
        await says('here', 'the folder where it is now');
        await listed(moved, 'its tree');
        await quoting(expect(viewer(moved).getByText('Someone else’s.'), 'the file that was open, there').toBeVisible({ timeout: 30_000 }), said);
        await expect(composerOf(page), 'what was typed').toContainText('Redraw the coast');
        expect(await chatsThere()).toHaveLength(1);
      });

      await test.step('Discard says what goes and that the folder stays', async () => {
        await row().hover();
        await row().getByRole('button', { name: 'Discard', exact: true }).click();
        const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: `Discard this chat in atlas on ${CB_NAME}?` });
        await expect(ask).toContainText(`What you wrote is lost. The folder on ${CB_NAME} stays as it is.`);
        await ask.getByRole('button', { name: 'Discard', exact: true }).click();
        await expect(row()).toHaveCount(0);
        expect(existsSync(join(moved, CB_FILE))).toBe(true);
        expect(await chatsThere()).toEqual([]);
      });

      await test.step('a folder on this Mac opens the same way', async () => {
        await invoke(page, 'session.projects.addFolder', { directory: site });
        await openMenu('site', 'Open folder');
        await listed(site, 'this Mac’s tree');
        await expect(line(), 'no other machine is named').toHaveCount(0);
        expect(await b.request<unknown[]>('engine.sessions'), 'no session was made for any of it').toEqual([]);
      });
    } finally {
      await a?.cleanup();
      await scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// RW9 F3 (docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, F3): a file of a folder of B's, edited and
// saved from a New chat tab with no session. The save keeps what in-place writing keeps; the text outlives a cut link, a
// change by another program on B, another folder in the folder's place, and the chat's start; and it is never written into
// a folder the person didn't choose. Once over the relay, and the save again over the direct link. `[rw9-f3]` lines: a
// save in the folder against the same save in a session there.
const ED_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000f3';
const ED_FOLDER = 'edit-repo';
const ED_REPLY = 'Started where the text is.';
const ED_FILE = 'notes.txt';
const ED_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';

test('F3: a file in a folder on B is edited and saved before a chat starts there, and nobody’s text is lost: over a cut link, a change on B, another folder in its place, and the chat’s start', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-ed-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-ed-'));
  const journals = join(root, 'journals');
  const bHome = join(root, 'b-home');
  const folder = join(bHome, ED_FOLDER);
  const at = (name: string) => join(folder, name);
  mkdirSync(journals);
  const makeFolder = (text: string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(at(ED_FILE), text);
    writeFileSync(at('page.html'), '<!doctype html><meta charset="utf-8"><title>Plan</title><h1 id="plan">The plan on B</h1>\n');
    writeFileSync(at('sheet.pdf'), ED_PDF);
    git(folder, 'init', '-q', '-b', 'main');
    git(folder, 'add', '.');
    git(folder, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '-m', 'first');
  };
  makeFolder('first line\n');
  chmodSync(at(ED_FILE), 0o640);
  linkSync(at(ED_FILE), join(root, 'second-name.txt')); // a hard link: written in place, both names hold what is saved
  const onB = () => readFileSync(at(ED_FILE), 'utf8');
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    const journal = new SideJournal(ED_SESSION, folder, [{ label: 'Login', value: B_LOGIN }, { label: 'Organization', value: B_ORGANIZATION }]);
    journal.turn(ED_REPLY);
    scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // as machine first's
        env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(journals, 'b-ed'), HOME: bHome, DISABLE_AUTOUPDATER: '1' },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [folder]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    });
    const { b } = scene;
    const shots = join(REPO_ROOT, 'test-results', 'rw9-f3');
    mkdirSync(shots, { recursive: true });
    const launch = async (direct: boolean) => {
      const next = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene!.devOrgDir(direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
      keepMainLines(next);
      return next;
    };
    const quitAnswer = (app: ElectronApplication, answer: 'cancel' | 'quit') => app.evaluate((_electron, value) => void (process.env.MAWS_E2E_QUIT_ANSWER = value), answer);
    a = await launch(false);
    const seen = (page: Page) => {
      const files = surface(page, 'files');
      const viewer = page.locator(`[data-file-viewer][data-path="${at(ED_FILE)}"]:visible`).first();
      const controls = viewer.locator('[data-editor-controls]');
      const said = async () => `Files: ${(await files.innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 1_000)}\nThe file: ${(await viewer.innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 600)}\nOn B: ${JSON.stringify(existsSync(at(ED_FILE)) ? onB() : null)}\n${mainSaid(page)}\nB's log:\n${b.log().split('\n').filter((line) => /folder|save|refus|endpoint/i.test(line)).slice(-30).join('\n')}`;
      const treeRow = (name: string) => files.locator(`[role="treeitem"][data-kind][data-path="${name === '' ? folder : at(name)}"]`);
      return {
        files, viewer, controls, said, treeRow,
        link: (state: string) => expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 120_000, message: `A's link to B is ${state}\n${mainSaid(page)}` }).toBe(state),
        listed: async () => {
          await quoting(expect(treeRow(''), 'B’s folder in Files').toBeVisible({ timeout: 60_000 }), said);
          await expect(async () => {
            if ((await treeRow('').getAttribute('aria-expanded')) !== 'true') await treeRow('').click();
            await expect(treeRow(ED_FILE)).toBeVisible({ timeout: 2_000 });
          }).toPass({ timeout: 30_000 });
        },
        /** A line typed above the first. */
        typed: async (line: string) => {
          await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
          await page.keyboard.press('Meta+ArrowLeft');
          await page.keyboard.type(line);
          await page.keyboard.press('Enter');
          await expect(viewer).toHaveAttribute('data-dirty', 'true');
        },
        save: () => controls.getByRole('button', { name: 'Save', exact: true }).click(),
        saved: (text: string) => quoting((async () => {
          await expect.poll(onB, { timeout: 60_000, message: 'the text is on B' }).toBe(text);
          await expect(viewer).toHaveAttribute('data-dirty', 'false', { timeout: 30_000 });
        })(), said),
        shot: async (name: string) => {
          for (const theme of ['dark', 'light'] as const) {
            await invoke(page, 'settings.set', { theme });
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
          }
        },
      };
    };
    const openFolder = async (page: Page) => {
      await newChatInNoProject(page);
      await chooseMachine(page, B_NAME);
      await openSurface(page, 'Files');
      await projectChip(page, null).click();
      await placeItem(page, 'Open folder').click();
      const sheet = page.getByRole('dialog', { name: `Open a folder on ${B_NAME}` });
      await sheet.getByRole('list', { name: `Folders on ${B_NAME}` }).getByRole('button', { name: ED_FOLDER, exact: true }).click({ timeout: 30_000 });
      await sheet.getByRole('button', { name: 'Open', exact: true }).click();
    };

    const { page, app } = a;
    const { files, viewer, controls, said, treeRow, link, listed, typed, save, saved, shot } = seen(page);
    await link('up');

    await test.step('a file in the folder is edited and saved, with its mode and its other name kept', async () => {
      await openFolder(page);
      await listed();
      await treeRow(ED_FILE).click();
      await quoting(expect(viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
      const was = statSync(at(ED_FILE));
      await typed('typed on A');
      await shot('unsaved');
      expect(onB(), 'nothing is on B’s disk before Save').toBe('first line\n');
      await save();
      await saved('typed on A\nfirst line\n');
      const now = statSync(at(ED_FILE));
      expect([now.ino, now.mode, now.nlink]).toEqual([was.ino, was.mode, 2]);
      expect(readFileSync(join(root, 'second-name.txt'), 'utf8')).toBe('typed on A\nfirst line\n');
      await shot('saved');
    });

    await test.step('a page and a PDF in the folder are drawn', async () => {
      await treeRow('page.html').click();
      const html = page.locator(`[data-file-viewer][data-path="${at('page.html')}"]:visible`).first();
      await quoting(expect(html).toHaveAttribute('data-frame', 'html', { timeout: 60_000 }), said);
      await expect(html.frameLocator('iframe').locator('#plan')).toHaveText('The plan on B', { timeout: 30_000 });
      await shot('page-in-folder');
      await treeRow('sheet.pdf').click();
      await quoting(expect(page.locator(`[data-file-viewer][data-path="${at('sheet.pdf')}"]:visible`).first()).toHaveAttribute('data-frame', 'pdf', { timeout: 60_000 }), said);
      await treeRow(ED_FILE).click();
      await expect(viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 });
    });

    await test.step('changed on B meanwhile: the person’s text stays, B’s isn’t written over, and Keep mine and Save write theirs', async () => {
      await typed('mine');
      writeFileSync(at(ED_FILE), 'written on B\n');
      await quoting(expect(controls.locator('[data-theirs-notice]')).toHaveText('Changed on disk', { timeout: 60_000 }), said);
      await shot('changed-on-disk');
      await save(); // from the notice: the change was not looked at
      await quoting(expect(viewer).toHaveAttribute('data-theirs', 'merge', { timeout: 60_000 }), said);
      expect(onB()).toBe('written on B\n');
      await shot('merge');
      await controls.getByRole('button', { name: 'Keep mine', exact: true }).click();
      await save();
      await saved('mine\ntyped on A\nfirst line\n');
    });

    await test.step('over a cut link: the text stays and is typed on, a save says so, and after the link is back it is saved once', async () => {
      await typed('before the cut');
      const finish = await holdFolderReads(app, at(ED_FILE), false);
      scene!.aHub.cut();
      await link('down');
      await finish();
      await expect(viewer).toHaveAttribute('data-pending', '0');
      await typed('while away');
      await save();
      await quoting(expect(viewer.getByRole('alert')).toBeVisible({ timeout: 90_000 }), said);
      await shot('save-while-away');
      expect(onB()).toBe('mine\ntyped on A\nfirst line\n');
      scene!.aHub.restore();
      await link('up');
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
      await quoting(expect(controls.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 90_000 }), said);
      await save();
      await saved('while away\nbefore the cut\nmine\ntyped on A\nfirst line\n');
    });

    await test.step('the answer lost on its way: the save is asked about, and told as saved', async () => {
      await typed('answer lost');
      const mtime = statSync(at(ED_FILE)).mtimeMs;
      await save();
      await expect.poll(() => statSync(at(ED_FILE)).mtimeMs, { timeout: 60_000, intervals: [1] }).not.toBe(mtime);
      scene!.aHub.cut(); // the write is on B; whether its answer came back first is the network's
      await link('down');
      scene!.aHub.restore();
      await link('up');
      const once = statSync(at(ED_FILE)).mtimeMs;
      await saved('answer lost\nwhile away\nbefore the cut\nmine\ntyped on A\nfirst line\n');
      expect(statSync(at(ED_FILE)).mtimeMs, 'written once').toBe(once);
    });

    await test.step('closing the window with unsaved text asks', async () => {
      await typed('unsaved');
      await quitAnswer(app, 'cancel');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => win.isVisible() || win.webContents.getURL().includes('index.html'))!.close());
      await page.waitForTimeout(500);
      await expect(viewer, 'Cancel keeps the window and the text').toHaveAttribute('data-dirty', 'true');
      await expect.poll(() => mainSaid(page)).toContain('quit-guard: 1 unsaved file, auto-answered cancel');
      await quitAnswer(app, 'quit'); // or a failure below could not end this launch
    });

    await test.step('and so does closing its tab', async () => {
      await page.getByRole('button', { name: `Close ${ED_FILE}`, exact: true }).first().click();
      const question = page.getByRole('dialog', { name: `Save changes to ${ED_FILE}?` });
      await expect(question).toBeVisible();
      await shot('closing-the-tab');
      await question.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
    });

    await test.step('another folder in its place: the text isn’t written there; opened, the file says so', async () => {
      const text = `${'unsaved'}\n${onB()}`;
      renameSync(folder, join(root, 'was'));
      makeFolder('another folder’s\n');
      await quoting(expect(files.getByText('Another folder is here now').first()).toBeVisible({ timeout: 60_000 }), said);
      await expect(viewer.locator('.cm-content .cm-line').first(), 'the text stays in view').toHaveText('unsaved');
      await shot('folder-replaced');
      await files.getByRole('button', { name: 'Open this one', exact: true }).first().click();
      await quoting(expect(controls.locator('[data-theirs-notice]')).toHaveText('Another folder is here now', { timeout: 60_000 }), said);
      await shot('text-of-another-folder');
      await save();
      await quoting(expect(viewer).toHaveAttribute('data-theirs', 'merge', { timeout: 60_000 }), said);
      expect(onB(), 'nothing written into it').toBe('another folder’s\n');
      await controls.getByRole('button', { name: 'Keep mine', exact: true }).click();
      await save();
      await saved(text);
    });

    let session = '';
    await test.step('the chat starts in the folder with text unsaved beside it, and the session saves it', async () => {
      await typed('typed before the chat');
      await composerOf(page).click();
      await page.keyboard.type('Start here.');
      await page.keyboard.press('Enter');
      type Live = { appSessionId: string; engineSessionId: string | null };
      await quoting(expect.poll(async () => (session = (await b.request<Live[]>('engine.sessions')).find((s) => s.engineSessionId === ED_SESSION)?.appSessionId ?? ''), { timeout: 120_000, message: 'B runs the session' }).not.toBe(''), said);
      await scene!.sminos.list({ engine: ED_SESSION, app: session, owners: [scene!.member], project: 'e2e-remote-ed', title: 'B’s session in the folder', cwd: folder });
      await movedTo(page, b.ref, null, said);
      await expect(chatText(page, ED_REPLY).first()).toBeVisible({ timeout: 60_000 });
      await quoting(expect(viewer, 'the file is beside the session, its text unsaved').toHaveAttribute('data-dirty', 'true', { timeout: 60_000 }), said);
      await expect(viewer.locator('.cm-content .cm-line').first()).toHaveText('typed before the chat');
      const before = onB();
      await quoting(expect(controls.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 60_000 }), said);
      await save();
      await saved(`typed before the chat\n${before}`);
    });

    // the same save by each name, the link and B warm, in turn: medians of 25
    const timing = async (on: Page, route: string) => {
      const opened = await invoke<{ status: string; binding: string }>(on, 'folder.open', { path: folder }, b.ref);
      const reads = await invoke<{ hash: string; checkout: string }>(on, 'folder.read', { binding: opened.binding, path: at('time.txt'), hash: true }, b.ref);
      let hash = reads.hash;
      const took: Record<string, number[]> = { 'folder.write': [], 'files.write': [] };
      for (let i = 0; i < 25; i++)
        for (const [name, of] of [['folder.write', { binding: opened.binding }], ['files.write', { appSessionId: session }]] as const) {
          const begun = performance.now();
          const done = await invoke<{ status: string; hash: string }>(on, name, { ...of, path: at('time.txt'), content: `${name} ${i}\n`.repeat(200), expectedHash: hash, checkout: reads.checkout }, b.ref);
          took[name]!.push(performance.now() - begun);
          expect(done.status).toBe('ok');
          hash = done.hash;
        }
      const median = (all: number[]) => Number([...all].sort((x, y) => x - y)[Math.floor(all.length / 2)]!.toFixed(1));
      console.log(`[rw9-f3] ${route}, a save in ms: ${JSON.stringify(Object.fromEntries(Object.entries(took).map(([name, all]) => [name, median(all)])))}`);
    };
    writeFileSync(at('time.txt'), 'time\n');
    await timing(page, 'relay');
    await a.cleanup();
    a = null;

    await test.step('and over the direct link', async () => {
      a = await launch(true);
      const direct = seen(a.page);
      await expect.poll(async () => (await machineOf(a!.page, b.ref))?.carrier ?? null, { timeout: 60_000, message: mainSaid(a.page) }).toBe('direct');
      await openFolder(a.page);
      await direct.listed();
      await direct.treeRow(ED_FILE).click();
      await quoting(expect(direct.viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), direct.said);
      const before = onB();
      await direct.typed('over the direct link');
      await direct.save();
      await direct.saved(`over the direct link\n${before}`);
      await timing(a.page, 'direct');
    });
  } finally {
    // a step that failed leaves unsaved text, and the quit it asks about would be kept waiting for good
    await a?.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit')).catch(() => {});
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// RW9 F5: a terminal and its server's page in a folder on B, before any chat runs there (docs/protocol/folder-binding.md,
// "Terminals" and "Pages"), by each route. The two machines share one loopback in this scene: B's servers are on its
// 127.0.0.1, which B asks first, and "this Mac's own" under the same numbers on ::1, which Chromium asks first for
// `localhost`. A page that didn't come through B would be the latter's, and it must never be asked. While B's servers are
// stopped it is too, since B then asks ::1.
const OT_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000d2';
const OT_BRIEF = 'Go on in the folder with the server.';
const OT_REPLY = 'Going on in the folder on B.';
const SIGN_IN = 'signin.test';
for (const carrier of ['relay', 'direct'] as const) {
  test(`a folder first, over the ${carrier} route: a terminal in it and its server’s page, across a cut link, both sides started again and another folder in its place; Send hands both to the session as they are`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-ot-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-ot-'));
    const journals = join(root, 'journals');
    const bHome = join(root, 'b-home');
    const folder = join(bHome, OF_FOLDER);
    const keysLog = join(root, 'keys.log'); // each line typed there writes itself here, so a key lost or taken twice shows
    const askedLog = join(root, 'asked.log');
    const server = join(root, 'server.mjs');
    mkdirSync(journals);
    writeFileSync(server, FOLDER_SERVER);
    const makeFolder = () => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, OF_FILE), `${OF_TEXT}\n`);
      git(folder, 'init', '-q', '-b', 'main');
      git(folder, 'add', '.');
      git(folder, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '-m', 'first');
    };
    makeFolder();
    const port = await quietPort();
    const apiPort = await quietPort();
    const signInPort = await quietPort();
    const hostRules = join(root, 'host-rules.cjs');
    writeFileSync(hostRules, `require('electron').app.commandLine.appendSwitch('host-resolver-rules', 'MAP ${SIGN_IN} 127.0.0.1');\n`);
    const heres: string[] = []; // what "this Mac's own" servers were asked
    let here: Server[] = [];
    let signIn: Server | null = null;
    let scene: RemoteScene | null = null;
    let a: MawsLaunch | null = null;
    try {
      const journal = new SideJournal(OT_SESSION, folder, [{ label: 'Login', value: B_LOGIN }, { label: 'Organization', value: B_ORGANIZATION }]);
      journal.turn(OT_REPLY);
      scene = await startRemoteScene({
        scratch: join(root, 'scene'),
        aUserData,
        directPipe: true,
        b: {
          root: '/tmp',
          env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(journals, 'b-ot'), HOME: bHome, DISABLE_AUTOUPDATER: '1' },
          prepare: ({ claudeConfigDir }) => {
            writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [folder]: { hasTrustDialogAccepted: true } } }));
            writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
          },
        },
      });
      const { b } = scene;
      const ways = [scene.aHub, scene.aDirect!];
      const launch = async () => {
        a = await launchMaws({ userData: aUserData, requireFirst: hostRules, env: { MAWS_DEV_ORG: scene!.devOrgDir(carrier === 'direct'), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
        keepMainLines(a);
        await linkIs('up');
        return a.page;
      };
      const linkIs = (state: 'up' | 'not up') =>
        expect.poll(async () => { const link = await machineOf(a!.page, b.ref); return state === 'up' ? `${link?.state} ${link?.carrier}` : link?.state === 'up' ? 'up' : 'not up'; }, { timeout: 90_000, message: `A's link to B is ${state}\n${mainSaid(a!.page)}` }).toBe(state === 'up' ? `up ${carrier}` : 'not up');
      let page = await launch();

      const tool = () => surface(page, 'terminal');
      const web = () => surface(page, 'browser');
      const browserPage = (name: string) => web().locator(`[data-browser-page="${name}"]`);
      const said = async () => `${await terminalSaid(page, null)}\nTerminal: ${(await tool().innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 600)}\nBrowser: ${(await web().innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 600)}\n${mainSaid(page)}\nB's log:\n${b.log().split('\n').filter((line) => /folder|pty|stream|forward|refus|endpoint/i.test(line)).slice(-30).join('\n')}`;
      const shots = join(REPO_ROOT, 'test-results', 'rw9-f5');
      mkdirSync(shots, { recursive: true });
      const picture = async (name: string) => {
        if (carrier === 'direct') return; // once is enough
        for (const theme of ['dark', 'light'] as const) {
          await invoke(page, 'settings.set', { theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.waitForTimeout(300);
          // the page is a view of its own over the window, which a picture of the window leaves blank: laid where it is
          const shown = await a!.app.evaluate(async ({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows())
              for (const child of window.contentView.children as Electron.WebContentsView[]) {
                if (child.webContents === undefined || !/^http:/.test(child.webContents.getURL()) || !child.getVisible()) continue;
                const image = await child.webContents.capturePage().catch(() => null);
                if (image !== null && !image.isEmpty()) return { bounds: child.getBounds(), url: image.toDataURL() };
              }
            return null;
          });
          await page.evaluate((view) => {
            if (view === null) return;
            const { x, y, width, height } = view.bounds;
            const image = Object.assign(document.createElement('img'), { id: 'e2e-page', src: view.url });
            image.style.cssText = `position:fixed;z-index:1;pointer-events:none;left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
            document.body.append(image);
            return image.decode();
          }, shown);
          await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
          await page.evaluate(() => document.getElementById('e2e-page')?.remove());
        }
      };
      const took: Record<string, number> = {};
      const written = async (id: string) => (await terminalRows(page, id)).join(''); // a narrow terminal wraps a path or a mark over two rows
      const answers = (id: string, text: string | RegExp, what: string) =>
        quoting(expect.poll(async () => { const all = await written(id); return typeof text === 'string' ? all.includes(text) : text.test(all); }, { timeout: 60_000, message: what }).toBe(true), async () => `${await terminalSaid(page, id)}\n${await said()}`);
      const prompted = (id: string) => quoting(expect.poll(async () => (await terminalRows(page, id)).some((row) => row.trim() !== ''), { timeout: 60_000, intervals: [20], message: 'the shell draws its prompt' }).toBe(true), said);
      const keep = (id: string, word: string) => typeInTerminal(page, id, `echo ${word} >> '${keysLog}'`);
      const kept = () => (existsSync(keysLog) ? readFileSync(keysLog, 'utf8').split('\n').filter(Boolean) : []);
      let asks = 0;
      const pidOf = async (id: string) => {
        const mark = `is${++asks}`;
        await typeInTerminal(page, id, `echo ${mark}-$$-`);
        await answers(id, new RegExp(`${mark}-\\d+-`), 'the shell says which it is');
        return new RegExp(`${mark}-(\\d+)-`).exec(await written(id))![1];
      };
      // ms from a key to the terminal that has it, on the page; a warm-up first
      const echoes = async (id: string, count = 40) => {
        // a key typed before the shell's prompt is drawn twice, by the terminal and by the shell
        await quoting(expect.poll(async () => /[$%#>]\s*$/.test((await terminalRows(page, id)).filter((row) => row.trim() !== '').at(-1) ?? ''), { timeout: 30_000, message: 'the shell is at its prompt' }).toBe(true), async () => terminalSaid(page, id));
        const all: number[] = [];
        for (let i = 0; i < count + 5; i++) {
          const before = (await terminalRows(page, id)).join('').split('x').length; // not the length: at a row's end the shell writes a space of its own
          const from = performance.now();
          await page.keyboard.press('x');
          await quoting(page.waitForFunction(([tid, length]) => ((window as unknown as { __maws_terminals: { lines(id: string): string[] | null } }).__maws_terminals.lines(tid) ?? []).join('').split('x').length > length, [id, before] as const, { polling: 4, timeout: 30_000 }), async () => `key ${i}; the focus is on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}\n${await terminalSaid(page, id)}`);
          if (i >= 5) all.push(performance.now() - from);
        }
        await page.keyboard.press('Control+U');
        const sorted = all.sort((x, y) => x - y);
        return [sorted[Math.floor(count / 2)]!, sorted[Math.ceil(count * 0.95) - 1]!].map((ms) => Number(ms.toFixed(1)));
      };

      let terminal = '';
      let pid = '';
      // The shell ended and another started in its tab: ms from the press to its prompt
      const anew = async () => {
        await typeInTerminal(page, terminal, 'exit');
        const ended = tool().getByRole('status', { name: 'terminal status' });
        await quoting(expect(ended).toContainText('Process exited', { timeout: 30_000 }), said);
        const from = Date.now();
        await ended.getByRole('button', { name: 'New terminal', exact: true }).click();
        await quoting(expect.poll(async () => (await terminalRows(page, terminal)).join('').trim(), { timeout: 60_000, intervals: [20], message: 'the next shell draws its prompt' }).not.toMatch(/exit|^$/), said);
        return Date.now() - from;
      };
      await test.step('the Terminal of a chat set to B says it needs a folder, and starts in the one that is opened', async () => {
        await newChatInNoProject(page);
        await chooseMachine(page, B_NAME);
        await openSurface(page, 'Terminal');
        await quoting(expect(tool().getByText(`Choose a project or a folder on ${B_NAME}`)).toBeVisible({ timeout: 30_000 }), said);
        await picture('1-terminal-no-folder');
        await projectChip(page, null).click();
        await placeItem(page, 'Open folder').click();
        const sheet = page.getByRole('dialog', { name: `Open a folder on ${B_NAME}` });
        await quoting(expect(sheet).toBeVisible({ timeout: 30_000 }), said);
        await sheet.getByRole('list', { name: `Folders on ${B_NAME}` }).getByRole('button', { name: OF_FOLDER, exact: true }).click();
        await expect(sheet.getByText(`~/${OF_FOLDER}`, { exact: true })).toBeVisible();
        const from = Date.now();
        await sheet.getByRole('button', { name: 'Open', exact: true }).click();
        await quoting(expect(surface(page, 'files')).toBeVisible({ timeout: 30_000 }), said); // its files come beside the chat, over the terminal's tab
        await openSurface(page, 'Terminal');
        terminal = await shownTerminal(page);
        await prompted(terminal);
        took.folderShell = Date.now() - from;
        await typeInTerminal(page, terminal, 'pwd');
        await answers(terminal, folder, 'the shell is in the folder');
        took.folderShellNext = await anew();
        pid = await pidOf(terminal);
        await keep(terminal, 'first');
        await surface(page, 'terminal').locator(`[data-terminal-id="${terminal}"] textarea`).focus();
        [took.folderKeyMedian, took.folderKeyP95] = (await echoes(terminal)) as [number, number];
      });

      await test.step('a refused paste sends no bytes, not even its brackets, and the terminal says why', async () => {
        // Record the actual bytes at B, before line editing could hide a partial paste. Only a, b and q should arrive.
        const reader = join(root, 'input.mjs');
        const log = join(root, 'input.log');
        writeFileSync(reader, `import { appendFileSync } from 'node:fs';
process.stdin.setRawMode(true);
process.stdin.on('data', bytes => {
  appendFileSync(process.argv[2], bytes);
  if (bytes.includes(113)) {
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write('\\x1b[?2004lDone\\r\\n');
  }
});
process.stdout.write('\\x1b[?2004hReady for input\\r\\n');
`);
        await typeInTerminal(page, terminal, [process.execPath, reader, log].map(shellQuoted).join(' '));
        await answers(terminal, 'Ready for input', 'B reads raw bytes with bracketed paste on');
        const received = () => existsSync(log) ? readFileSync(log, 'utf8') : '';
        const strip = tool().getByRole('status', { name: 'keys not sent' });
        const paste = (bytes: number) => tool().locator(`[data-terminal-id="${terminal}"] textarea`).evaluate((target, size) => {
          const data = new DataTransfer();
          data.setData('text/plain', 'é'.repeat(size / 2));
          target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        }, bytes);
        const start = performance.now();
        await paste(REMOTE_INPUT_MAX + 2);
        await expect(strip).toContainText(`Paste not sent. Paste less than ${REMOTE_INPUT_MAX / 2 ** 20} MiB at a time.`);
        took.pasteRefused = Math.round(performance.now() - start);
        await picture('11-paste-too-large');
        await page.keyboard.press('a');
        await expect(strip).toHaveCount(0);
        await expect.poll(received).toBe('a');
        for (const way of ways) way.cut();
        await page.keyboard.press('b'); // waiting for B, so even a paste exactly at the limit no longer fits
        await paste(REMOTE_INPUT_MAX - 12); // xterm adds the two six-byte markers
        await expect(strip).toContainText(`Input not sent. Wait for ${B_NAME} to catch up.`);
        for (const way of ways) way.restore();
        await expect.poll(received, { timeout: 30_000 }).toBe('ab');
        await picture('12-input-full');
        await page.keyboard.press('q');
        await expect(strip).toHaveCount(0);
        await answers(terminal, 'Done', 'B has finished reading');
        expect(received()).toBe('abq');
      });

      type Tab = { tabId: string; url: string; title: string; machine?: string; suspended: boolean; loadError: unknown; failed: unknown };
      let owner: { chat: string; machine?: MachineRef } = { chat: (await invoke<{ intents: { appSessionId: string }[] }>(page, 'session.intent.list', undefined)).intents.at(-1)!.appSessionId };
      const tabNow = async () => (await invoke<{ tabs: Tab[] }>(page, 'browser.tabs.list', { appSessionId: owner.chat }, owner.machine)).tabs[0];
      const address = () => web().getByRole('combobox', { name: 'Address' });
      const goTo = async (text: string) => {
        await address().click();
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
      };
      // as the person's own act: Back passes over a page that went on by itself
      const inPage = <T>(script: string, origin = `http://localhost:${port}/`) =>
        a!.app.evaluate(async ({ webContents }, [origin, code]) => {
          const view = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin));
          return view === undefined ? null : ((await view.executeJavaScript(code, true)) as unknown);
        }, [origin, script] as const) as Promise<T | null>;
      const pageSays = (text: string, what: string, origin?: string) => quoting(expect.poll(() => inPage<string>('document.body ? document.body.innerText : ""', origin).catch(() => null), { timeout: 60_000, message: what }).toContain(text), async () => `the tab: ${JSON.stringify(await tabNow())}\n${await said()}`);
      const askedAs = () => (existsSync(askedLog) ? readFileSync(askedLog, 'utf8').split('\n').filter(Boolean) : []);
      const never = () => {
        expect(heres, 'nothing asked for “this Mac’s own port”').toEqual([]);
        expect(askedAs().filter((line) => !line.startsWith(`localhost:${port} `) && !line.startsWith(`localhost:${apiPort} `)), 'and B’s servers were asked as they name themselves').toEqual([]);
      };
      const startServer = async () => {
        await typeInTerminal(page, terminal, `'${process.execPath}' '${server}' ${port} '${askedLog}' ${apiPort} 'http://${SIGN_IN}:${signInPort}/'`);
        await quoting(expect.poll(() => listening(port), { timeout: 60_000, message: 'the server listens on B' }).toBe(true), async () => `${await terminalSaid(page, terminal)}`);
        for (const own of [port, apiPort]) {
          const server = createHttpServer((req, res) => {
            heres.push(`${own} ${req.url}`);
            res.end('This Mac’s own page');
          });
          await new Promise<void>((done, failed) => server.once('error', failed).listen(own, '::1', done));
          here.push(server);
        }
      };
      const hereStops = () => {
        for (const server of here) {
          server.close();
          server.closeAllConnections();
        }
        here = [];
      };
      const stopServer = async () => {
        hereStops();
        await tool().locator(`[data-terminal-id="${terminal}"] textarea`).focus();
        await page.keyboard.press('Control+C');
        await expect.poll(() => listening(port), { timeout: 30_000 }).toBe(false);
      };

      await test.step('localhost typed in its browser is B’s: its page is shown, says whose it is, and stays B’s by a link of its own, by Reload and by Back', async () => {
        await startServer();
        await openSurface(page, 'Browser');
        await expect(web().locator('[data-browser-agent-unavailable]'), 'nothing said of an agent’s browser').toHaveCount(0);
        const from = Date.now();
        await goTo(`localhost:${port}`);
        await pageSays(`Served from ${folder}`, 'B’s page');
        took.page = Date.now() - from;
        await expect(web().locator('[data-forward-mark]')).toHaveText(`forwarded from ${B_NAME}`);
        expect(await tabNow()).toMatchObject({ machine: b.ref, url: `http://localhost:${port}/` });
        await picture('2-terminal-page-of-B');
        await inPage('document.getElementById("next").click()');
        await pageSays('/next', 'the page’s own link to localhost');
        await web().getByRole('button', { name: 'Back', exact: true }).click();
        await pageSays('/\n', 'Back');
        const before = askedAs().length;
        await web().getByRole('button', { name: 'Reload page' }).click();
        await expect.poll(() => askedAs().length, { timeout: 30_000, message: 'asked again' }).toBeGreaterThan(before);
        never();
      });

      await test.step('a front end works as on B: its API on another port, its socket, a sign-in elsewhere that comes back to its cookie, Back and Forward over both', async () => {
        const elsewhere = `http://${SIGN_IN}:${signInPort}/`;
        const visits: string[] = [];
        signIn = createHttpServer((req, res) => {
          if (req.url === '/favicon.ico') return void res.writeHead(404).end();
          visits.push(`${req.url} ${req.headers.cookie ?? 'no cookie'}`);
          if (req.url === '/on') return void res.writeHead(302, { Location: `http://localhost:${port}/back?code=1` }).end();
          res.setHeader('Set-Cookie', 'who=A; Path=/');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          const there = `http://localhost:${port}`;
          res.end(`<title>Sign in</title><p>Who are you?</p><a id="on" href="/on">Go on</a>
            <button id="pop" style="display:block;width:200px;height:60px" onclick="window.open('${there}/next')">Open</button>
            <form id="text" method="post" enctype="text/plain" action="${there}/form"><input name="who" value="A"></form>
            <form id="file" method="post" enctype="multipart/form-data" action="${there}/form"><input type="file" name="made"></form>`);
        });
        await new Promise<void>((done) => signIn!.listen(signInPort, '127.0.0.1', done));
        await goTo(`localhost:${port}/front`);
        await pageSays(`API for http://localhost:${port}`, 'the API lets its page read it');
        await pageSays(`Socket live for http://localhost:${port}`, 'and its socket speaks');
        await picture('11-front-end');
        await inPage('document.getElementById("sign-in").click()');
        await pageSays('Who are you?', 'the sign-in, on a site elsewhere', elsewhere);
        await expect(web().locator('[data-forward-mark]'), 'which is not B’s').toHaveCount(0);
        await inPage('document.getElementById("on").click()', elsewhere);
        await pageSays('Back with round=trip', 'back on B’s page, with the cookie it set before');
        await expect(web().locator('[data-forward-mark]')).toHaveText(`forwarded from ${B_NAME}`);
        const go = (name: 'Back' | 'Forward') => web().getByRole('button', { name, exact: true }).click();
        await go('Back');
        await pageSays('Who are you?', 'Back to the site', elsewhere);
        await go('Back');
        await pageSays(`API for http://localhost:${port}`, 'and to the front end');
        await go('Forward');
        await pageSays('Who are you?', 'Forward to the site', elsewhere);
        await go('Forward');
        await pageSays('Back with round=trip', 'and to B’s page');
        await inPage('history.back()');
        await pageSays('Who are you?', 'the page’s own Back crosses as well', elsewhere);
        expect(visits.slice(0, 2), 'the site keeps its own cookie and got none of B’s').toEqual(['/ no cookie', '/on who=A']);
        expect(visits.filter((visit) => visit.includes('round'))).toEqual([]);
        never();
      });

      await test.step('between a site and B’s page: a form keeps what it sends or isn’t sent; a pop-up that must leave its opener says so', async () => {
        const elsewhere = `http://${SIGN_IN}:${signInPort}/`;
        await inPage('document.getElementById("text").submit()', elsewhere);
        await pageSays('Sent POST text/plain who=A', 'the form, its method and its type');
        await goTo(elsewhere);
        await pageSays('Who are you?', 'the site', elsewhere);
        await expect.poll(async () => (await tabNow())!.title, { timeout: 30_000 }).toBe('Sign in');
        await inPage('const files = new DataTransfer(); files.items.add(new File(["made here"], "made.txt")); document.querySelector("#file input").files = files.files; document.getElementById("file").submit()', elsewhere);
        await quoting(expect(web().getByRole('heading', { name: 'This form was not sent' })).toBeVisible({ timeout: 30_000 }), said);
        await picture('12-form-not-sent');
        await web().getByRole('button', { name: 'Back to the form' }).click();
        await pageSays('Who are you?', 'the form again', elsewhere);
        expect(askedAs().filter((line) => line.endsWith(' /form')), 'the file’s form reached nobody').toHaveLength(1);
        await expect.poll(async () => (await tabNow())!.title, { timeout: 30_000 }).toBe('Sign in');
        // the person's own press, which a page needs before it may open anything; one before the page is painted is dropped
        const listed = async () => (await invoke<{ tabs: Tab[] }>(page, 'browser.tabs.list', { appSessionId: owner.chat }, owner.machine)).tabs;
        await expect(async () => {
          await a!.app.evaluate(async ({ webContents }, origin) => {
            const site = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin))!;
            const { x, y } = (await site.executeJavaScript('(({ x, y }) => ({ x, y }))(document.getElementById("pop").getBoundingClientRect())')) as { x: number; y: number };
            for (const type of ['mouseDown', 'mouseUp'] as const) site.sendInputEvent({ type, x: Math.round(x) + 20, y: Math.round(y) + 20, button: 'left', clickCount: 1 });
          }, elsewhere);
          await expect.poll(async () => (await listed()).length, { timeout: 2_000 }).toBe(2);
        }).toPass({ timeout: 30_000 });
        await pageSays('/next', 'B’s page, in a tab of its own');
        await quoting(expect(web().getByText('This page can’t talk to the page that opened it')).toBeVisible({ timeout: 30_000 }), said);
        await expect(web().locator('[data-forward-mark]')).toHaveText(`forwarded from ${B_NAME}`);
        await picture('13-popup-without-its-opener');
        const popup = (await listed()).at(-1)!;
        await invoke(page, 'browser.tabs.close', { tabId: popup.tabId });
        never();
        await goTo(`localhost:${port}`);
        await pageSays(`Served from ${folder}`, 'B’s page');
        // a site in a tab that never had B's port: what its form sends waits for the person, and goes as it was
        const { tab: fresh } = await invoke<{ tab: Tab }>(page, 'browser.tabs.open', { appSessionId: owner.chat, url: elsewhere, select: true, machine: b.ref }, owner.machine);
        await pageSays('Who are you?', 'the site in a new tab', elsewhere);
        await inPage('document.getElementById("text").submit()', elsewhere);
        await quoting(expect(web().getByText('The page tried to open this port by itself')).toBeVisible({ timeout: 30_000 }), said);
        await web().locator('[data-browser-page="forward-failed"]').getByRole('button', { name: 'Open', exact: true }).click();
        const sent = () => a!.app.evaluate(async ({ webContents }, url) => {
          const view = webContents.getAllWebContents().find((w) => w.getURL() === url);
          return view === undefined ? null : ((await view.executeJavaScript('document.body.innerText')) as string);
        }, `http://localhost:${port}/form`).catch(() => null);
        await quoting(expect.poll(sent, { timeout: 30_000, message: 'the form after Open' }).toContain('Sent POST text/plain who=A'), said);
        await invoke(page, 'browser.tabs.close', { tabId: fresh.tabId });
        never();
      });

      await test.step('the link cut: the shell and the page wait, a page asked meanwhile says B is away, and both go on after', async () => {
        for (const way of ways) way.cut();
        await linkIs('not up');
        await web().getByRole('button', { name: 'Reload page' }).click();
        await quoting(expect(web().getByText(`${B_NAME} doesn’t answer`)).toBeVisible({ timeout: 60_000 }), said);
        await picture('3-page-while-B-is-away');
        await openSurface(page, 'Terminal');
        await picture('4-terminal-while-B-is-away');
        for (const way of ways) way.restore();
        await linkIs('up');
        terminal = await shownTerminal(page);
        await openSurface(page, 'Browser');
        await web().locator('[data-browser-page^="error-"], [data-browser-page="forward-failed"]').getByRole('button').first().click();
        await pageSays(`Served from ${folder}`, 'B’s page again');
        never();
        await openSurface(page, 'Terminal');
        await stopServer();
        await keep(terminal, 'after-the-cut');
        await expect.poll(kept, { timeout: 30_000 }).toEqual(['first', 'after-the-cut']);
      });

      // Keys typed in a drop of a moment go once; those of a longer one never do, and the tab says so
      const dropsLog = join(root, 'drops.log');
      const drops = async (where: string, shot: string) => {
        const said5 = tool().getByRole('status', { name: 'keys not sent' });
        const type = (word: string) => typeInTerminal(page, terminal, `echo ${where}-${word} >> '${dropsLog}'`);
        const ran = () => (existsSync(dropsLog) ? readFileSync(dropsLog, 'utf8').split('\n').filter((line) => line.startsWith(where)) : []);
        for (const way of ways) way.cut();
        await type('short');
        await page.waitForTimeout(500);
        for (const way of ways) way.restore();
        await quoting(expect.poll(ran, { timeout: 30_000 }).toEqual([`${where}-short`]), said);
        await expect(said5).toHaveCount(0);
        await linkIs('up');
        for (const way of ways) way.cut();
        await type('late');
        await quoting(expect(said5).toContainText('Keys typed now aren’t sent.', { timeout: 30_000 }), said);
        await type('never');
        await picture(shot);
        for (const way of ways) way.restore();
        await linkIs('up');
        await expect(said5).toHaveText('The last keys may not have arrived.');
        terminal = await shownTerminal(page);
        await type('after');
        await expect(said5).toHaveCount(0);
        await quoting(expect.poll(ran, { timeout: 30_000 }).toEqual([`${where}-short`, `${where}-after`]), said);
      };
      await test.step('keys typed while B doesn’t answer: within 5 s once, later never, and the tab says so', () => drops('folder', '9-keys-not-sent'));

      await test.step('nothing listens: the page says so of B’s port, and never shows this Mac’s', async () => {
        await openSurface(page, 'Browser');
        await web().getByRole('button', { name: 'Reload page' }).click();
        await quoting(expect(web().getByText(`Port ${port} on ${B_NAME} could not be loaded`)).toBeVisible({ timeout: 60_000 }), said);
        await picture('5-page-nothing-listens');
        await openSurface(page, 'Terminal');
        await startServer();
      });

      await test.step('MAWS started again on A: the same shell, and the page’s tab loads from B', async () => {
        await a!.cleanup();
        a = null;
        page = await launch();
        await expect(tool(), 'the panel comes back as it was, with the terminal').toBeVisible({ timeout: 60_000 }); // asked for by its icon meanwhile, it would be hidden
        terminal = await shownTerminal(page);
        await answers(terminal, 'ready at', 'what the shell printed before is there');
        await stopServer();
        expect(await pidOf(terminal), 'the same shell').toBe(pid);
        await startServer();
        await openSurface(page, 'Browser');
        const tab = (await tabNow())!;
        expect([tab.suspended, tab.machine]).toEqual([true, b.ref]);
        await browserPage('suspended').getByRole('button').click();
        await pageSays(`Served from ${folder}`, 'B’s page after the restart');
        never();
      });

      await test.step('B’s MAWS started again: the same shell', async () => {
        await b.restart();
        await linkIs('up');
        await openSurface(page, 'Terminal');
        terminal = await shownTerminal(page);
        await answers(terminal, 'ready at', 'the shell is found again');
        await stopServer();
        expect(await pidOf(terminal), 'the same shell').toBe(pid);
        await keep(terminal, 'after-Bs-restart');
        await expect.poll(kept, { timeout: 30_000 }).toEqual(['first', 'after-the-cut', 'after-Bs-restart']);
        await startServer();
      });

      await test.step('another folder in its place: the shell that runs goes on; once it ended, a new one starts nowhere until the chat’s folder is back', async () => {
        renameSync(folder, join(root, 'was'));
        makeFolder();
        await stopServer();
        await keep(terminal, 'beside-another-folder');
        await expect.poll(kept, { timeout: 30_000 }).toHaveLength(4);
        await typeInTerminal(page, terminal, 'exit');
        const ended = tool().getByRole('status', { name: 'terminal status' });
        await quoting(expect(ended).toContainText('Process exited', { timeout: 30_000 }), said);
        await picture('6-shell-ended');
        await ended.getByRole('button', { name: 'New terminal', exact: true }).click();
        await quoting(expect(tool().getByText('Another folder is here now').first()).toBeVisible({ timeout: 30_000 }), said);
        await picture('7-another-folder-here');
        renameSync(folder, join(root, 'another'));
        renameSync(join(root, 'was'), folder);
        await tool().getByRole('button', { name: 'Open this one', exact: true }).click(); // the one there now is the chat’s own again
        terminal = await shownTerminal(page);
        await prompted(terminal);
        const next = await pidOf(terminal);
        expect(next).not.toBe(pid);
        pid = next;
        await startServer();
      });

      await test.step('Send: the session has the shell and the page as they are', async () => {
        await openSurface(page, 'Browser');
        await web().getByRole('button', { name: 'Reload page' }).click().catch(() => {});
        await pageSays(`Served from ${folder}`, 'the page before Send');
        await inPage('window.kept = "since before the chat"');
        const asked = askedAs().length;
        await composerOf(page).click();
        await page.keyboard.type(OT_BRIEF);
        await page.keyboard.press('Enter');
        type Live = { appSessionId: string; engineSessionId: string | null };
        let app = '';
        await quoting(expect.poll(async () => (app = (await b.request<Live[]>('engine.sessions')).find((s) => s.engineSessionId === OT_SESSION)?.appSessionId ?? ''), { timeout: 120_000, message: 'B runs the session' }).not.toBe(''), async () => `${await paneSaid(page)}\n${await said()}`);
        await scene!.sminos.list({ engine: OT_SESSION, app, owners: [scene!.member], project: 'e2e-remote-ot', title: 'B’s session in the folder', cwd: folder });
        await movedTo(page, b.ref, null, said);
        owner = { chat: app, machine: b.ref };
        await expect(chatText(page, OT_REPLY).first()).toBeVisible({ timeout: 60_000 });
        expect(await inPage('window.kept'), 'the same page, never loaded again').toBe('since before the chat');
        expect(askedAs(), 'and the server was asked nothing').toHaveLength(asked);
        await openSurface(page, 'Browser');
        await expect(web().locator('[data-forward-mark]')).toHaveText(`forwarded from ${B_NAME}`, { timeout: 30_000 });
        await picture('8-session-with-the-page');
        await openSurface(page, 'Terminal');
        terminal = await shownTerminal(page);
        await stopServer();
        expect(await pidOf(terminal), 'the same shell').toBe(pid);
        const ptys = (await b.request<{ ptys: { appSessionId: string; pid: number }[] }>('pty.list')).ptys;
        expect(ptys.filter((pty) => pty.appSessionId === app).map((pty) => String(pty.pid)), 'B holds it for the session').toEqual([pid]);
        await keep(terminal, 'in-the-session');
        await expect.poll(kept, { timeout: 30_000 }).toEqual(['first', 'after-the-cut', 'after-Bs-restart', 'beside-another-folder', 'in-the-session']);
        never();
      });

      await test.step('the same rule for the session’s terminal, its screen full', async () => {
        await typeInTerminal(page, terminal, 'seq 1 80');
        await answers(terminal, '7980', 'a full screen');
        await drops('session', '10-keys-not-sent-full-screen');
      });

      await test.step('the same tool in the session, for its times', async () => {
        await tool().locator(`[data-terminal-id="${terminal}"] textarea`).focus();
        [took.sessionKeyMedian, took.sessionKeyP95] = (await echoes(terminal)) as [number, number];
        took.sessionShellNext = await anew();
        console.log(`[rw9-f5] ${carrier}, ms: ${JSON.stringify(took)}`);
      });
    } finally {
      for (const server of [...here, signIn as Server | null]) {
        server?.close();
        server?.closeAllConnections();
      }
      await (a as MawsLaunch | null)?.cleanup();
      await scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// RW9 F4 (docs/protocol/folder-binding.md): Git of a folder on B before any chat runs in it, over a slow relay and over
// the direct carrier. The folder is inside a repository nobody has trusted on B, whose config and attributes name a filter
// and a file-system monitor that would leave a mark; none is left. A commit made on B shows by itself, one made while A was
// cut off once it is back, and another repository put in the place of this one is said and never shown as it.
// `[rw9-f4]` lines: the reads by each name, the folder's and a session's in the same folder.
for (const [way, path] of [['a slow relay', 'macos/relay/impaired'], ['the direct carrier', 'macos/direct/quick']] as const) {
  test(`Git in a folder first: Source control and Review read B’s checkout before a chat, over ${way}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-gf-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-gf-'));
    const bHome = join(root, 'b-home');
    const repo = join(bHome, 'studio');
    const folder = join(repo, 'app');
    const ran = join(root, 'ran');
    const timed = join(bHome, 'timed'); // trusted on B, for a session to run in
    mkdirSync(timed, { recursive: true });
    const commit = (message: string) => git(repo, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', '-c', 'core.fsmonitor=false', '-c', 'filter.mark.clean=cat', 'commit', '-qam', message);
    const commitEmpty = (message: string) => git(repo, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', '-c', 'core.fsmonitor=false', 'commit', '-q', '--allow-empty', '-m', message);
    const change = (name: string, text: string) => writeFileSync(join(folder, name), text);
    const makeRepository = (branch: string) => {
      git(repo, 'init', '-q', '-b', branch);
      git(repo, 'add', '.');
      commit('first');
      git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
      git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
      // what runs in a folder its machine trusts, and must not here
      git(repo, 'config', 'filter.mark.clean', `echo filter >> '${ran}'; cat`);
      git(repo, 'config', 'core.fsmonitor', `echo monitor >> '${ran}'; false`);
    };
    mkdirSync(join(repo, 'lib'), { recursive: true });
    mkdirSync(folder);
    change('notes.txt', 'one\ntwo\nthree\n');
    change('built.js', 'made\n');
    writeFileSync(join(repo, 'lib', 'shared.ts'), 'export const n = 1;\n');
    writeFileSync(join(repo, '.gitignore'), 'built.js\n');
    writeFileSync(join(repo, '.gitattributes'), '*.txt filter=mark\n');
    makeRepository('main');
    git(repo, '-c', 'core.fsmonitor=false', '-c', 'filter.mark.clean=cat', 'switch', '-qc', 'work');
    writeFileSync(join(repo, 'lib', 'shared.ts'), 'export const n = 2;\n');
    commit('Count two');
    const route = new NativeRoute(path);
    let scene: RemoteScene | null = null;
    let a: MawsLaunch | null = null;
    try {
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: {
        root: '/tmp',
        env: { HOME: bHome, DISABLE_AUTOUPDATER: '1', MAWS_E2E_ENGINE_BIN: writeCuaEngine(join(root, 'cua-engine'), { ready: true, retry: true, control: true, lifeMs: 600_000 }) },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [timed]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      } });
      const { b } = scene;
      route.bindTarget(b.ref);
      a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
      keepMainLines(a);
      const { page } = a;
      const [scm, review, files] = ['source-control', 'review', 'files'].map((id) => surface(page, id));
      const said = async () => `Source control: ${(await scm.innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 800)}\nReview: ${(await review.innerText({ timeout: 1_000 }).catch(() => 'not shown')).slice(0, 800)}\n${mainSaid(page)}\nB's log:\n${b.log().split('\n').filter((line) => /folder|git|refus|endpoint/i.test(line)).slice(-30).join('\n')}`;
      const linkUp = () => expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B is up\n${mainSaid(page)}` }).toBe('up');
      await linkUp();
      expect((await machineOf(page, b.ref))?.carrier).toBe(route.direct ? 'direct' : 'relay');
      const shots = join(REPO_ROOT, 'test-results', 'rw9-f4');
      mkdirSync(shots, { recursive: true });
      const pictures = async (name: string) => {
        for (const theme of ['dark', 'light'] as const) {
          await invoke(page, 'settings.set', { theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.screenshot({ path: join(shots, `${name}-${theme}-${route.direct ? 'direct' : 'relay'}.png`) });
        }
      };
      const took: Record<string, number> = {};
      const commitRow = (subject: string) => scm.locator('[data-scm-commit]').filter({ hasText: subject });
      const shows = async (what: string, from: number, wait: Promise<unknown>) => {
        await quoting(wait, said);
        took[what] = Date.now() - from;
      };

      await test.step('a folder inside a repository on B is chosen; Files marks what Git ignores and what changed', async () => {
        change('notes.txt', 'one\ntwo, changed on B\nthree\n');
        await newChatInNoProject(page);
        await chooseMachine(page, B_NAME);
        await openSurface(page, 'Files');
        await projectChip(page, null).click();
        await placeItem(page, 'Open folder').click();
        const sheet = page.getByRole('dialog', { name: `Open a folder on ${B_NAME}` });
        const folders = sheet.getByRole('list', { name: `Folders on ${B_NAME}` });
        await quoting(folders.getByRole('button', { name: 'studio', exact: true }).click({ timeout: 60_000 }), said);
        await folders.getByRole('button', { name: 'app', exact: true }).click();
        await expect(sheet.getByText('~/studio/app', { exact: true })).toBeVisible({ timeout: 30_000 });
        await sheet.getByRole('button', { name: 'Open', exact: true }).click();
        const top = files.locator(`[role="treeitem"][data-kind][data-path="${folder}"]`);
        await quoting(expect(top).toBeVisible({ timeout: 60_000 }), said);
        await expect(async () => {
          if ((await top.getAttribute('aria-expanded')) !== 'true') await top.click();
          await expect(files.locator(`[data-ignored][data-path="${join(folder, 'built.js')}"]`)).toBeVisible({ timeout: 3_000 });
        }).toPass({ timeout: 30_000 });
        await quoting(expect(files.locator('[data-files-changed]')).toBeVisible({ timeout: 30_000 }), said);
        await pictures('files');
      });

      await test.step('Source control shows the branch, the change and the commits, and says it is the whole repository', async () => {
        const from = Date.now();
        await openSurface(page, 'Source control');
        await shows('scmShown', from, expect(commitRow('Count two')).toBeVisible({ timeout: 60_000 }));
        await expect(scm.locator('[data-scm-where-branch]')).toContainText('work');
        await expect(scm.locator('[data-scm-uncommitted]')).toContainText('1');
        await expect(scm.locator('[data-whole-repository]')).toContainText('studio');
        await pictures('source-control');
      });

      await test.step('Review shows the working tree, the branch, what is staged and a commit, and no turn', async () => {
        const from = Date.now();
        await openSurface(page, 'Review');
        const changed = review.locator('[data-review-file="app/notes.txt"]');
        await shows('reviewShown', from, expect(changed.getByText('two, changed on B')).toBeVisible({ timeout: 60_000 }));
        await expect(review.locator('[data-chip="turn"]')).toHaveCount(0);
        await pictures('review');
        await review.locator('[data-chip="branch"]').click();
        await quoting(expect(review.locator('[data-review-file="lib/shared.ts"]')).toBeVisible({ timeout: 30_000 }), said);
        await expect(review.locator('[data-review-file="lib/shared.ts"] [data-open-file]'), 'B gives no file outside the folder').toHaveCount(0);
        await expect(changed.locator('[data-open-file]')).toBeVisible();
        git(repo, '-c', 'core.fsmonitor=false', '-c', 'filter.mark.clean=cat', 'add', 'app/notes.txt');
        await quoting(review.locator('[data-chip="staged"]').click({ timeout: 60_000 }), said);
        await quoting(expect(changed.getByText('two, changed on B')).toBeVisible({ timeout: 30_000 }), said);
        await openSurface(page, 'Source control');
        await commitRow('Count two').click();
        await quoting(expect(review.locator('[data-chip="commit"][aria-pressed="true"]')).toBeVisible({ timeout: 30_000 }), said);
        await quoting(expect(review.locator('[data-review-file="lib/shared.ts"]').getByText('export const n = 2;')).toBeVisible({ timeout: 30_000 }), said);
      });

      await test.step('a commit made on B shows with no click', async () => {
        await openSurface(page, 'Source control');
        const from = Date.now();
        commit('Made in a terminal on B');
        await shows('commitShown', from, expect(commitRow('Made in a terminal on B')).toBeVisible({ timeout: 60_000 }));
        await quoting(expect(scm.locator('[data-scm-uncommitted]')).toContainText('0', { timeout: 30_000 }), said);
      });

      await test.step('one made while A was cut off shows once A is back, and one after B restarted', async () => {
        route.cut();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000 }).not.toBe('up');
        commitEmpty('Made while A was away');
        await pictures('away');
        route.restore();
        await linkUp();
        await quoting(expect(commitRow('Made while A was away')).toBeVisible({ timeout: 90_000 }), said);
        await b.restart();
        await linkUp();
        commitEmpty('Made after a restart');
        await quoting(expect(commitRow('Made after a restart')).toBeVisible({ timeout: 90_000 }), said);
        await expect(page.locator('[data-standing]')).toHaveCount(0);
      });

      await test.step('no program the repository names was run', () => {
        expect(existsSync(ran) ? readFileSync(ran, 'utf8') : '').toBe('');
      });

      await test.step('another repository in its place is said, not shown, and taken by one press', async () => {
        renameSync(join(repo, '.git'), join(root, 'was.git'));
        makeRepository('planted');
        const another = scm.getByText('Another repository is here now');
        await quoting(expect(another).toBeVisible({ timeout: 90_000 }), said);
        await expect(scm).not.toContainText('planted');
        await pictures('another-repository');
        await scm.getByRole('button', { name: 'Open again', exact: true }).click();
        await quoting(expect(scm.locator('[data-scm-where-branch]')).toContainText('planted', { timeout: 60_000 }), said);
      });

      await test.step('and another folder', async () => {
        mkdirSync(join(root, 'next', 'app'), { recursive: true });
        renameSync(repo, join(root, 'was-studio'));
        renameSync(join(root, 'next'), repo); // at once, so nobody finds nothing there
        await quoting(expect(scm.getByText('Another folder is here now')).toBeVisible({ timeout: 90_000 }), said);
      });
      expect(b.log(), 'B’s log names no folder').not.toContain(folder);

      await test.step('the same reads by each name, a session’s in the same folder beside the folder’s', async () => {
        git(timed, 'init', '-q', '-b', 'main');
        for (const name of ['notes.txt', 'more.txt']) writeFileSync(join(timed, name), 'one\n');
        git(timed, 'add', '.');
        git(timed, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-qm', 'first');
        writeFileSync(join(timed, 'notes.txt'), Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n'));
        await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
        const { id: projectId } = await b.request<{ id: string }>('session.projects.add', { directory: timed });
        const { appSessionId } = await b.request<{ appSessionId: string }>('session.create', { projectId, location: { kind: 'directory', path: timed } });
        const started = await b.request<{ status: string }>('session.start', { appSessionId, message: { content: 'rw9 f4', display: 'rw9 f4' }, options: { gateway: 'direct' } });
        expect(started.status, `B's session starts (${JSON.stringify(started)})`).toBe('starting');
        let engine: string | null = null;
        await expect
          .poll(async () => (engine = (await b.request<{ engineSessionId: string | null }>('session.status', { appSessionId }).catch(() => null))?.engineSessionId ?? null), { timeout: 60_000, message: `B's session runs\n${b.log().slice(-3000)}` })
          .not.toBeNull();
        await scene!.sminos.list({ engine: engine!, app: appSessionId, owners: [scene!.member], project: 'e2e-remote-gf', title: 'B’s session in the folder', cwd: timed });
        const { binding } = await invoke<{ binding: string }>(page, 'folder.open', { path: timed }, b.ref);
        const ofSession = { machine: b.ref, session: appSessionId } as unknown as MachineRef;
        const kinds: [string, string, Record<string, unknown>][] = [['diff', 'git.diff', { scope: 'all' }], ['changesSince', 'git.changesSince', { against: 'HEAD' }], ['branchCommits', 'git.branchCommits', { limit: 50 }]];
        await expect(async () => void (await invoke(page, 'git.diff', { scope: 'all', directory: timed }, ofSession)), 'A may read B’s session’s checkout, once it is listed').toPass({ timeout: 60_000 });
        const reads: Record<string, number[]> = {};
        for (let i = 0; i < 15; i++)
          for (const [label, name, input] of kinds)
            for (const ofFolder of i % 2 === 0 ? [true, false] : [false, true]) {
              const begun = performance.now();
              if (ofFolder) await invoke(page, `folder.${name}`, { ...input, binding }, b.ref);
              else await invoke(page, name, { ...input, directory: timed }, ofSession);
              (reads[`${label}.${ofFolder ? 'folder' : 'session'}`] ??= []).push(performance.now() - begun);
            }
        for (const [label, all] of Object.entries(reads)) took[label] = Math.round([...all].sort((x, y) => x - y)[Math.floor(all.length / 2)]!);
        console.log(`[rw9-f4] ${route.path} on ${process.platform}, ms: ${JSON.stringify(took)}`);
      });
    } finally {
      await a?.cleanup();
      await scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// RW9 F6: from a folder on B to the chat in it (docs/protocol/folder-binding.md, "A chat's start"; ./support/remote-folder.ts).
// The first message starts one chat in exactly the folder that is open and is written to it once, whatever comes between: a
// second press, a cut link, either side started again, another folder in its place. B's engine is the replay, which
// `enter`s nothing: that the engine itself is in the folder is src/services/folders/enter.test.ts's. `[rw9-f6]` lines: the
// times of a start.
const START_DROP = { name: 'plan.txt', content: 'A file dropped on A before the chat.\n' };

/** Each frame from the press on, as the page draws it: the first word of the start, and whether the words and what `shown` finds were there in every one. */
async function watchPress(page: Page, text: string, shown: string): Promise<() => Promise<{ sign: number | null; moved: number | null; sent: number | null; frames: number; noWords: number; gone: number }>> {
  await page.evaluate(([words, what]) => {
    const seen = { sign: null as number | null, moved: null as number | null, sent: null as number | null, frames: 0, noWords: 0, gone: 0, on: true };
    (window as unknown as { __press: typeof seen }).__press = seen;
    const region = document.querySelector('[data-region="main"]')!;
    const box = () => region.querySelector('[data-composer]')?.getAttribute('data-composer') ?? null;
    addEventListener('keydown', function press(event) {
      if (event.key !== 'Enter') return;
      removeEventListener('keydown', press, true);
      const at = performance.now();
      const was = box();
      const frame = () => {
        if (!seen.on) return;
        const now = Math.round(performance.now() - at);
        seen.frames += 1;
        if (seen.sign === null && region.querySelector('[role="status"][aria-label="Starting"]')) seen.sign = now;
        if (seen.moved === null && box() !== null && box() !== was) seen.moved = now;
        if (seen.sent === null && region.querySelector('[data-transcript-scroller]')?.textContent?.includes(words!)) seen.sent = now;
        if (!region.textContent?.includes(words!)) seen.noWords += 1;
        const row = document.querySelector<HTMLElement>(what!);
        if (row === null || row.getClientRects().length === 0) seen.gone += 1;
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }, true);
  }, [text, shown] as const);
  return () => page.evaluate(() => {
    const seen = (window as unknown as { __press: { on: boolean; sign: number | null; moved: number | null; sent: number | null; frames: number; noWords: number; gone: number } }).__press;
    seen.on = false;
    const { sign, moved, sent, frames, noWords, gone } = seen;
    return { sign, moved, sent, frames, noWords, gone };
  });
}

for (const carrier of ['relay', 'direct'] as const) {
  test(`F6: the first message starts one chat in the folder that is open, over the ${carrier} route, and what was opened beside it stays; a linked worktree, a folder that is no project, and another folder in its place`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-st-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-st-'));
    const held: Held = { scene: null, a: null };
    try {
      const s = await startScene(carrier, (bHome) => {
        git(join(bHome, START_REPO), 'worktree', 'add', '-q', '-b', 'side', join(bHome, 'start-side'));
        for (const name of ['start-loose', 'start-swap']) {
          mkdirSync(join(bHome, name));
          writeFileSync(join(bHome, name, START_FILE), `${name}\n`);
        }
        return [
          { folder: join(bHome, START_REPO), reply: 'Started in the repository.' },
          { folder: join(bHome, 'start-side'), reply: 'Started in the linked worktree.' },
          { folder: join(bHome, 'start-loose'), reply: 'Started in no project.', trust: true },
          { folder: join(bHome, 'start-swap'), reply: 'Started in the folder there now.' },
          { folder: join(bHome, START_REPO), reply: 'Started beside Source control.' },
        ];
      }, held, { root, aUserData, untrusted: join(root, 'b-home', 'start-loose') });
      const { b, bHome, repo, said } = s;
      const page = s.page;
      const files = surface(page, 'files');
      const viewer = page.locator(`[data-file-viewer][data-path="${join(repo, START_FILE)}"]:visible`).first();
      const ticks = join(root, 'ticks.log');
      const ticked = () => (existsSync(ticks) ? readFileSync(ticks, 'utf8').split('\n').filter(Boolean) : []);

      let app = '';
      await test.step('Send, pressed twice, with a running command, an open file with unsaved text and a dropped file: one chat, the message once, and all of it stays', async () => {
        const text = 'Go on from what is open here.';
        await s.openFolder(START_REPO);
        await openSurface(page, 'Terminal');
        const terminal = await shownTerminal(page);
        await quoting(expect.poll(async () => (await terminalRows(page, terminal)).some((row) => row.trim() !== ''), { timeout: 60_000 }).toBe(true), said);
        await typeInTerminal(page, terminal, `echo $$ >> '${ticks}'; while :; do echo tick >> '${ticks}'; sleep 0.2; done`);
        await expect.poll(() => ticked().length, { timeout: 30_000, message: 'the command runs' }).toBeGreaterThan(2);
        await openSurface(page, 'Files');
        const tree = (name: string) => files.locator(`[role="treeitem"][data-path="${join(repo, name)}"]`);
        await expect(async () => {
          if (!(await tree('src').isVisible())) await files.locator(`[role="treeitem"][data-path="${repo}"]`).click();
          await expect(tree('src')).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 30_000 });
        await page.mouse.move(300, 200); // the folder's own tooltip lies over its first row, for as long as the row has the focus
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-radix-popper-content-wrapper]')).toHaveCount(0);
        await tree('src').click();
        await expect(tree('src/main.ts')).toBeVisible({ timeout: 30_000 });
        await tree(START_FILE).click();
        await quoting(expect(viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
        await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
        await page.keyboard.press('Meta+ArrowLeft');
        await page.keyboard.type('typed before the chat');
        await page.keyboard.press('Enter');
        await expect(viewer).toHaveAttribute('data-dirty', 'true');
        await page.waitForTimeout(500);
        const tabs = await sideTabNames(page, 'upper');
        await composerOf(page).click();
        await dropTextFile(page, START_DROP);
        await s.write(text);
        await s.shot('1-before-send');
        expect(await s.projects(), 'nothing registered on B so far').not.toContain(repo);
        const pressed = await watchPress(page, text, `[data-surface="files"] [role="treeitem"][data-path="${repo}"]`);
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
        app = await s.session(0);
        await s.moved(app);
        await quoting(expect(chatText(page, 'Started in the repository.').first()).toBeVisible({ timeout: 60_000 }), said);
        await page.waitForTimeout(1_000);
        const saw = await pressed();
        console.log(`[rw9-f6] ${carrier}, from the press, ms: ${JSON.stringify(saw)}`);
        expect(saw.sign, 'the first sign of the press').toBeLessThan(250); // 100 ms is the bar on a person's Mac; the line above has the time
        expect(saw.gone, `of ${saw.frames} frames, those without Files' tree`).toBe(0);
        expect(saw.noWords, `of ${saw.frames} frames, those without the words: the tab's own change to the chat, too short to see`).toBeLessThanOrEqual(4);
        expect((await s.running()).filter(Boolean), 'one chat').toHaveLength(1);
        expect(await s.directory(app)).toBe(repo);
        const written = await s.written(app);
        expect(written, 'one message').toHaveLength(1);
        expect(written[0]).toContain(text);
        expect(readFileSync(join(repo, uploadMention(written, app)!), 'utf8')).toBe(START_DROP.content);
        expect(uploadedFiles(repo, app)).toHaveLength(1);
        await expect(tree('src/main.ts'), 'the open part of the tree').toBeVisible();
        expect(await sideTabNames(page, 'upper'), 'the tabs, in their order').toEqual(tabs);
        await expect(viewer).toHaveAttribute('data-dirty', 'true');
        await s.shot('2-the-chat-with-what-was-open');
        await viewer.locator('[data-editor-controls]').getByRole('button', { name: 'Save', exact: true }).click({ timeout: 60_000 });
        await quoting(expect.poll(() => readFileSync(join(repo, START_FILE), 'utf8'), { timeout: 60_000, message: 'the text is saved in the folder on B' }).toBe('typed before the chat\nfirst line\n'), said);
        const count = ticked().length;
        await expect.poll(() => ticked().length, { timeout: 30_000, message: 'the command still runs' }).toBeGreaterThan(count);
        const ptys = (await b.request<{ ptys: { appSessionId: string; pid: number }[] }>('pty.list')).ptys;
        expect(ptys.filter((pty) => pty.appSessionId === app).map((pty) => String(pty.pid)), 'B holds the same shell for the session').toEqual([ticked()[0]]);
        await expect.poll(s.projects, { timeout: 60_000, message: 'its project, as of a chat started there by hand' }).toContain(repo);
      });

      const side = join(bHome, 'start-side');
      await test.step('a linked worktree, and another chat brought to the front at once: it starts in the worktree and has its message', async () => {
        const text = 'Go on in the linked worktree.';
        await s.openFolder('start-side');
        await s.write(text);
        await page.keyboard.press('Enter');
        await newChatInNoProject(page);
        await s.write('Another chat.'); // an empty one would be what New chat brings back
        const there = await s.session(1);
        await quoting(expect.poll(() => s.written(there), { timeout: 60_000, message: 'its first message' }).toHaveLength(1), said);
        expect((await s.written(there))[0]).toContain(text);
        expect(await s.directory(there)).toBe(side);
        expect(await s.registered(), 'nothing registered: B’s index alone files the chat, as one started there by hand').not.toContain(side);
      });

      await test.step('a folder that is no project and isn’t trusted: nothing starts until the person trusts it there, and the words stay', async () => {
        const text = 'Go on in no project.';
        const loose = join(bHome, 'start-loose');
        await s.openFolder('start-loose');
        await s.write(text);
        await page.keyboard.press('Enter');
        const review = s.starting().getByRole('button', { name: 'Review trust…', exact: true });
        await quoting(expect(review).toBeVisible({ timeout: 60_000 }), said);
        await expect(composerOf(page)).toContainText(text);
        expect((await s.running()).filter(Boolean)).toHaveLength(2);
        await s.shot('3-not-trusted');
        await review.click();
        const card = page.getByRole('dialog', { name: `Trust this folder on ${B_NAME}?` });
        await quoting(expect(card).toContainText(loose, { timeout: 60_000 }), said);
        await card.getByRole('button', { name: 'Trust and start', exact: true }).click();
        const there = await s.session(2);
        await s.moved(there);
        await quoting(expect(chatText(page, 'Started in no project.').first()).toBeVisible({ timeout: 60_000 }), said);
        expect(await s.directory(there)).toBe(loose);
        expect(await s.written(there)).toHaveLength(1);
      });

      await test.step('another folder in its place at the press: nothing starts there until the person opens it', async () => {
        const text = 'Go on in the folder I opened.';
        const swap = join(bHome, 'start-swap');
        await s.openFolder('start-swap');
        await s.write(text);
        renameSync(swap, join(root, 'was'));
        mkdirSync(swap);
        writeFileSync(join(swap, START_FILE), 'another folder’s\n');
        await page.keyboard.press('Enter');
        await quoting(expect(main(page).locator('[data-place-line="replaced"]')).toBeVisible({ timeout: 60_000 }), said);
        await expect(s.starting(), 'said once, where the place is').toHaveCount(0);
        await expect(composerOf(page)).toContainText(text);
        expect((await s.running()).filter(Boolean)).toHaveLength(3);
        await s.shot('4-another-folder-at-send');
        await page.getByRole('button', { name: 'Open this one', exact: true }).first().click();
        await quoting(expect(main(page).locator('[data-place-line="here"]')).toBeVisible({ timeout: 60_000 }), said);
        await composerOf(page).click();
        await page.keyboard.press('Enter');
        const there = await s.session(3);
        await s.moved(there);
        await quoting(expect(chatText(page, 'Started in the folder there now.').first()).toBeVisible({ timeout: 60_000 }), said);
        const written = await s.written(there);
        expect(written).toHaveLength(1);
        expect(written[0]).toContain(text);
      });

      await test.step('Source control open on the folder: it stays drawn as the chat takes its place, and follows the session’s Git', async () => {
        const text = 'Go on beside Source control.';
        const scm = surface(page, 'source-control');
        await s.openFolder(START_REPO);
        await openSurface(page, 'Source control');
        await quoting(expect(scm.locator('[data-scm-where-branch]')).toContainText('main', { timeout: 60_000 }), said);
        await quoting(expect(scm.locator('[data-scm-commit]')).toHaveCount(1, { timeout: 60_000 }), said);
        await s.write(text);
        const pressed = await watchPress(page, text, '[data-surface="source-control"] [data-scm-commit]');
        await page.keyboard.press('Enter');
        const there = await s.session(4);
        await s.moved(there);
        await quoting(expect(chatText(page, 'Started beside Source control.').first()).toBeVisible({ timeout: 60_000 }), said);
        const saw = await pressed();
        console.log(`[rw9-f6] ${carrier}, beside Source control, ms: ${JSON.stringify(saw)}`);
        expect(saw.gone, `of ${saw.frames} frames, those without its commits`).toBe(0);
        await s.shot('9-source-control-after-the-start');
        git(repo, 'checkout', '-q', '-b', 'after-the-start');
        await quoting(expect(scm.locator('[data-scm-where-branch]')).toContainText('after-the-start', { timeout: 60_000 }), said);
      });
    } finally {
      await held.a?.cleanup();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  // B's engine takes its time to be ready (each of the replay's rows waits), so what comes between has the time to.
  test(`F6: what comes between a chat’s start and its first message, over the ${carrier} route: a short cut, a long one, either side started again; one chat each time, and the message once or in the person’s hands`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-sb-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-sb-'));
    const held: Held = { scene: null, a: null };
    try {
      const names = ['short-cut', 'long-cut', 'a-again', 'b-again', 'no-ledger'] as const;
      const s = await startScene(carrier, (bHome) => names.map((name) => {
        mkdirSync(join(bHome, name));
        writeFileSync(join(bHome, name, START_FILE), `${name}\n`);
        return { folder: join(bHome, name), reply: `Answered in ${name}.` };
      }), held, { root, aUserData, env: { MAWS_E2E_REPLAY_ROW_MS: '2500' } });
      const { b, said, ways } = s;
      const cut = () => ways.forEach((way) => way.cut());
      const restore = () => ways.forEach((way) => way.restore());
      const unsent = () => main(s.page).getByRole('status', { name: 'Your message', exact: true });
      /** Pressed, and the start is B's to make. */
      const press = async (i: number) => {
        await s.openFolder(names[i]!);
        await composerOf(s.page).click();
        await dropTextFile(s.page, { name: START_DROP.name, content: names[i]! });
        await s.write(`Go on after ${names[i]}.`);
        await s.page.keyboard.press('Enter');
        await quoting(expect(s.starting()).toContainText(`Starting on ${B_NAME}`), said);
        const at = join(s.bHome, names[i]!);
        await quoting(expect.poll(async () => JSON.stringify((await b.request<{ intents: { location: unknown }[] }>('session.intent.list')).intents.map((intent) => intent.location)), { timeout: 30_000, intervals: [50], message: 'B has the start' }).toContain(at), said);
      };
      /** The message is in the chat once, with its file. */
      const inTheChat = async (i: number, app: string) => {
        await quoting(expect.poll(() => s.written(app), { timeout: 60_000, message: 'the message in the chat' }).toHaveLength(1), said);
        const written = await s.written(app);
        expect(written[0]).toContain(`Go on after ${names[i]}.`);
        expect(readFileSync(join(s.bHome, names[i]!, uploadMention(written, app)!), 'utf8')).toBe(names[i]);
        await quoting(expect(chatText(s.page, `Answered in ${names[i]}.`).first()).toBeVisible({ timeout: 90_000 }), said);
        await expect(composerOf(s.page), 'and in the box no more').not.toContainText('Go on after');
        expect(await s.written(app)).toHaveLength(1);
        await expect(unsent()).toHaveCount(0);
        await isOver();
      };
      /** The words are the chat's for good, so nothing is kept of the start, and the New chat is gone. */
      const isOver = async () => {
        await quoting(expect.poll(() => invoke<{ starts: unknown[] }>(s.page, 'intent.starts', undefined).then(({ starts }) => starts), { timeout: 60_000, message: 'the start is over' }).toEqual([]), said);
        await quoting(expect.poll(() => invoke<{ intents: unknown[] }>(s.page, 'session.intent.list', undefined).then(({ intents }) => JSON.stringify(intents)), { timeout: 30_000, message: 'and so is the New chat' }).not.toContain('Go on after'), said);
      };
      /** The words and the file are in the chat's box, a line says so, and one press sends them. */
      const inTheBox = async (i: number, app: string) => {
        await quoting(expect(unsent()).toContainText(`The chat started on ${B_NAME}, and your message wasn’t sent`, { timeout: 60_000 }), said);
        await expect(composerOf(s.page)).toContainText(`Go on after ${names[i]}.`);
        await expect(main(s.page).getByRole('list', { name: 'attachments' }).getByText(START_DROP.name)).toBeVisible();
        await s.page.waitForTimeout(3_000);
        expect(await s.written(app), 'not sent by itself').toHaveLength(0);
        await s.shot(`7-unsent-${names[i]}`);
        if (i === 1) {
          // The old upload request names only the session. After the cut, B must still know where it started.
          const folder = join(s.bHome, names[i]!);
          renameSync(folder, `${folder}.original`);
          mkdirSync(folder);
          const answer = await invoke(s.page, 'files.upload', { appSessionId: app, files: [{ name: 'loose.txt', bytes: 'YQ==' }] }, b.ref);
          expect(answer).toMatchObject({ status: 'refused', reason: expect.stringContaining('folder') });
          expect(existsSync(join(folder, '.claude'))).toBe(false);
          renameSync(folder, `${folder}.replacement`);
          renameSync(`${folder}.original`, folder);
        }
        await composerOf(s.page).click();
        await s.page.keyboard.press('Enter');
        await inTheChat(i, app);
      };
      const oneChat = async (count: number) => expect((await s.running()).filter(Boolean), 'one chat a start').toHaveLength(count);

      await test.step('the link cut for a moment: the message goes by itself', async () => {
        await press(0);
        await s.shot('5-starting');
        const from = Date.now();
        cut();
        await s.linkIs('not up');
        restore();
        await s.linkIs('up');
        console.log(`[rw9-f6] ${carrier}: the short cut took ${Date.now() - from} ms`);
        const app = await s.session(0);
        await s.moved(app);
        await inTheChat(0, app);
        await oneChat(1);
      });

      await test.step('the link gone for longer: the chat is found again, and the message waits in its box', async () => {
        await press(1);
        cut();
        await quoting(expect(s.starting()).toContainText(`It isn’t known yet whether the chat started on ${B_NAME}`, { timeout: 30_000 }), said);
        await s.shot('6-away');
        restore();
        const app = await s.session(1);
        await s.moved(app);
        await inTheBox(1, app);
        await oneChat(2);
      });

      await test.step('MAWS quit on A between the two: the next run has the chat, and the message in its box', async () => {
        await press(2);
        await held.a!.cleanup();
        held.a = null;
        await s.launch();
        const app = await s.session(2);
        await s.moved(app);
        await quoting(expect(unsent()).toContainText('your message wasn’t sent', { timeout: 60_000 }), said);
        await expect(composerOf(s.page)).toContainText(`Go on after ${names[2]}.`);
        await s.shot(`7-unsent-${names[2]}`);
        await isOver();
        // quit once more: they are the chat's own now, once, the file too
        await held.a!.cleanup();
        held.a = null;
        await s.launch();
        await s.moved(app);
        await quoting(expect(composerOf(s.page)).toContainText(`Go on after ${names[2]}.`, { timeout: 60_000 }), said);
        expect((await composerOf(s.page).innerText()).split('Go on after').length - 1).toBe(1);
        await expect(main(s.page).getByRole('list', { name: 'attachments' }).getByText(START_DROP.name)).toHaveCount(1);
        expect(await s.written(app), 'not sent by itself').toHaveLength(0);
        await composerOf(s.page).click();
        await s.page.keyboard.press('Enter');
        await inTheChat(2, app);
        await oneChat(3);
      });

      await test.step('B’s MAWS started again between the two: one chat, and the message once', async () => {
        await press(3);
        await s.restartB(4);
        await s.linkIs('up');
        const app = await s.session(3);
        await s.moved(app);
        await quoting(expect.poll(async () => (await s.written(app)).length === 1 || (await unsent().count()) === 1, { timeout: 60_000 }).toBe(true), said);
        await ((await unsent().count()) === 1 ? inTheBox(3, app) : inTheChat(3, app));
        await oneChat(4);
      });

      await test.step('B lost its record of what it was asked: A says it can’t find out, and starts nothing by itself', async () => {
        await press(4);
        await s.restartB(5, () => rmSync(join(b.userData, 'spine-ops.jsonl')));
        await s.linkIs('up');
        await quoting(expect(s.starting()).toContainText(`Couldn’t find out whether the chat started on ${B_NAME}`, { timeout: 90_000 }), said);
        await expect(composerOf(s.page)).toContainText('Go on after no-ledger.');
        await s.shot('8-not-known');
        await s.page.waitForTimeout(3_000);
        expect((await s.running()).filter(Boolean).length, 'no second chat').toBeLessThanOrEqual(5);
      });
    } finally {
      await held.a?.cleanup();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('F6: a B from before a folder’s start: Send asks to add the folder, as it did, and the chat has its message once', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-so-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-so-'));
  const held: Held = { scene: null, a: null };
  try {
    const s = await startScene('relay', (bHome) => [{ folder: join(bHome, START_REPO), reply: 'Started as before.' }], held, { root, aUserData, env: { MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.folders.start' } });
    const text = 'Go on as before.';
    await s.openFolder(START_REPO);
    await s.write(text);
    await s.page.keyboard.press('Enter');
    const sheet = s.page.getByRole('dialog', { name: `Start in this folder on ${B_NAME}?` });
    await quoting(expect(sheet).toContainText(`adds the folder as a project on ${B_NAME}`, { timeout: 60_000 }), s.said);
    expect(await s.projects()).not.toContain(s.repo);
    const from = Date.now();
    await sheet.getByRole('button', { name: 'Add and start', exact: true }).click();
    const app = await s.session(0);
    await s.moved(app);
    const moved = Date.now() - from;
    await quoting(expect(chatText(s.page, text).first()).toBeVisible({ timeout: 60_000 }), s.said);
    console.log(`[rw9-f6] as before, relay, ms from Add and start: ${JSON.stringify({ moved, sent: Date.now() - from })}`);
    await quoting(expect(chatText(s.page, 'Started as before.').first()).toBeVisible({ timeout: 60_000 }), s.said);
    expect(await s.directory(app)).toBe(s.repo);
    expect(await s.written(app)).toHaveLength(1);
    expect(await s.projects(), 'added, as the sheet said').toContain(s.repo);
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// 2026-12-23 (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md): the right sidebar of a session a
// terminal holds on B. B's index keeps a record of it, which A asks for by its engine session id behind
// `rl2.terminal-records`, and B's services answer A's Files, Source control and Environment by it, live; the file is read
// and saved on B.
const PANEL_TERMINAL = { engine: 'b0c0d0e0-0000-4000-8000-0000000000e1', title: 'B’s terminal session with files', launch: 'L-terminal-panel' };
const PANEL_REPLY = 'The checkout has one changed file.';
/** A row of the terminal session's transcript, as the engine writes one. */
function terminalRow(n: number, type: 'user' | 'assistant', text: string, cwd: string): PlaneRow {
  const uuid = (k: number) => `c1c1c1c1-0000-4000-8000-${String(k).padStart(12, '0')}`;
  const base = { parentUuid: n === 1 ? null : uuid(n - 1), isSidechain: false, type, uuid: uuid(n), timestamp: new Date(Date.parse('2026-11-06T09:00:00.000Z') + n * 1000).toISOString(), sessionId: PANEL_TERMINAL.engine, cwd, version: '2.1.312' };
  if (type === 'user') return { ...base, message: { role: 'user', content: text } };
  return { ...base, message: { id: `msg_c1${String(n).padStart(6, '0')}`, role: 'assistant', model: 'claude-opus-5-5', type: 'message', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } };
}

// G8: a real app and endpoint with a scripted local sminos listing. Hold B's signed listing
// back until A has read the SpawnThread result, then open the projected peer on its own host.
for (const direct of [false, true]) {
  test(`RW10 G8: a remote spawn waits in Peers and opens once B lists it, ${direct ? 'direct' : 'relay'}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-spawn-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-g8-a-'));
    const held: Held = { scene: null, a: null };
    try {
      const checkout = join(root, 'imports');
      mkdirSync(checkout);
      const lead = randomUUID();
      const { engine, launch } = PANEL_TERMINAL;
      const reply = 'I found two rows with a missing date.';
      const rows = [terminalRow(1, 'user', 'Check the imported rows.', checkout), terminalRow(2, 'assistant', reply, checkout)];
      const scene = (held.scene = await startRemoteScene({
        scratch: join(root, 'scene'), aUserData, directPipe: direct, terminalWakes: true,
        b: { prepare: ({ claudeConfigDir }) => void seedTranscript(claudeConfigDir, checkout, engine, rows) },
      }));
      const launcher = join(root, 'bin', 'sminos');
      mkdirSync(dirname(launcher));
      mkdirSync(join(root, '.claude-plugin'));
      writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.99.0' }));
      writeFileSync(launcher, `#!/bin/sh\n[ "$1" = list ] && exec /bin/cat "${join(root, 'rows.json')}"\nexit 1\n`, { mode: 0o755 });
      const name = 'Check the import';
      writeFileSync(join(root, 'rows.json'), JSON.stringify([
        { session: lead, machine: 'A', local: true, state: 'idle', alias: 'Planner', by_machine: null },
        { session: engine, machine: B_NAME, local: false, state: 'stopped', alias: name, charge: 'Checking the dates', thread: 'worker', origin: { kind: 'sminos-spawn', spawnerSession: lead }, by_machine: 'A' },
      ]));
      const target = addressOf(scene.b.ref, engine);
      // Exercise both forms of the result: synchronously and as a later sminos message.
      const short = engine.slice(0, 8);
      const request = 'acbd123456789abc';
      const hint = `[sminos: started ${target}]`;
      const output = direct ? `Accepted thread spawn request ${request} for "${name}" (launch still in progress; @${name} is not yet confirmed).`
        : `Started thread ${name} (session ${short} on ${B_NAME}): a persistent background Claude session with its own permissions. Address: @acme/${short} — reach it with MessageAgent.\n${hint}`;
      const prompt = 'Check the imported rows on the other machine.';
      const call = 'toolu_spawn';
      const first = 'I started a session to check the dates.';
      const late = `<cross-session-message from-name="Planner">\n[sminos chat acme ${lead.slice(0, 8)}:1 from Planner → @you]\n[sminos] SpawnThread\nsminos: the thread you started with SpawnThread runs: @acme/${short} (session ${short} on ${B_NAME}). Reach it with MessageAgent to "@acme/${short}". [sminos: thread request ${request}]\n${hint}\n</cross-session-message>`;
      const leadRows: PlaneRow[] = [
        terminalRow(1, 'user', prompt, checkout), terminalRow(2, 'assistant', '', checkout), terminalRow(3, 'user', '', checkout),
        ...(direct ? [{ ...terminalRow(4, 'user', late, checkout), origin: { kind: 'peer', from: 'unknown' } }] : []),
        terminalRow(direct ? 5 : 4, 'assistant', first, checkout),
      ].map((row, n) => ({ ...row, entrypoint: 'cli', sessionId: lead, timestamp: new Date(Date.now() - 5_000 + n * 1_000).toISOString() }));
      Object.assign(leadRows[1]!.message as object, { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: call, name: 'SpawnThread', input: { name, host: B_NAME, prompt } }] });
      Object.assign(leadRows[2]!.message as object, { content: [{ type: 'tool_result', tool_use_id: call, content: output, is_error: false }] });
      const a = (held.a = await launchMaws({
        userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(direct), MAWS_MACHINE_NAME: 'A', MAWS_SMINOS_CLI: launcher, MAWS_SESSION_SOURCE: 'index' },
        prepare: ({ claudeConfigDir }) => void seedTranscript(claudeConfigDir, checkout, lead, leadRows),
      }));
      const { page } = a;
      const shots = join(REPO_ROOT, 'test-results', 'rw10-g8-rows');
      const shoot = async (phase: string) => {
        if (direct) return;
        for (const theme of ['light', 'dark']) {
          await invoke(page, 'settings.set', { theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.screenshot({ path: join(shots, `${phase}-${theme}.png`) });
        }
      };
      const app = async () => (await invoke<{ sessions: SessionRecord[] }>(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === lead)?.appId;
      await expect.poll(app, { timeout: 60_000 }).toBeDefined();
      await (await sidebarRow(page, { appSessionId: (await app())! })).click();
      await expect(chatText(page, first).first()).toBeVisible({ timeout: 30_000 });
      await openSurface(page, 'Peers');
      const pending = page.locator('[data-pending-spawn]');
      await expect(pending).toContainText(name);
      await expect(pending).toContainText('Starting');
      await expect(pending.getByRole('button')).toHaveCount(0);
      await expect(page.getByText('No peer sessions')).toHaveCount(0);
      await shoot('waiting');
      const start = Date.now();
      const sent: Array<{ rpc: string; args: Record<string, unknown> }> = [];
      const plane = scene.sminos.laneA(PROJECT, {
        engine, title: name, cwd: checkout, owners: [scene.member], launch, main: rows, agents: {}, subagents: [],
        rpc({ rpc, args }) {
          sent.push({ rpc, args });
          if (sent.length === 2) return { state: 'done', result: { step: 'undelivered', why: 'stopped' } };
          const row = terminalRow(rows.length + 1, 'user', String(args.text), checkout);
          rows.push(row, terminalRow(rows.length + 2, 'assistant', sent.length === 1 ? 'The rows are marked.' : 'Both dates are fixed.', checkout));
          return { state: 'done', result: { entered: true, uuid: row.uuid } };
        },
      });
      plane.presence(null);
      const peer = page.locator(`[data-peer-row="${target}"]`);
      await expect(peer).toBeVisible({ timeout: 60_000 });
      await expect(pending).toHaveCount(0);
      const listed = Date.now();
      await shoot('ready');
      const opening = Date.now();
      await peer.locator('[data-part="open"]').click();
      await expect(page.locator(`[data-view="peer"][data-peer="${target}"]`)).toContainText(reply, { timeout: 30_000 });
      console.log(`[RW10 G8] ${direct ? 'direct' : 'relay'}: list to ready ${listed - start} ms, press to transcript ${Date.now() - opening} ms`);
      await shoot('open');

      const detail = page.locator(`[data-view="peer"][data-peer="${target}"]`);
      const field = detail.getByRole('textbox', { name: /to wake it/ });
      const words = 'Mark those rows.';
      await field.fill(words);
      await field.press('Enter');
      await expect(detail).toContainText('The rows are marked.');
      expect(sent).toEqual([{ rpc: 'send.waking', args: { session: engine, text: words } }]);

      await detail.getByRole('button', { name: 'Go to session' }).click();
      const box = composerOf(page);
      await expect(box).toBeEditable({ timeout: 30_000 });
      await box.click();
      const text = 'Fix both dates.';
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
      const resume = main(page).getByRole('button', { name: 'Resume & send' });
      await expect(resume).toBeVisible();
      await expect(main(page).locator('[data-intent]').filter({ hasText: text })).toContainText('the session was stopped');
      await shoot('resume');
      await resume.click();
      await expect(chatText(page, 'Both dates are fixed.').first()).toBeVisible();
      expect(sent.slice(1)).toEqual([
        { rpc: 'send.waking', args: { session: engine, text } },
        { rpc: 'send.waking', args: { session: engine, text, resume: true } },
      ]);
      await shoot('answered');
    } finally {
      await held.a?.cleanup();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

async function terminalPanel(opts: { root: string; aUserData: string }, held: Held) {
  const checkout = join(opts.root, 'b-terminal');
  mkdirSync(checkout);
  git(checkout, 'init', '-q', '-b', 'trunk');
  writeFileSync(join(checkout, 'kept.txt'), 'as committed\n');
  git(checkout, 'add', '.');
  git(checkout, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '-m', 'first');
  writeFileSync(join(checkout, 'kept.txt'), 'as committed\nand one more line\n');
  const home = join(opts.root, 'b-home');
  mkdirSync(home);
  writeFileSync(join(home, 'outside.txt'), 'Outside the checkout on B.\n');
  const rows = [terminalRow(1, 'user', 'What changed here?', checkout), terminalRow(2, 'assistant', PANEL_REPLY, checkout)];
  const scene = (held.scene = await startRemoteScene({
    scratch: join(opts.root, 'scene'),
    aUserData: opts.aUserData,
    b: { env: { HOME: home }, prepare: ({ claudeConfigDir }) => void seedTranscript(claudeConfigDir, checkout, PANEL_TERMINAL.engine, rows) }, // B's index keeps its record from here
  }));
  scene.sminos.laneA(PROJECT, { engine: PANEL_TERMINAL.engine, title: PANEL_TERMINAL.title, cwd: checkout, owners: [scene.member], launch: PANEL_TERMINAL.launch, main: rows, agents: {}, subagents: [] });
  const openLog = join(opts.root, 'opened-on-a');
  const launch = async (direct: boolean) => {
    const a = (held.a = await launchMaws({ userData: opts.aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept', MAWS_E2E_OPEN_LOG: openLog } }));
    keepMainLines(a);
    return a.page;
  };
  const page = await launch(false);
  const { b } = scene;
  const said = () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`;
  await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B comes up over the relay\n${mainSaid(page)}` }).toBe('up');
  await expect
    .poll(async () => (await rowsOf(page)).find((row) => row.machine === b.ref && row.session === PANEL_TERMINAL.engine) ?? null, { timeout: 60_000, message: 'B’s terminal session is a row of A’s' })
    .toMatchObject({ lane: 'A' });
  await expandMachine(page, b.ref);
  const row = sessionRow(page, addressOf(b.ref, PANEL_TERMINAL.engine));
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await quoting(expect(chatText(page, PANEL_REPLY).first(), 'the terminal session’s transcript in A’s pane').toBeVisible({ timeout: 60_000 }), said);
  return { page, checkout, said, scene, launch, openLog, home };
}

test('the right sidebar of B’s terminal session: its folder, branch, files and changes from B, live, and a file read and saved there', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-la-panel-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-la-panel-'));
  const held: Held = { scene: null, a: null };
  try {
    const { page, checkout, said, scene, launch, openLog, home } = await terminalPanel({ root, aUserData }, held);
    const { b } = scene;
    const engine = PANEL_TERMINAL.engine;
    const first = 'Check the changes in the notes';
    const addition = ' and the checklist';
    const draft = first + addition;
    const shots = join(REPO_ROOT, 'test-results', 'rw10-g9');
    const kept = async (at: Page) => JSON.stringify(await invoke(at, 'session.drafts.get', { appSessionId: engine }, b.ref).catch(() => null));
    const picture = async (at: Page, name: string, theme: 'dark' | 'light') => {
      await invoke(at, 'settings.set', { theme });
      await expect(at.locator('html')).toHaveAttribute('data-theme', theme);
      await at.screenshot({ path: join(shots, `${name}-${theme}.png`) });
    };
    const files = surface(page, 'files');
    const treeRow = (path: string) => files.locator(`[role="treeitem"][data-kind][data-path="${path}"]`);

    await test.step('the Environment card: the session’s folder on B and its branch', async () => {
      const card = await unfoldSessionCard(page, 'Environment');
      await quoting(expect(card.getByTestId('card-folder'), 'the card of the record B gave').toHaveText(checkout, { timeout: 60_000 }), said);
      await quoting(expect(cardHeading(card), 'the branch, read on B, in the heading too').toHaveText(`${B_NAME} · trunk`, { timeout: 60_000 }), said);
    });

    await test.step('RW10 G9: the terminal’s branch and @ files over the relay; keep the draft across a cut', async () => {
      const location = main(page).getByRole('button', { name: `Location ${checkout}` });
      await quoting(expect(location).toContainText('trunk', { timeout: 30_000 }), said);
      await composerOf(page).click();
      const started = Date.now();
      await page.keyboard.type('@kept');
      const file = page.getByRole('option', { name: 'kept.txt', exact: true });
      await quoting(expect(file).toBeVisible({ timeout: 30_000 }), said);
      console.log(`[rw10-g9] relay: @kept to choice, ms ${Date.now() - started}`);
      for (const theme of ['dark', 'light'] as const) await picture(page, 'mention', theme);
      await file.click();
      await expect(composerOf(page)).toContainText('kept.txt');
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(first);
      await expect.poll(() => kept(page), { timeout: 30_000 }).toContain(first);
      scene.aHub.cut();
      await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 60_000 }).not.toBe('up');
      await expect(composerOf(page)).toContainText(first);
      await composerOf(page).focus();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(addition);
      await expect(composerOf(page)).toContainText(draft);
      scene.aHub.restore();
      await expect.poll(() => kept(page), { timeout: 60_000 }).toContain(draft);
    });

    await test.step('Files: B’s checkout, a file made there meanwhile, and one read and saved on B', async () => {
      await openSurface(page, 'Files');
      await quoting(expect(treeRow(checkout), 'B’s checkout').toBeVisible({ timeout: 60_000 }), said);
      await expect(async () => {
        if ((await treeRow(checkout).getAttribute('aria-expanded')) !== 'true') await treeRow(checkout).click();
        await expect(treeRow(checkout)).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
      await quoting(expect(treeRow(join(checkout, 'kept.txt'))).toBeVisible({ timeout: 60_000 }), said);
      writeFileSync(join(checkout, 'later.txt'), 'made on B\n');
      await quoting(expect(treeRow(join(checkout, 'later.txt')), 'a file made on B while the tool is open').toBeVisible({ timeout: 60_000 }), said);
      await treeRow(join(checkout, 'later.txt')).click();
      const viewer = page.locator(`[data-file-viewer][data-path="${join(checkout, 'later.txt')}"]`);
      await quoting(expect(viewer.locator('.cm-content .cm-line').first(), 'the file, read on B').toHaveText('made on B', { timeout: 60_000 }), said);
      await expect(viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 });
      await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
      await page.keyboard.type('saved from A, ');
      await viewer.locator('[data-editor-controls]').getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(() => readFileSync(join(checkout, 'later.txt'), 'utf8'), { timeout: 60_000, message: `the file on B's disk\n${said()}` }).toBe('saved from A, made on B\n');
    });

    await test.step('Source control: B’s uncommitted files', async () => {
      await openSurface(page, 'Source control');
      await quoting(expect(surface(page, 'source-control').locator('[data-scm-part="uncommitted"] [data-scm-count]'), 'kept.txt and later.txt').toHaveText('2', { timeout: 60_000 }), said);
    });

    await test.step('RW10 G9: restart on the direct route, open a file outside the folder, and open a copy here', async () => {
      await held.a!.cleanup();
      const again = await launch(true);
      await expect.poll(async () => (await machineOf(again, b.ref))?.carrier, { timeout: 60_000 }).toBe('direct');
      await mainTabById(again, `session:${addressOf(b.ref, engine)}`).click();
      await expect(composerOf(again)).toContainText(draft, { timeout: 60_000 });
      const local = Date.now();
      await b.request('session.terminalDraft.get', { session: engine });
      const direct = Date.now();
      expect(await kept(again)).toContain(draft);
      console.log(`[rw10-g9] one warm terminal draft read, ms: host socket ${direct - local}, direct from window ${Date.now() - direct}`);
      await expect.poll(() => menuEnabled(held.a!.app, 'file.open')).toBe(true);
      await menu(held.a!.app, 'file.open');
      const chooser = again.getByRole('dialog', { name: `Open a file on ${B_NAME}` });
      const choice = chooser.getByRole('button', { name: 'outside.txt', exact: true });
      await expect(choice).toBeVisible({ timeout: 60_000 });
      for (const theme of ['dark', 'light'] as const) await picture(again, 'chooser', theme);
      await choice.click();
      await chooser.getByRole('button', { name: 'Open', exact: true }).click();
      const path = join(home, 'outside.txt');
      await expect(sideColumn(again).locator(`[data-file-viewer][data-path="${path}"] .cm-content`)).toContainText('Outside the checkout on B.', { timeout: 60_000 });
      const started = Date.now();
      await invoke(again, 'remote.openCopy', { machine: b.ref, source: { appSessionId: engine, path } }, b.ref);
      const copy = readFileSync(openLog, 'utf8').split('\n').find((line) => line.endsWith('/outside.txt'));
      expect(copy).toContain(`/maws-remote-copies/${b.ref}/`);
      expect(readFileSync(copy!, 'utf8')).toBe(readFileSync(path, 'utf8'));
      console.log(`[rw10-g9] direct: outside file to local copy, ms ${Date.now() - started}`);
      rmSync(dirname(copy!), { recursive: true, force: true });
    });
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// The UX wave, U9 (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M3; #563, O-39, S-01): a session tab of
// B's keeps its pane through the link's drop, one status line above it, and the reader keeps their place (A4); a Stop
// pressed in A reaches B's engine and the turn ends (A11). A's way to B is the hub alone (the relay), so cutting its pipe
// takes the link down.
const PAST_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000d7';
const PAST_REPLY = 'The lighthouse was repainted last week.';
const PLACE_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000d5';
const PLACE_TURNS = 10; // enough of B's history for the pane to scroll
const longReply = (turn: number) => Array.from({ length: 12 }, (_, k) => `B’s reply ${turn}, paragraph ${k + 1}.`).join('\n\n');
const WHILE_DOWN_REPLY = 'B answered this while A was cut off.';
const PLACE_DRAFT = 'a draft kept while B reconnects';
const SENT_AGAIN_REPLY = 'B has it now, once.'; // RW6
const WAITED_TEXT = 'Go on once you are back.';
const WAITED_REPLY = 'B went on by itself.';
const STOP_DELTAS = ['Counting ', 'on B: 1, 2, '];
const RECONNECTING = `Reconnecting to ${B_NAME}…`;

// The first row in view of the pane's transcript and its top against the scroller's: the reader's place.
const placeIn = (page: Page) =>
  main(page)
    .locator('[data-transcript-scroller]')
    .first()
    .evaluate((scroller) => {
      const top = scroller.getBoundingClientRect().top;
      const row = Array.from(scroller.querySelectorAll<HTMLElement>('[data-row-id]')).find((r) => r.getBoundingClientRect().bottom > top + 1);
      return row === undefined ? null : { id: row.dataset.rowId!, offset: Math.round(row.getBoundingClientRect().top - top), scrollHeight: scroller.scrollHeight };
    });
// Scrolls the pane's transcript up, as a reader's wheel does, until its place holds still.
async function scrollUp(page: Page): Promise<{ id: string; offset: number; scrollHeight: number }> {
  const scroller = main(page).locator('[data-transcript-scroller]').first();
  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -1_200);
  let last = '';
  await expect.poll(async () => {
    const now = JSON.stringify(await placeIn(page));
    const still = now === last && now !== 'null';
    last = now;
    return still;
  }, { timeout: 10_000, intervals: [250] }).toBe(true);
  return JSON.parse(last) as { id: string; offset: number; scrollHeight: number };
}
// Every alert the main region shows from now on, kept as text: an outage must draw none.
async function keepAlerts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __alerts: string[] }).__alerts = seen;
    const region = document.querySelector('[data-region="main"]')!;
    const look = () => region.querySelectorAll('[role="alert"]').forEach((el) => seen.push(el.textContent ?? ''));
    new MutationObserver(look).observe(region, { subtree: true, childList: true, characterData: true });
    look();
  });
}
const alertsSeen = (page: Page) => page.evaluate(() => (window as unknown as { __alerts: string[] }).__alerts);
/** RW6: B says where its conversation stands, and A has had time to hear it: a message pressed before that can only ask. */
async function pointSaid(b: RemoteScene['b'], app: string, page: Page): Promise<void> {
  const mark = async () => (await b.request<{ conversation?: { mark: string | null } }>('session.status', { appSessionId: app })).conversation?.mark ?? null;
  await expect.poll(mark, { timeout: 30_000, message: 'B says where the conversation stands' }).not.toBeNull();
  await page.waitForTimeout(1_000);
}
const linkLine = (page: Page) => main(page).locator('[data-link-words="line"]');
const primaryOf = (page: Page) => main(page).locator('[data-submit-state]');
const toastsOf = (page: Page) => page.locator('[data-toast-viewport]');

/**
 * B's lane B session on `journal`, its first turn over and listed; A launched over the relay, the session open in A (with
 * `open: false`, left as A's listed row, no tab of it opened: the UX wave, U9, M4's acts scene). With `transcript`, B's
 * transcript has every message, as an engine's has (RW6).
 *
 * The checkout is a plain folder (no git, no `.smns`), so sminos lists the session under B's own project, its
 * `machine_project_id` (src/shared/machine/project-ids.ts), which is also the project B's registry gives the folder. A
 * machine's own project takes no row key on A, so the session's row stays under B's machine row however its listing,
 * its record and B's registry entry reach A, and in whichever order they arrive (ticket 644's filing).
 */
async function laneBOpened(opts: { root: string; aUserData: string; journal: SideJournal; first: string; firstReply: string; title: string; open?: boolean; launches?: readonly SideJournal[]; bEnv?: Record<string, string>; transcript?: true; prepare?: (paths: { claudeConfigDir: string; checkout: string }) => void; /** RW10 G2: straight to B, over a pipe a test can cut. */ direct?: boolean; search?: { terminal: PlaneRow[]; direct: boolean } }, held: Held) {
  const checkout = join(opts.root, 'b-checkout');
  const journals = join(opts.root, 'journals');
  for (const dir of [checkout, journals]) mkdirSync(dir);
  // the session's own journal, then one for each later launch on B in turn (the UX wave, U9: a fork's)
  const fixture = [opts.journal.write(journals, 'b-session'), ...(opts.launches ?? []).map((launch, i) => launch.write(journals, `b-launch-${i + 1}`))].join(',');
  const scene = (held.scene = await startRemoteScene({
    scratch: join(opts.root, 'scene'),
    aUserData: opts.aUserData,
    directPipe: opts.direct ?? opts.search?.direct, ended: opts.search ? PAST_SESSION : undefined,
    b: {
      root: '/tmp', // the replay writes the session's transcript only into a config home that is its own real path
      env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, DISABLE_AUTOUPDATER: '1', ...opts.bEnv },
      prepare: ({ claudeConfigDir }) => {
        if (opts.search) {
          seedTranscript(claudeConfigDir, checkout, PANEL_TERMINAL.engine, opts.search.terminal);
          seedTranscript(claudeConfigDir, checkout, PAST_SESSION,
            [terminalRow(1, 'user', 'Read the logbook.', checkout), terminalRow(2, 'assistant', PAST_REPLY, checkout)].map(row => ({ ...row, sessionId: PAST_SESSION })));
        }
        writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
        writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        opts.prepare?.({ claudeConfigDir, checkout });
      },
    },
  }));
  const { b } = scene;
  await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
  const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
  const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
  await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
  if (opts.transcript) held.transcript = goOnWithTranscript({ userData: b.userData, configHome: b.claudeConfigDir, directory: checkout, app, sessionId: opts.journal.sessionId });
  type Status = { process: string; turn: unknown; engineSessionId: string | null };
  const status = () => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
  const turnOver = async () => {
    const s = await status();
    return s !== null && s.process === 'ready' && s.turn === null;
  };
  const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: opts.first, display: opts.first }, options: {} });
  expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
  await expect.poll(turnOver, { timeout: 60_000, message: `B's session ends its first turn\n${b.log().slice(-4000)}` }).toBe(true);
  /** One more turn of B's own, written over its machine.sock as its own app's composer would. */
  const sendOnB = (content: string) => b.request('session.send', { appSessionId: app, content });
  const engine = (await status())?.engineSessionId ?? opts.journal.sessionId;
  const a = (held.a = await launchMaws({ userData: opts.aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(opts.direct ?? opts.search?.direct ?? false), MAWS_MACHINE_NAME: 'A' } }));
  keepMainLines(a);
  const { page } = a;
  await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B comes up\n${mainSaid(page)}` }).toBe('up');
  const bProject = machineProjectId((await scene.org.chain()).org, B_NAME);
  await scene.sminos.list({ engine, app, owners: [scene.member], project: bProject, title: opts.title, cwd: checkout });
  await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === app), { timeout: 60_000, message: `B's session is a row of A's\n${mainSaid(page)}` }).toBe(true);
  await expandMachine(page, b.ref);
  const row = sessionRow(page, addressOf(b.ref, app));
  await expect(row, `B's row in A's sidebar\n${mainSaid(page)}`).toBeVisible({ timeout: 30_000 });
  if (opts.open !== false) {
    await row.click();
    await quoting(expect(chatText(page, opts.firstReply).first(), 'B’s history in A’s pane').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
  }
  return { scene, b, page, electron: a.app, turnOver, sendOnB, app, bProject, checkout };
}

// RW10 G7 (docs/doperpowers/specs/2026-12-30-rw10-g7-message-fate-design.md, "In MAWS"): what became of the messages B's
// sessions sent, as B's sminos publishes it (`fates/<engine session>.json`, written here as its courier writes it), at
// their rows in A: of a session MAWS runs on B and of one a terminal there holds, live, forward and back, over the relay;
// then A started again, its link direct, shows the same and goes on following.
const FATE_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000e7';
const FATE_TERMINAL = { engine: 'b0c0d0e0-0000-4000-8000-0000000000f7', title: 'B’s terminal session that wrote', launch: 'L-terminal-fates' };
const FATE_PLANNER = '7a000001-0000-4000-8000-0000000000a7';
test('RW10 G7: what became of the messages B’s sessions sent, at their rows in A, live over both routes, and the same after A starts again', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-fates-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-fates-'));
  const held: Held = { scene: null, a: null };
  const ask = { to: '@planner', message: 'The plans are ready.' };
  const result = (n: number) => `recorded 0c0f3f0e:${n} in atlas\nplanner: recorded (on mini)`;
  try {
    const journal = new SideJournal(FATE_SESSION, join(root, 'b-checkout'));
    const prompt = journal.prompt();
    journal.permission(prompt, 'MessageAgent', ask, result(11), { asked: false });
    journal.reply(prompt, 'I told the planner.');
    journal.completed(prompt);
    let rows: PlaneRow[] = [];
    const { scene, b, page: first, app, bProject, checkout } = await laneBOpened({
      root, aUserData, journal, first: 'Tell the planner.', firstReply: 'I told the planner.', title: 'B’s session that wrote', transcript: true,
      prepare: (paths) => {
        const [asked, called, answered, said] = [terminalRow(1, 'user', 'Tell the planner too.', paths.checkout), terminalRow(2, 'assistant', '', paths.checkout), terminalRow(3, 'user', '', paths.checkout), terminalRow(4, 'assistant', 'The planner knows.', paths.checkout)]
          .map((row) => ({ ...(row as PlaneRow & { message: Record<string, unknown> }), sessionId: FATE_TERMINAL.engine }));
        called!.message = { ...called!.message, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'toolu_f7_terminal', name: 'MessageAgent', input: ask }] };
        answered!.message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_f7_terminal', content: result(12), is_error: false }] };
        rows = [asked!, called!, answered!, said!];
        seedTranscript(paths.claudeConfigDir, paths.checkout, FATE_TERMINAL.engine, rows); // B's index keeps its record from here
      },
    }, held);
    scene.sminos.laneA(bProject, { engine: FATE_TERMINAL.engine, title: FATE_TERMINAL.title, cwd: checkout, owners: [scene.member], launch: FATE_TERMINAL.launch, main: rows, agents: {}, subagents: [] });
    /** The listing of the messages `engine` sent, rewritten whole by a rename. */
    const publish = (engine: string, n: number, fate: { step: string; why?: string; machine?: string }) => {
      const dir = join(b.sminosHome, 'fates');
      mkdirSync(dir, { recursive: true });
      const at = new Date().toISOString();
      const messages = [{ id: `f7:${n}`, project: 'atlas', ref: `0c0f3f0e:${n}`, at, to: [{ n: 0, session: FATE_PLANNER, alias: 'planner', at, ...fate }] }];
      writeFileSync(join(dir, `.${engine}.new`), JSON.stringify({ v: 1, session: engine, messages }), { mode: 0o600 });
      renameSync(join(dir, `.${engine}.new`), join(dir, `${engine}.json`));
    };
    const show = async (page: Page, session: string, reply: string) => {
      await sessionRow(page, addressOf(b.ref, session)).click();
      await quoting(expect(chatText(page, reply).first()).toBeVisible({ timeout: 60_000 }), () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`);
    };
    const saysAt = async (page: Page, words: string | null) => {
      const sent = main(page).locator('.transcript-peer[data-peer="outbound"]').filter({ visible: true });
      await expect(async () => {
        if ((await sent.count()) === 0) await main(page).getByRole('button', { name: FINISHED_TURN_LINE }).filter({ visible: true }).first().click(); // the turn's work, folded
        await expect(sent).toHaveCount(1, { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const state = sent.locator('.transcript-peer-state');
      await quoting(words === null ? expect(state).toHaveCount(0, { timeout: 30_000 }) : expect(state).toHaveText(words, { timeout: 30_000 }), () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`);
    };

    await test.step('over the relay, a session MAWS runs on B: what the tool said, then each step as it is published, and back', async () => {
      await saysAt(first, 'written here, on its way to mini');
      publish(FATE_SESSION, 11, { step: 'left' });
      await saysAt(first, 'on its way to mini');
      publish(FATE_SESSION, 11, { step: 'held', why: 'cwd', machine: 'mini' });
      await saysAt(first, 'held on mini');
      publish(FATE_SESSION, 11, { step: 'entered', machine: 'mini' });
      await saysAt(first, null);
      publish(FATE_SESSION, 11, { step: 'left' }); // the owner's right on mini ended
      await saysAt(first, 'on its way to mini');
    });
    await test.step('over the relay, a session a terminal on B holds: what was published before it was opened, and what is after', async () => {
      publish(FATE_TERMINAL.engine, 12, { step: 'there', machine: 'mini' });
      await quoting(expect.poll(async () => (await rowsOf(first)).some(r => r.machine === b.ref && r.session === FATE_TERMINAL.engine), { timeout: 45_000 }).toBe(true), async () => JSON.stringify(await rowsOf(first)) + b.log().slice(-1200));
      await expandMachine(first, b.ref);
      await quoting(expect(sessionRow(first, addressOf(b.ref, FATE_TERMINAL.engine))).toBeVisible({ timeout: 10_000 }), () => sidebarOf(first).innerText());
      await show(first, FATE_TERMINAL.engine, 'The planner knows.');
      await saysAt(first, 'waiting on mini');
      publish(FATE_TERMINAL.engine, 12, { step: 'undelivered', why: 'read-only', machine: 'mini' });
      await saysAt(first, 'not delivered');
    });

    await quitForRestart(held.a!.app);
    const again = (held.a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(true), MAWS_MACHINE_NAME: 'A' } }));
    keepMainLines(again);
    const { page } = again;
    await expect.poll(async () => { const link = await machineOf(page, b.ref); return link && { state: link.state, carrier: link.carrier }; }, { timeout: 60_000, message: `A's link to B comes up directly\n${mainSaid(page)}` }).toMatchObject({ state: 'up', carrier: 'direct' });
    await expandMachine(page, b.ref);
    await test.step('A started again, its link direct: both say what they said, and go on following', async () => {
      await show(page, app, 'I told the planner.');
      await saysAt(page, 'on its way to mini');
      publish(FATE_SESSION, 11, { step: 'handed', machine: 'mini' });
      await saysAt(page, 'handed over');
      await show(page, FATE_TERMINAL.engine, 'The planner knows.');
      await saysAt(page, 'not delivered');
      publish(FATE_TERMINAL.engine, 12, { step: 'there', machine: 'mini' });
      await saysAt(page, 'waiting on mini');
    });
  } finally {
    await held.a?.cleanup();
    held.transcript?.();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test('U9 A4, a session MAWS runs on B: its tab keeps its pane through the link’s drop under one status line, and the reader keeps their place, their draft and no error; a message sent while the link is down says so and goes when sent again, or once by itself where the person chose that; then a Stop pressed in A ends B’s turn', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-place-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-place-'));
  const held: Held = { scene: null, a: null };
  try {
    const journal = new SideJournal(PLACE_SESSION, join(root, 'b-checkout'));
    for (let turn = 1; turn <= PLACE_TURNS; turn += 1) journal.turn(longReply(turn));
    journal.turn(WHILE_DOWN_REPLY);
    journal.turn(SENT_AGAIN_REPLY);
    journal.turn(WAITED_REPLY);
    journal.stoppedTurn(STOP_DELTAS); // a turn that only a Stop ends
    const { scene, b, page, app, turnOver, sendOnB } = await laneBOpened({ root, aUserData, journal, first: 'Write the first long reply.', firstReply: 'B’s reply 1, paragraph 1.', title: 'B’s long session', transcript: true }, held);
    // B's history, written on B before A reads it again
    for (let turn = 2; turn <= PLACE_TURNS; turn += 1) {
      await sendOnB(`Write long reply ${turn}.`);
      await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
    }
    await quoting(expect(chatText(page, `B’s reply ${PLACE_TURNS}, paragraph 12.`).first(), 'B’s last reply in A’s pane').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));

    const place = await scrollUp(page);
    await composerOf(page).click();
    await page.keyboard.type(PLACE_DRAFT);
    const pane = await main(page).locator('[data-transcript-scroller]').first().elementHandle();
    await keepAlerts(page);

    await test.step('the link down: the line says B reconnects, over the same pane, and a reply B writes meanwhile waits', async () => {
      scene.aHub.cut();
      await quoting(expect(linkLine(page), 'the status line above the kept pane').toHaveText(RECONNECTING, { timeout: 60_000 }), () => mainSaid(page));
      await expect(main(page).locator('[data-link-words="middle"]'), 'no words in the pane’s place').toHaveCount(0);
      expect(await pane!.evaluate((node) => node.isConnected), 'the same pane, still mounted').toBe(true);
      await sendOnB('Answer while A is cut off.');
      await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
      expect((await machineOf(page, b.ref))?.state, 'A has not seen it').not.toBe('up');
    });

    await test.step('the link back: the same first row at the same place, the new reply below it, the draft, and no error drawn', async () => {
      scene.aHub.restore();
      await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 120_000, message: `A's link to B comes up again\n${mainSaid(page)}` }).toBe('up');
      await expect(linkLine(page), 'the line gone with the link up').toHaveCount(0);
      await expect.poll(async () => ((await placeIn(page))?.scrollHeight ?? 0) > place.scrollHeight, { timeout: 60_000, message: 'the reply written meanwhile joins the transcript' }).toBe(true);
      const after = (await placeIn(page))!;
      expect(after.id, 'the same first row in view').toBe(place.id);
      expect(Math.abs(after.offset - place.offset), `at the same place (${place.offset} px, then ${after.offset} px)`).toBeLessThanOrEqual(2);
      expect(await pane!.evaluate((node) => node.isConnected), 'the same pane throughout').toBe(true);
      await expect(composerOf(page), 'the draft kept').toHaveText(PLACE_DRAFT);
      expect(await alertsSeen(page), 'no error drawn in the pane').toEqual([]);
      const scroller = main(page).locator('[data-transcript-scroller]').first();
      await scroller.evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
      await expect(chatText(page, WHILE_DOWN_REPLY).first(), 'the reply below, once scrolled to').toBeVisible({ timeout: 30_000 });
    });

    await test.step('RW6: Send pressed with the link down: the words stand in their line, which says B doesn’t answer; the link back sends nothing, and Send again reaches B once', async () => {
      scene.aHub.cut();
      await quoting(expect(linkLine(page)).toHaveText(RECONNECTING, { timeout: 60_000 }), () => mainSaid(page));
      const line = main(page).getByRole('region', { name: 'Messages being sent' }).locator('[data-intent]');
      await composerOf(page).click();
      await page.keyboard.press('Enter');
      await expect(line.getByRole('status')).toHaveText(`Not sent: ${B_NAME} doesn’t answer`, { timeout: 10_000 });
      await expect(composerOf(page), 'the words in one place').toHaveText('');
      scene.aHub.restore();
      await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 120_000, message: `A's link to B comes up again\n${mainSaid(page)}` }).toBe('up');
      await expect(linkLine(page)).toHaveCount(0);
      expect(await turnOver(), 'nothing went to B by itself').toBe(true);
      await expect(line, 'and it still says so').toHaveAttribute('data-stands', 'not-sent');
      await line.getByRole('button', { name: 'Send again' }).click();
      await quoting(expect(chatText(page, SENT_AGAIN_REPLY).first(), 'B’s answer to it').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
      await expect(line, 'the line gone with the message in the conversation').toHaveCount(0, { timeout: 10_000 });
      await expect(chatText(page, PLACE_DRAFT), 'there once').toHaveCount(1);
      await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
    });

    await test.step('RW6: “Send when B is back”, pressed with the link down: the message waits on A, and with the link back it is in B’s conversation once, with nobody pressing anything', async () => {
      await pointSaid(b, app, page);
      scene.aHub.cut();
      await quoting(expect(linkLine(page)).toHaveText(RECONNECTING, { timeout: 60_000 }), () => mainSaid(page));
      const line = main(page).getByRole('region', { name: 'Messages being sent' }).locator('[data-intent]');
      await composerOf(page).click();
      await page.keyboard.type(WAITED_TEXT);
      await page.keyboard.press('Enter');
      const wait = line.getByRole('button', { name: `Send when ${B_NAME} is back` });
      await quoting(expect(wait, 'the session is A’s person’s alone, and B takes one').toBeVisible({ timeout: 30_000 }), () => mainSaid(page));
      await wait.click();
      await expect(line.getByRole('status')).toHaveText(new RegExp(`^Waits for ${B_NAME} until `), { timeout: 10_000 });
      scene.aHub.restore();
      await quoting(expect(chatText(page, WAITED_REPLY).first(), 'B’s answer to it').toBeVisible({ timeout: 120_000 }), () => mainSaid(page));
      await expect(line).toHaveCount(0, { timeout: 10_000 });
      await expect(chatText(page, WAITED_TEXT), 'there once').toHaveCount(1);
      await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
    });

    await test.step('a Stop pressed in A on B’s running turn: B’s engine is interrupted and A reads the turn’s end (A11)', async () => {
      await sendOnB('Count slowly.');
      await quoting(expect(chatText(page, 'Counting on B: 1, 2,').first(), 'the running turn’s text in A’s pane').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
      await expect(primaryOf(page), 'the composer offers Stop').toHaveText('Stop', { timeout: 30_000 });
      expect(await turnOver(), 'B’s turn runs').toBe(false);
      await primaryOf(page).click();
      await expect.poll(turnOver, { timeout: 60_000, message: `B's turn ends at the Stop\n${mainSaid(page)}` }).toBe(true);
      await expect(primaryOf(page), 'A reads the turn’s end: the composer offers Stop no more').not.toHaveText(/^Stop/, { timeout: 30_000 });
      await expect(toastsOf(page), 'and says nothing failed').not.toContainText('Not stopped');
    });

    await test.step('RW4: A’s access removed in the org: what A read of B’s session is gone, and the tab says why', async () => {
      await scene.org.revokeClient();
      await expect(main(page).locator('[data-link-words="middle"][data-link-phase="removed"]'), `the words in the pane's place\n${mainSaid(page)}`).toBeVisible({ timeout: 60_000 });
      await expect(main(page).locator('[data-transcript-scroller]')).toHaveCount(0);
      expect(await invoke(page, 'session.get', { appSessionId: app }, b.ref).then(() => 'answered', () => 'refused'), 'nor does main give any of it out').toBe('refused');
    });
  } finally {
    held.transcript?.();
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// RW10 G2 (docs/doperpowers/specs/2026-12-30-rw10-pressed-acts-report.md): a press acts on what was shown. B's session ends,
// or another launch takes its place, between A's drawing and the press and between the press and B; what a person stopped
// asks before it starts; and a message whose send starts the session is found again after either side died between the
// two. B's launches are replays, a row every 300 ms, so a start takes long enough to die in.
const PRESSED_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000e2';
const PRESSED = ['The build is green.', 'Started again for A.', 'B’s own person goes on.', 'Woken from rest.', 'After A’s end.', 'After B’s end.', 'One more.'];
for (const carrier of ['relay', 'direct'] as const) {
  test(`RW10 G2, over the ${carrier} route: Send to a session that a person stopped on B asks, and Resume & send starts it once; an act on a launch that ended touches no later one; and a send that starts it is found again after A or B died in between`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-pr-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-pr-'));
    const held: Held = { scene: null, a: null };
    try {
      const checkout = join(root, 'b-checkout');
      let launches = 0;
      const launchOf = (...replies: string[]) => {
        const journal = new SideJournal(PRESSED_SESSION, checkout, [], launches++);
        for (const reply of replies) journal.turn(reply);
        return journal;
      };
      const opened = await laneBOpened(
        { direct: carrier === 'direct', root, aUserData, journal: launchOf(PRESSED[0]!), launches: PRESSED.slice(1).map((reply) => launchOf(reply, reply)), first: 'Is the build green?', firstReply: PRESSED[0]!, title: 'B’s build', transcript: true, bEnv: { MAWS_E2E_REPLAY_ROW_MS: '300' } },
        held,
      );
      const { scene, b, app, turnOver, sendOnB } = opened;
      let { page } = opened;
      const ways = [scene.aHub, ...(scene.aDirect === null ? [] : [scene.aDirect])];
      const said = () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`;
      type Status = { process: string; launchId: string; engineSessionId: string; model: { requested: string | null } };
      const status = () => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
      const runs = async () => (await status())?.process === 'ready';
      /** No process of it: its host keeps the row of one that ended, and a host started again has none. */
      const rests = async () => { const s = await status(); return s === null || s.process === 'exited'; };
      /** `stop`: a person's. `archive` ends its process and marks nothing, as MAWS's own release of an idle one does. */
      const ends = async (reason: 'stop' | 'archive' = 'stop') => {
        await pointSaid(b, app, page);
        await b.request('session.stop', { appSessionId: app, reason });
        await expect.poll(runs, { timeout: 30_000 }).toBe(false);
      };
      const written = async () => JSON.stringify((await b.request<{ events: SessionEvent[] }>('session.events', { appSessionId: app, afterSeq: null, limit: null })).events.filter((event) => event.kind === 'user.message'));
      const times = async (text: string) => (await written()).split(JSON.stringify(text).slice(1, -1)).length - 1;
      const line = () => main(page).getByRole('region', { name: 'Messages being sent' }).locator('[data-intent]');
      const press = async (text: string) => {
        await composerOf(page).click();
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
        return Date.now();
      };
      const isUp = async () => quoting(expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 120_000 }).toBe('up'), said);
      const shots = join(REPO_ROOT, 'test-results', 'rw10-g2');
      mkdirSync(shots, { recursive: true });
      const picture = async (name: string) => {
        if (carrier === 'direct') return; // once is enough
        for (const theme of ['dark', 'light'] as const) {
          await invoke(page, 'settings.set', { theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.waitForTimeout(300);
          await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
        }
      };
      const took: Record<string, number> = {};

      await test.step('a person stopped it on B: Send starts nothing and asks; Resume & send starts it, the words there once', async () => {
        await ends();
        const text = 'Start again, please.';
        await press(text);
        await quoting(expect(line().getByRole('status')).toHaveText(`Not sent: the session was stopped on ${B_NAME}`, { timeout: 15_000 }), said);
        await expect(line().getByRole('button')).toHaveText(['Resume & send', 'Edit']);
        await expect(composerOf(page), 'the words in one place').toHaveText('');
        await picture('stopped');
        await page.waitForTimeout(2_000);
        expect(await runs(), 'nothing started').toBe(false);
        const from = Date.now();
        await line().getByRole('button', { name: 'Resume & send' }).click();
        await quoting(expect(chatText(page, PRESSED[1]!).first()).toBeVisible({ timeout: 60_000 }), said);
        took.resumeAndSend = Date.now() - from;
        await expect(line()).toHaveCount(0, { timeout: 10_000 });
        await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
        expect(await times(text)).toBe(1);
      });

      await test.step('what was pressed with the link down is refused within 5 s, and reaches no later launch', async () => {
        const before = (await status())!;
        const shown = { launch: before.launchId, conversation: before.engineSessionId };
        for (const way of ways) way.cut();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 60_000 }).not.toBe('up');
        // An answer doesn't even wait for a new channel. Check it before restoring the way.
        const answer = await page.evaluate(({ appSessionId, machine, shown }) => window.maws.invoke('maws.ask.answer',
          { appSessionId, askId: 'toolu_of_before', answers: [] } as never, { machine, shown } as never), { appSessionId: app, machine: b.ref, shown });
        expect(answer).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: `Not sent: ${B_NAME} doesn’t answer` } });
        const acts: Array<[string, Record<string, unknown>, string]> = [
          ['session.stopTask', { taskId: 'task-of-before' }, 'stopped'],
          ['session.setModel', { model: 'haiku' }, 'changed'],
          ['session.queue.setPaused', { paused: true }, 'changed'],
        ];
        const pressed = page.evaluate(
          ([all, target]) => Promise.all(all.map(async ([name, input]) => [name, await window.maws.invoke(name as never, input as never, target as never)] as const)),
          [acts.map(([name, input]) => [name, { appSessionId: app, ...input }] as const), { machine: b.ref, shown }] as const,
        );
        await ends();
        await b.request('session.acquire', { appSessionId: app, reason: 'send' });
        await expect.poll(runs, { timeout: 60_000 }).toBe(true);
        const after = (await status())!;
        expect(after.launchId).not.toBe(before.launchId);
        // nothing waits for the way back: each has said so before there is one
        const answers = await pressed;
        for (const [n, [name, , done]] of acts.entries()) expect(answers[n]![1], `${name}\n${said()}`).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: `Not ${done}: ${B_NAME} doesn’t answer`, issues: { refusal: 'offline' } } });
        for (const way of ways) way.restore();
        await isUp();
        expect(await status(), 'and nothing of the later launch moved').toMatchObject({ launchId: after.launchId, model: after.model, queue: { length: 0, paused: false } } as Record<string, unknown>);
        await sendOnB('And I go on here.');
        await quoting(expect(chatText(page, PRESSED[2]!).first()).toBeVisible({ timeout: 60_000 }), said);
        await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
      });

      await test.step('nobody stopped it, and it rests: Send starts it, in one go', async () => {
        await ends('archive');
        const from = await press('Wake up.');
        await quoting(expect(chatText(page, PRESSED[3]!).first()).toBeVisible({ timeout: 60_000 }), said);
        took.wakingSend = Date.now() - from;
        await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
        expect(await times('Wake up.')).toBe(1);
      });

      /** The words are in the conversation once, or in their line, which says so: never in both and never in neither. */
      const found = async (text: string) => {
        await quoting(expect.poll(async () => ((await times(text)) === 1 ? 'arrived' : (await line().filter({ hasText: text }).getAttribute('data-stands', { timeout: 500 }).catch(() => null))), { timeout: 120_000 }).toMatch(/^(arrived|not-sent|unknown)$/), said);
        if ((await times(text)) === 1) await quoting(expect(line().filter({ hasText: text })).toHaveCount(0, { timeout: 60_000 }), said);
        await page.waitForTimeout(3_000);
        const count = await times(text);
        expect([0, 1], 'once, or not at all').toContain(count);
        const stands = await line().filter({ hasText: text }).getAttribute('data-stands', { timeout: 500 }).catch(() => null);
        expect([count, stands]).toEqual(count === 1 ? [1, null] : [0, expect.stringMatching(/not-sent|unknown/)]);
        console.log(`[rw10-g2] ${carrier}: ${text} ${count === 1 ? 'arrived' : `is in its line (${stands}: ${await line().filter({ hasText: text }).getByRole('status').innerText()})`}`);
      };

      await test.step('B’s MAWS dies while it starts the session: A asks it again, and says what became of the words', async () => {
        await ends('archive');
        await press('Before B dies.');
        await expect.poll(rests, { timeout: 30_000, intervals: [50], message: 'B starts it' }).toBe(false);
        await b.restart({ ended: true });
        await isUp();
        await found('Before B dies.');
        await expect.poll(async () => (await rests()) || (await turnOver()), { timeout: 60_000 }).toBe(true);
      });

      await test.step('A dies while B starts the session for its message: the next run knows what became of it', async () => {
        if (!(await rests())) await ends('archive');
        await press('Before A dies.');
        await expect.poll(rests, { timeout: 30_000, intervals: [50], message: 'B starts it' }).toBe(false);
        held.a!.app.process().kill('SIGKILL');
        await held.a!.cleanup().catch(() => {});
        const next = (held.a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(carrier === 'direct'), MAWS_MACHINE_NAME: 'A' } }));
        keepMainLines(next);
        page = next.page;
        await isUp();
        await found('Before A dies.');
      });
      console.log(`[rw10-g2] ${carrier}, ms: ${JSON.stringify(took)}`);
    } finally {
      held.transcript?.();
      await held.a?.cleanup();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, Acceptance 3): B's key is replaced while a chat of
// MAWS's runs there, a shell of it is open and a session of a terminal is listed. Begun and ended, also over B's restart and a
// cut of A's way: nothing of it is seen. Begun again and approved: A's link goes once and comes back by itself, to the same
// running turn and the same shell.
const REKEY_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000da';
for (const direct of [false, true]) {
  test(`B with a new key while it is used, ${direct ? 'straight to it' : 'through the hub'}: an attempt that ends is never noticed, one approved takes A’s link once, and the running turn, the shell and a terminal’s session go on`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-rekey-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-rekey-'));
    const held: Held = { scene: null, a: null };
    try {
      const journal = new SideJournal(REKEY_SESSION, join(root, 'b-checkout'));
      journal.turn('Ready for a new key.');
      journal.stoppedTurn(STOP_DELTAS); // a turn that only a Stop ends
      const { scene, b, page, turnOver, sendOnB } = await laneBOpened({ root, aUserData, journal, first: 'Get ready.', firstReply: 'Ready for a new key.', title: 'B’s session over a new key', transcript: true, direct }, held);
      const said = () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-4000)}`;
      const rows = [terminalRow(1, 'user', 'What changed here?', root), terminalRow(2, 'assistant', PANEL_REPLY, root)];
      scene.sminos.laneA(PROJECT, { engine: PANEL_TERMINAL.engine, title: PANEL_TERMINAL.title, cwd: root, owners: [scene.member], launch: PANEL_TERMINAL.launch, main: rows, agents: {}, subagents: [] });
      const linkState = async () => (await machineOf(page, b.ref))?.state ?? null;
      const keyOnB = async () => (JSON.parse((await b.cli(['endpoint', 'keys', '--json'])).stdout) as { keyId: string; attempt?: { keyId: string } });
      const enter = (code: string) => b.cli(['enroll', '--replace', '--json'], `${code}\n`);

      await openSurface(page, 'Terminal');
      const terminal = await shownTerminal(page);
      const typed = async (mark: string) => {
        await typeInTerminal(page, terminal, `echo ${mark}-$$-`);
        let pid = '';
        await quoting(expect.poll(async () => (pid = new RegExp(`${mark}-(\\d+)-`).exec((await terminalRows(page, terminal)).join(''))?.[1] ?? ''), { timeout: 60_000, message: `the shell answers ${mark}` }).not.toBe(''), () => terminalSaid(page, terminal));
        return pid;
      };
      await expect.poll(async () => (await terminalRows(page, terminal)).some((row) => row.trim() !== ''), { timeout: 60_000 }).toBe(true);
      const shell = await typed('first');
      await sendOnB('Count slowly.');
      await quoting(expect(chatText(page, 'Counting on B: 1, 2,').first(), 'the running turn').toBeVisible({ timeout: 60_000 }), said);
      const before = (await keyOnB()).keyId;

      // each time A's link to B wasn't up, as A's window hears of it
      await page.evaluate((ref) => {
        const seen: string[] = ((window as unknown as { __links: string[] }).__links = []);
        let last = 'up';
        const look = async () => {
          const answer = (await window.maws.invoke('machines.list' as never, undefined as never)) as { ok: boolean; value?: { machines: { ref: string; state: string }[] } };
          const now = answer.value?.machines.find((m) => m.ref === ref)?.state ?? 'gone';
          if (now !== last && last === 'up') seen.push(now);
          last = now;
          setTimeout(() => void look(), 25);
        };
        void look();
      }, b.ref);
      const drops = () => page.evaluate(() => (window as unknown as { __links: string[] }).__links.length);
      // each time it was lost, one that came back before the window was told of it among them
      const losses = () => (mainLines.get(page) ?? []).filter((line) => line.includes(b.ref) && line.includes('channel was lost')).length;
      await keepAlerts(page);

      await test.step('begun, and ended after its key was there to compare: nothing is seen of it', async () => {
        const attempt = await scene.org.replace(B_NAME, enter);
        expect(attempt.ran.status, `${attempt.ran.stdout}${attempt.ran.stderr}`).toBe(4);
        expect(await keyOnB()).toMatchObject({ keyId: before, attempt: { keyId: expect.any(String) } });
        await page.waitForTimeout(5_000);
        expect(await attempt.end()).toBe('ended');
        await expect.poll(async () => 'attempt' in (await keyOnB()), { timeout: 30_000, message: `B is told\n${said()}` }).toBe(false);
        expect((await keyOnB()).keyId).toBe(before);
        expect(await typed('ended'), 'the same shell').toBe(shell);
        expect(await turnOver(), 'the turn runs').toBe(false);
        expect([losses(), await drops()], 'A’s link stood throughout').toEqual([0, 0]);
      });

      await test.step('B started again and A’s way cut with an attempt under way: B is the machine it was, and the attempt still ends', async () => {
        const attempt = await scene.org.replace(B_NAME, enter);
        await b.restart({ between: () => (direct ? undefined : scene.aHub.cut()) });
        if (!direct) scene.aHub.restore();
        expect(await keyOnB()).toMatchObject({ keyId: before, attempt: { keyId: expect.any(String) } });
        await expect.poll(linkState, { timeout: 120_000, message: `A's link again\n${said()}` }).toBe('up');
        expect(await attempt.end()).toBe('ended');
        await expect.poll(async () => 'attempt' in (await keyOnB()), { timeout: 30_000 }).toBe(false);
        expect(await typed('restarted')).toBe(shell);
        expect(await turnOver(), 'the turn runs').toBe(false);
      });

      await test.step('approved: A’s link goes once and comes back by itself, under B’s new key', async () => {
        const attempt = await scene.org.replace(B_NAME, enter);
        const next = (await keyOnB()).attempt!.keyId;
        const [from, seen, at] = [losses(), await drops(), Date.now()];
        const follow = scene.sminos.follows();
        await attempt.list();
        await expect.poll(async () => (await keyOnB()).keyId, { timeout: 60_000, message: `B changes over\n${said()}` }).toBe(next);
        await expect.poll(losses, { timeout: 60_000, message: `A's link ends with the old key\n${said()}` }).toBeGreaterThan(from);
        await expect.poll(linkState, { timeout: 120_000, message: `A's link under the new key\n${said()}` }).toBe('up');
        test.info().annotations.push({ type: 'back after', description: `${Date.now() - at} ms from the approval` });
        await page.waitForTimeout(5_000);
        expect(losses() - from, 'once').toBe(1);
        expect((await drops()) - seen, 'and at most once in what the window shows').toBeLessThanOrEqual(1);
        await follow(); // sminos, on the socket B opened under its new key
        expect(await typed('rekeyed'), 'the same shell').toBe(shell);
        await quoting(expect(chatText(page, 'Counting on B: 1, 2,').first()).toBeVisible({ timeout: 60_000 }), said);
        expect(await turnOver(), 'the turn runs').toBe(false);
        await expect(primaryOf(page)).toHaveText('Stop', { timeout: 30_000 });
        await primaryOf(page).click();
        await expect.poll(turnOver, { timeout: 60_000, message: `the Stop reaches B\n${said()}` }).toBe(true);
        expect(await alertsSeen(page), 'no error drawn in the pane').toEqual([]);
      });

      await test.step('a terminal’s session on B opens in A as before', async () => {
        await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === PANEL_TERMINAL.engine), { timeout: 60_000, message: said() }).toBe(true);
        const row = sessionRow(page, addressOf(b.ref, PANEL_TERMINAL.engine));
        await expect(row).toBeVisible({ timeout: 30_000 });
        await row.click();
        await quoting(expect(chatText(page, PANEL_REPLY).first(), 'its transcript').toBeVisible({ timeout: 60_000 }), said);
      });
    } finally {
      held.transcript?.();
      await held.a?.cleanup();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('RW10 G2: to a B that checks what was pressed, an app from before says to update, starts nothing that a person stopped, and keeps the person’s words', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-pb-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-pb-'));
  const held: Held = { scene: null, a: null };
  try {
    const journal = new SideJournal(PRESSED_SESSION, join(root, 'b-checkout'));
    journal.turn(PRESSED[0]!);
    // B lists nothing of it, so A asks as an older app does; B's services are today's
    const { b, page, app } = await laneBOpened(
      { root, aUserData, journal, first: 'Is the build green?', firstReply: PRESSED[0]!, title: 'B’s build', transcript: true, bEnv: { MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.pressed-wakes' } },
      held,
    );
    await pointSaid(b, app, page);
    await b.request('session.stop', { appSessionId: app, reason: 'stop' });
    await composerOf(page).click();
    await page.keyboard.type('Start again, please.');
    await page.keyboard.press('Enter');
    const line = main(page).getByRole('region', { name: 'Messages being sent' }).locator('[data-intent]');
    await quoting(expect(line.getByRole('status')).toHaveText(/^Not sent: Update MAWS on this Mac to start this session from here/, { timeout: 30_000 }), () => mainSaid(page));
    await expect(line).toContainText('Start again, please.');
    await page.waitForTimeout(2_000);
    expect((await b.request<{ process: string }>('session.status', { appSessionId: app }).catch(() => null))?.process ?? 'exited').toBe('exited');
    await line.getByRole('button', { name: 'Edit' }).click();
    await expect(composerOf(page), 'and Edit gives them back').toContainText('Start again, please.');
  } finally {
    held.transcript?.();
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, Acceptance 7): the org drops B, which A has a chat, a
// terminal, a file with unsaved edits, a waiting message and an unsent one of: once with A there, cut off from it as it happens,
// and once with A not running. What A keeps of B goes, the person's words stay as text and go nowhere, and B enrolled again
// starts from nothing.
const DROPPED_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000db';
/** The tabs of machine `ref` in A's layout on its disk, by their kinds and files, and the unsaved file's. */
function tabsOn(userData: string, ref: string): string[] {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value !== 'object' || value === null) return;
    const { kind, appSessionId, machine, path, pinned } = value as Record<string, unknown>;
    if (typeof kind === 'string' && pinned !== undefined && (machine === ref || String(appSessionId).startsWith(`${ref}/`))) found.push(kind === 'file' ? `file ${String(path)}` : kind);
    for (const [key, one] of Object.entries(value)) if (key !== 'closedTabs') walk(one);
  };
  walk(JSON.parse(readFileSync(join(userData, 'layout.json'), 'utf8')));
  return [...new Set(found)].sort();
}
for (const away of [false, true]) {
  test(`B dropped from the org ${away ? 'while A isn’t running' : 'while A is cut off from it'}: its tabs, copies and waiting message go from A, ${away ? 'and nothing of it comes back' : 'the person’s unsent words and unsaved file stay'}, and B enrolled again is there with nothing from before`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-drop-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-drop-'));
    const held: Held = { scene: null, a: null };
    try {
      const checkout = join(root, 'b-checkout');
      const journal = new SideJournal(DROPPED_SESSION, checkout);
      journal.turn('Ready to go.');
      const { scene, b, page: first, app } = await laneBOpened({ root, aUserData, journal, first: 'Get ready.', firstReply: 'Ready to go.', title: 'B’s session before it goes', transcript: true }, held);
      const sent = async () => (await writtenOnB(b, app)).filter((frame) => frame.type === 'user');
      const before = await sent();
      expect(before).toHaveLength(1);
      expect(JSON.stringify(before[0]!.message?.content)).toContain('Get ready.');
      const chat = addressOf(b.ref, app);
      let page = first;
      const said = () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`;
      const file = join(checkout, 'notes.txt');
      writeFileSync(file, 'as it is on B\n');
      const line = () => main(page).getByRole('region', { name: 'Messages being sent' }).locator('[data-intent]');

      await test.step('what A has of B: a terminal, a file and a kept copy; cut off, a message that waits', async () => {
        await openSurface(page, 'Files');
        const files = surface(page, 'files');
        const row = (path: string) => files.locator(`[role="treeitem"][data-kind][data-path="${path}"]`);
        await quoting(expect(async () => {
          if ((await row(checkout).getAttribute('aria-expanded', { timeout: 2_000 })) !== 'true') await row(checkout).click();
          await expect(row(file)).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 60_000 }), said);
        await row(file).click();
        const viewer = page.locator(`[data-file-viewer][data-path="${file}"]`);
        await quoting(expect(viewer.locator('.cm-content .cm-line').first()).toHaveText('as it is on B', { timeout: 60_000 }), said);
        await expect(viewer).toHaveAttribute('data-editable', 'true', { timeout: 60_000 });
        await openSurface(page, 'Terminal');
        const terminal = await shownTerminal(page);
        await expect.poll(async () => (await terminalRows(page, terminal)).some((text) => text.trim() !== ''), { timeout: 60_000 }).toBe(true);
        await expect.poll(() => keptIn(aUserData).map(({ kind }) => kind), { timeout: 60_000, message: `a copy is kept\n${said()}` }).toEqual(['copy']);
        await pointSaid(b, app, page);
        scene.aHub.cut();
        await quoting(expect(linkLine(page)).toHaveText(RECONNECTING, { timeout: 60_000 }), said);
        await composerOf(page).click();
        await page.keyboard.type('Say this once you are back.');
        await page.keyboard.press('Enter');
        const wait = line().getByRole('button', { name: `Send when ${B_NAME} is back` });
        await quoting(expect(wait).toBeVisible({ timeout: 30_000 }), said);
        await wait.click();
        await expect(line().getByRole('status')).toHaveText(new RegExp(`^Waits for ${B_NAME} until `), { timeout: 10_000 });
        await expect.poll(() => tabsOn(aUserData, b.ref), { timeout: 30_000 }).toEqual(['session']);
        await expect.poll(() => readFileSync(join(aUserData, 'layout.json'), 'utf8').includes(JSON.stringify(file)), { timeout: 30_000, message: 'the file beside the chat' }).toBe(true);
        expect(keptIn(aUserData).map(({ kind }) => kind).sort()).toEqual(['copy', 'message']);
      });

      if (away) {
        await held.a!.cleanup();
        await scene.org.drop(b.ref);
        await scene.orgMoved();
        scene.aHub.restore();
        const a = (held.a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
        keepMainLines(a);
        page = a.page;
      } else {
        await composerOf(page).click();
        await page.keyboard.type('And this I had not sent.');
        await sideTab(page, /notes\.txt/).click();
        const viewer = page.locator(`[data-file-viewer][data-path="${file}"]:visible`).first();
        await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
        await page.keyboard.type('mine, ');
        await expect(viewer).toHaveAttribute('data-dirty', 'true');
        await page.waitForTimeout(1_000); // the draft's debounce
        await scene.org.drop(b.ref);
        await scene.orgMoved();
        scene.aHub.restore();
      }

      await test.step('A hears that B is gone: what it kept of it is off its disk, and its rows are gone', async () => {
        await expect.poll(() => keptIn(aUserData), { timeout: 120_000, message: `the copy and the waiting message\n${said()}` }).toEqual([]);
        await expect.poll(async () => (await machineOf(page, b.ref)) ?? null, { timeout: 60_000, message: said() }).toBeNull();
        await expect.poll(async () => (await rowsOf(page)).filter((row) => row.machine === b.ref), { timeout: 60_000 }).toEqual([]);
        await expect.poll(() => tabsOn(aUserData, b.ref), { timeout: 60_000, message: said() }).toEqual(away ? [] : [`file ${file}`, 'session']);
        // an app that hears it as it starts has said so before its lines are kept here
        if (!away) await expect.poll(() => mainSaid(page), { timeout: 10_000 }).toMatch(/the messages sent: .+ was removed/);
      });

      if (!away) {
        await test.step('and what the person wrote is there to read: the unsent words where the chat was, the edit in its file', async () => {
          const pane = main(page);
          if (!(await pane.locator('[data-left-words]').first().isVisible().catch(() => false))) await mainTabs(page).locator(`[role="tab"][data-tab-id="session:${chat}"]`).click();
          await quoting(expect(pane.locator('[data-left-words]')).toHaveText(['And this I had not sent.'], { timeout: 30_000 }), said);
          await expect(pane.getByText(`${B_NAME} is no longer one of your machines`)).toBeVisible();
          expect(readFileSync(file, 'utf8'), 'nothing was saved by itself').toBe('as it is on B\n');
        });
      }

      await test.step('B enrolled again, without --replace: a machine of A’s again, to which nothing of before goes', async () => {
        await expect.poll(async () => (JSON.parse((await b.cli(['endpoint', 'keys', '--json'])).stdout) as { enrollment: string }).enrollment, { timeout: 60_000, message: said() }).toBe('none');
        await scene.org.enroll(B_NAME, (code) => b.cli(['enroll', '--name', B_NAME, '--wait', '60', '--json'], `${code}\n`));
        await scene.orgMoved();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 120_000, message: said() }).toBe('up');
        await page.waitForTimeout(5_000);
        // A stray send could already have finished. Compare what B actually wrote to its engine.
        expect(await sent(), 'only the original message reached B’s engine').toEqual(before);
        expect(keptIn(aUserData).filter(({ kind }) => kind === 'message')).toEqual([]);
        expect(readFileSync(file, 'utf8')).toBe('as it is on B\n');
      });
    } finally {
      held.transcript?.();
      await held.a?.cleanup();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// RW5's saved copy (docs/doperpowers/specs/2026-12-29-rw5-saved-report.md): A quits with B's session open and the reader
// scrolled up, and starts again with no way to B. What only the whole path shows: the window's last hand-over as it goes and
// main's write at the quit; the copy drawn from the encrypted file in the restored tab, where the reader was; and B's own
// transcript taking its place, every frame of it.
const SAVED_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000d9';
const SAVED_TURNS = 8;
const SAVED_FILE = 'SECRET-on-B-7f3a';
const SAVED_LAST = `The settings are read.\n\n\`\`\`\n${SAVED_FILE}\nsecond line\n\`\`\`\n\nThat is all of them.`;
/** What of A's profile is kept of other machines' sessions: the headers, which stand unencrypted. */
function keptIn(userData: string): { kind: string }[] {
  const dir = join(userData, 'kept');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const [head] = readFileSync(join(dir, name)).toString('latin1').split('\n');
    return head!.startsWith('{') ? [JSON.parse(head!) as { kind: string }] : [];
  });
}
/** Every frame the main region draws from now on, as its transcript's first row in view and where it stands, each change once; null, no row drawn. */
async function watchPlace(page: Page, id: string): Promise<() => Promise<(number | null)[]>> {
  await main(page).evaluate((region, id) => {
    const seen: (number | null)[] = ((window as unknown as { __places: (number | null)[] }).__places = []);
    const look = () => {
      const row = region.querySelector(`[data-transcript-scroller] [data-row-id="${CSS.escape(id)}"]`);
      const now = row === null ? null : Math.round(row.getBoundingClientRect().top);
      if (seen.length === 0 || seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(look);
    };
    look();
  }, id);
  return () => page.evaluate(() => (window as unknown as { __places: (number | null)[] }).__places);
}

/** To the end, as a reader goes there: a scroll no input made is undone while their place is held. */
async function toEnd(page: Page): Promise<void> {
  const scroller = main(page).locator('[data-transcript-scroller]').first();
  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => {
    await page.mouse.wheel(0, 20_000);
    await page.waitForTimeout(200);
    return scroller.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop < 2);
  }, { timeout: 15_000 }).toBe(true);
}

test('RW5, MAWS started again with B away: the conversation of B’s session is there in its tab, as old as it is and where the reader was, with nothing of the files in it; B’s own word takes its place without moving a row; and it leaves the disk with A’s access', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-saved-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-saved-'));
  const held: Held = { scene: null, a: null };
  try {
    const journal = new SideJournal(SAVED_SESSION, join(root, 'b-checkout'));
    for (let turn = 1; turn < SAVED_TURNS; turn += 1) journal.turn(longReply(turn));
    const last = journal.prompt();
    journal.permission(last, 'Bash', { command: `cat ${SAVED_FILE}.env`, description: 'Read the settings' }, `TOKEN=${SAVED_FILE}`, { asked: false });
    journal.reply(last, SAVED_LAST);
    journal.completed(last);
    const { scene, page: before, turnOver, sendOnB } = await laneBOpened({ root, aUserData, journal, first: 'Write the first long reply.', firstReply: 'B’s reply 1, paragraph 1.', title: 'B’s session to come back to', transcript: true }, held);
    for (let turn = 2; turn <= SAVED_TURNS; turn += 1) {
      await sendOnB(turn === SAVED_TURNS ? 'Read the settings.' : `Write long reply ${turn}.`);
      await expect.poll(turnOver, { timeout: 60_000 }).toBe(true);
    }
    await quoting(expect(chatText(before, 'That is all of them.').first(), 'B’s last reply in A’s pane').toBeVisible({ timeout: 60_000 }), () => mainSaid(before));
    await expect.poll(() => keptIn(aUserData).map(({ kind }) => kind), { timeout: 60_000, message: `a copy is kept\n${mainSaid(before)}` }).toEqual(['copy']);
    const place = await scrollUp(before);
    await before.waitForTimeout(1_000); // at rest there

    scene.aHub.cut();
    await held.a!.cleanup();
    for (const name of readdirSync(join(aUserData, 'kept'))) expect(readFileSync(join(aUserData, 'kept', name)).toString('latin1'), 'nothing readable').not.toMatch(/SECRET|paragraph|settings/);
    const a = (held.a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
    keepMainLines(a);
    const { page } = a;

    await test.step('B away: the conversation where it was left, its age, and what was left out', async () => {
      await quoting(expect(chatText(page, 'paragraph 1.').first(), 'the copy in the restored tab').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
      await expect(main(page).getByText(/This is the conversation as of /), 'its age').toBeVisible({ timeout: 60_000 });
      const now = (await placeIn(page))!;
      expect([now.id, Math.abs(now.offset - place.offset) <= 2], `the reader's row and place (${place.offset} px, now ${now.offset} px)`).toEqual([place.id, true]);
      await toEnd(page);
      await expect(chatText(page, 'That is all of them.').first()).toBeVisible();
      await expect(main(page).getByText('2 lines not saved on this Mac')).toBeVisible();
      await expect(main(page), 'nothing a file held').not.toContainText(SAVED_FILE);
      await main(page).locator('.transcript-divider .transcript-disclosure').last().click(); // the turn's work, folded as it ended
      await main(page).locator('.transcript-cell').getByRole('button', { name: /Read the settings/ }).first().click();
      await expect(main(page).getByText(`Not saved on this Mac. It’s here once ${B_NAME} answers.`)).toBeVisible();
      await composerOf(page).click();
    });

    const line = page.locator('[data-intent]');
    await test.step('a message written there waits for B, which has said nothing in this run', async () => {
      await expect(main(page).locator('[data-placeholder="Ask a follow-up…"]')).toBeVisible();
      await page.keyboard.type('And what next?');
      await page.keyboard.press('Enter');
      const wait = line.getByRole('button', { name: `Send when ${B_NAME} is back` });
      await quoting(expect(wait, 'the line and its button').toBeVisible({ timeout: 15_000 }), async () => {
        const lines = await line.evaluateAll((rows) => rows.map((row) => ({
          stands: row.getAttribute('data-stands'),
          status: row.querySelector('[role="status"]')?.textContent,
          buttons: Array.from(row.querySelectorAll('button'), (button) => button.textContent),
          wait: row.getAttribute('data-wait'),
        })));
        const decisions = mainLines.get(page)?.filter((entry) => entry.includes('[intents] wait:'));
        const book = await invoke<{ intents: { stands: string; waitable: boolean; hidden: boolean }[] }>(page, 'intent.list', undefined)
          .then(({ intents }) => intents.map(({ stands, waitable, hidden }) => ({ stands, waitable, hidden })))
          .catch(() => 'unavailable');
        return `lines: ${JSON.stringify(lines)}; main: ${JSON.stringify(book)}; wait decisions: ${decisions?.join(' → ') || 'none'}\n${mainSaid(page)}`;
      });
      await wait.click();
      await expect(line.getByRole('status')).toHaveText(new RegExp(`^Waits for ${B_NAME} until `), { timeout: 10_000 });
    });

    await test.step('B back: its own transcript takes the copy’s place, with no frame without the conversation and the reader’s row where it was', async () => {
      const there = await scrollUp(page);
      const places = await watchPlace(page, there.id);
      scene.aHub.restore();
      await expect(main(page).getByText(/This is the conversation as of /), `B's own word\n${mainSaid(page)}`).toHaveCount(0, { timeout: 120_000 });
      await page.waitForTimeout(1_500);
      const seen = await places();
      expect(seen, 'never without a row').not.toContain(null);
      expect(seen.filter((top) => Math.abs(top! - seen[0]!) > 2), `every frame has ${there.id} at ${seen[0]} px of the window, though the line above goes`).toEqual([]);
      await expect(line.getByRole('status'), 'nothing went by itself').toHaveText(`${B_NAME} is back. Send this now?`, { timeout: 30_000 });
      await toEnd(page);
      await expect(main(page), 'and with it what was left out').toContainText(SAVED_FILE, { timeout: 30_000 });
    });

    await test.step('A’s access removed in the org: the copy and the message are off the disk', async () => {
      expect(keptIn(aUserData).map(({ kind }) => kind).sort()).toEqual(['copy', 'message']);
      await scene.org.revokeClient();
      await expect.poll(() => keptIn(aUserData), { timeout: 60_000, message: mainSaid(page) }).toEqual([]);
      await expect(main(page).locator('[data-transcript-scroller]')).toHaveCount(0);
    });
  } finally {
    held.transcript?.();
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// The UX wave, U9 (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M4; A8, A9, A10): the session acts on
// B's session from A's window, over RL2, under the harness's accepting confirmation. Rename… on its listed row (A holds no
// record of it) renames it on B and the row says the new title; Fork from its row's menu, the session shown, goes to the
// fork's own space on B's address, a session B's index holds as the source's fork; Archive from the source's menu leaves the
// fork's space as it is and its row leaves A's sidebar; "Archived sessions…" on B's machine row lists it, and Unarchive
// brings its row back.
const ACTS_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000d7';
const ACTS_FORK = 'b0c0d0e0-0000-4000-8000-0000000000d8'; // the fork's launch on B, pinned by its own journal
const ACTS_TITLE = 'B’s session to act on';
const ACTS_REPLY = 'B is ready to be acted on.';
const RENAMED_ON_A = 'Renamed from A';

// The session whose space A shows, by its address: the one chat of its main row that is no guest's (session tabs,
// 2026-12-22, Binding 3: always there, once), or null with none shown.
async function shownSessionOf(page: Page): Promise<string | null> {
  const tabs = await mainTabs(page).locator('[role="tab"][data-tab-id^="session:"]').evaluateAll((all) => all.map((tab) => tab.getAttribute('data-tab-id')!));
  expect(tabs.length, 'no guest is opened in this scene: one chat in the row at most').toBeLessThanOrEqual(1);
  return tabs[0]?.slice('session:'.length) ?? null;
}
async function menuItemOfRow(page: Page, row: ReturnType<typeof sessionRow>, name: string) {
  await row.click({ button: 'right' });
  const item = page.getByRole('menu').getByRole('menuitem', { name, exact: true });
  await expect(item, `the row's menu offers ${name}, enabled`).toBeVisible({ timeout: 10_000 });
  await expect(item).not.toHaveAttribute('data-disabled', /.*/);
  await expect(item, 'not refused either (board ticket 815: a refused item is aria-disabled)').not.toHaveAttribute('aria-disabled', 'true');
  return item;
}

test('U9 A8, A9, A10: from A, Rename… on B’s listed row renames it on B; Fork from its row goes to the fork’s own space there; Archive takes its row and leaves what is shown; Unarchive brings it back from B’s machine row', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-acts-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-acts-'));
  const held: Held = { scene: null, a: null };
  try {
    const journal = new SideJournal(ACTS_SESSION, join(root, 'b-checkout'));
    journal.turn(ACTS_REPLY);
    journal.rename(RENAMED_ON_A); // a live session is renamed through its engine (the host's `rename_session`)
    journal.stoppedTurn(STOP_DELTAS); // a turn that runs on, for the sheet its Archive asks with
    const fork = new SideJournal(ACTS_FORK, join(root, 'b-checkout')); // the fork's engine: its prelude, no turn
    const { scene, b, page, app, bProject } = await laneBOpened({ root, aUserData, journal, first: 'Get ready to be acted on.', firstReply: ACTS_REPLY, title: ACTS_TITLE, open: false, launches: [fork] }, held);
    const address = addressOf(b.ref, app);
    const row = sessionRow(page, address);
    type Record = { title: { text: string }; archived: boolean; lineage: { parentAppSessionId: string } | null };
    const onB = (id: string) => b.request<Record | null>('session.get', { appSessionId: id }).catch(() => null);
    await expect.poll(async () => (await machineOf(page, b.ref))?.capabilities ?? [], { message: `B lists the session acts\n${mainSaid(page)}` }).toContain('rl2.session-acts');

    await test.step('Rename… on the listed row: B’s engine takes the title, and A’s row says it', async () => {
      await expect(row, 'a listed row: A holds no record of the session').toHaveAttribute('data-kind', 'listed');
      await (await menuItemOfRow(page, row, 'Rename…')).click();
      const sheet = page.getByRole('dialog', { name: 'Rename' });
      await expect(sheet.getByRole('textbox', { name: 'Title' })).toHaveValue(ACTS_TITLE);
      await sheet.getByRole('textbox', { name: 'Title' }).fill(RENAMED_ON_A);
      await sheet.getByRole('textbox', { name: 'Title' }).press('Enter');
      // the sheet closes only on B's answer: its engine took the journal's `rename_session` with this title (a replay
      // writes no title into the engine's store, so B's record keeps its first prompt's title here)
      await expect(sheet, 'B answered the rename').toBeHidden({ timeout: 30_000 });
      await quoting(expect(row, 'A’s row says the new title').toHaveAttribute('aria-label', RENAMED_ON_A, { timeout: 10_000 }), () => mainSaid(page));
    });

    await test.step('Fork from the row’s menu, the session shown: A goes to the fork’s own space, on B’s address, a fork of the session on B', async () => {
      await row.click();
      await quoting(expect(chatText(page, ACTS_REPLY).first(), 'B’s history in A’s pane').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
      expect(await shownSessionOf(page)).toBe(address);
      await (await menuItemOfRow(page, row, 'Fork')).click();
      await quoting(expect.poll(async () => ![null, address].includes(await shownSessionOf(page)), { timeout: 60_000, message: 'another session’s space is shown' }).toBe(true), () => mainSaid(page));
      const forked = await shownSessionOf(page);
      expect(forked!.startsWith(`${b.ref}/`), `the fork is on B's address (${forked})`).toBe(true);
      const bare = bareOf(forked!);
      await expect.poll(async () => (await onB(bare))?.lineage?.parentAppSessionId ?? null, { timeout: 30_000, message: 'B holds the fork, of the session' }).toBe(app);
      // the source's space is as it was, and the fork's is come back to for the archive below
      await row.click();
      await expect.poll(() => shownSessionOf(page)).toBe(address);
      await quoting(expect(chatText(page, ACTS_REPLY).first(), 'the source’s history again').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
      // sminos lists the fork as it lists every session of B's: B's machine row keeps a row once the source is archived
      await scene.sminos.list({ engine: ACTS_FORK, app: bare, owners: [scene.member], project: bProject, title: 'B’s fork', cwd: join(root, 'b-checkout') });
      await quoting(arrivedRow(page, b.ref, forked!), () => `the fork’s row in A’s sidebar\n${mainSaid(page)}`);
      await sessionRow(page, forked!).click();
      await expect.poll(() => shownSessionOf(page)).toBe(forked);
    });

    await test.step('Archive from the row’s menu while its turn runs: the sheet asks; its row leaves A’s sidebar, what is shown stays, and B’s record is archived', async () => {
      const shown = await shownSessionOf(page);
      await b.request('session.send', { appSessionId: app, content: 'Count slowly.' });
      await expect.poll(async () => (await b.request<{ turn: unknown }>('session.status', { appSessionId: app })).turn !== null, { timeout: 30_000, message: 'B’s turn runs' }).toBe(true);
      await (await menuItemOfRow(page, row, 'Archive')).click();
      // shown before, A holds B's record, whose title the sheet says (B's own: the replay above keeps its first one)
      const sheet = page.getByRole('dialog', { name: `Archive “${(await onB(app))!.title.text}”?` });
      await sheet.getByRole('button', { name: 'Archive' }).click();
      await expect(sheet).toBeHidden({ timeout: 60_000 });
      await expect(row, 'the row leaves at once').toHaveCount(0, { timeout: 5_000 });
      expect(await shownSessionOf(page), 'the fork’s space, shown, stays').toBe(shown);
      await expect.poll(async () => (await onB(app))?.archived ?? null, { timeout: 30_000, message: 'B’s record is archived' }).toBe(true);
      // the hub's listing withdrawn as main holds the org's rows: the row stays gone once the hub has said so
      await expect.poll(async () => (await rowsOf(page)).some((r) => r.machine === b.ref && r.session === app), { timeout: 30_000, message: 'the hub withdrew the session’s listing' }).toBe(false);
      await expect(row).toHaveCount(0);
    });

    await test.step('“Archived sessions…” on B’s machine row lists it, and Unarchive brings its row back', async () => {
      await machineRow(page, b.ref).locator('[data-project-line]').click({ button: 'right' });
      await page.getByRole('menu').getByRole('menuitem', { name: 'Archived sessions…' }).click();
      const dialog = page.getByRole('dialog', { name: `Archived sessions · ${B_NAME}` });
      const listed = dialog.getByRole('listitem', { name: (await onB(app))!.title.text }); // B's record's own title (above)
      await quoting(expect(listed, 'B answers the archived read').toBeVisible({ timeout: 30_000 }), () => mainSaid(page));
      await listed.getByRole('button', { name: 'Unarchive' }).click();
      await expect(listed).toBeHidden({ timeout: 30_000 });
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await onB(app))?.archived ?? null, { timeout: 30_000, message: 'B’s record is unarchived' }).toBe(false);
      await quoting(expect(row, 'its row is back in A’s sidebar').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
    });
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- UX wave U4b: Send now and taking back a message that waits in a session on B -------------------------------------
// (docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, M4; Acceptance 9 to 11.) B's
// sessions run on the journals U4a's composer scenes replay (e2e/support/c7-replay.ts): `sendNowJournal`, the engine's
// own answers to a send-now request behind a running command (`uxwave/u4p2-a-1`), and `steerStopJournal`, a turn that
// runs on with a `next` steer waiting, whose withdrawal (`cancel_async_message`) is all a take-back writes.
// They are started over B's machine.sock, as laneBOpened's session is, and each holds its first turn running at the
// replay's next recorded write until A acts. Each journal is re-addressed first (`onB`) as e2e/support/side-replay.ts
// re-addresses the frames it borrows: an engine session id of its own (two launches of one recording would otherwise
// bind one id on B), the init's directory B's checkout, and the init's mode the session's own, so the host has no mode to
// correct.
const U4B_NOW = 'b0c0d0e0-0000-4000-8000-0000000000e2'; // the engine session ids the re-addressed journals pin
const U4B_BACK = 'b0c0d0e0-0000-4000-8000-0000000000e3';
const U4B_LONG = 'Run the long command in the foreground.'; // a first prompt (the replay matches a user write by its type)
const U4B_COUNT = 'Count to 30 slowly, one Bash call per number.';

type Swapped = Record<string, unknown>;
function swappedAll(value: unknown, swap: Record<string, string>): unknown {
  if (typeof value === 'string') return swap[value] ?? value;
  if (Array.isArray(value)) return value.map((entry) => swappedAll(entry, swap));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, swappedAll(entry, swap)]));
  return value;
}
/** `path`, a journal of U4a's writers, re-addressed in place for a launch on B (the section's comment above); answers it. */
function onB(path: string, sessionId: string, cwd: string): string {
  const rows = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { direction: string; frame: Swapped });
  const init = rows.find((row) => row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'init')!.frame;
  const swap = { [init.session_id as string]: sessionId, [init.cwd as string]: cwd };
  const readdressed = rows.map((row) => {
    const frame = swappedAll(row.frame, swap) as Swapped;
    return row.direction === 'in' && frame.type === 'system' && frame.subtype === 'init' ? { ...row, frame: { ...frame, permissionMode: 'default' } } : { ...row, frame };
  });
  writeFileSync(path, readdressed.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

/** The frames B's engine host wrote to the engine for `app`, from its own journal of the launch. */
type U4bFrame = { type?: string; uuid?: string; priority?: string; message?: { content?: unknown }; request?: { subtype?: string; send_now?: unknown; message_uuid?: unknown } };
async function writtenOnB(b: RemoteScene['b'], app: string): Promise<U4bFrame[]> {
  const { journalPath } = await b.request<{ journalPath: string }>('session.status', { appSessionId: app });
  return readFileSync(journalPath, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { direction: string; frame: U4bFrame })
    .filter((row) => row.direction === 'out')
    .map((row) => row.frame);
}
const controlsOnB = async (b: RemoteScene['b'], app: string) => (await writtenOnB(b, app)).filter((f) => f.type === 'control_request').map((f) => f.request?.subtype);
const steerOnB = async (b: RemoteScene['b'], app: string, text: string) => (await writtenOnB(b, app)).find((f) => f.type === 'user' && f.message?.content === text && f.priority === 'next');

/**
 * B's sessions MAWS runs, one per entry of `starts`, each on the journal of its place in `journals` (the replay list, one
 * per launch in order), started over B's machine.sock and left with its first turn running; then A, launched over the relay,
 * the sessions listed under B's machine row and not opened.
 */
async function runningOnB(opts: { root: string; aUserData: string; journals: (dir: string, checkout: string) => string[]; starts: { first: string; title: string }[] }, held: Held) {
  const checkout = join(opts.root, 'b-checkout');
  const journals = join(opts.root, 'journals');
  for (const dir of [checkout, journals]) mkdirSync(dir);
  const scene = (held.scene = await startRemoteScene({
    scratch: join(opts.root, 'scene'),
    aUserData: opts.aUserData,
    b: {
      root: '/tmp', // as laneBOpened's
      env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: opts.journals(journals, checkout).join(','), DISABLE_AUTOUPDATER: '1' },
      prepare: ({ claudeConfigDir }) => {
        writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
        writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
      },
    },
  }));
  const { b } = scene;
  await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
  const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
  type Status = { process: string; turn: unknown; engineSessionId: string | null };
  const status = (app: string) => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
  const sessions: { app: string; engine: string; first: string; title: string }[] = [];
  for (const start of opts.starts) {
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: start.first, display: start.first }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    // its launch takes its journal before the next session's does: the replay list is consumed in launch order
    await expect.poll(async () => { const s = await status(app); return s !== null && s.process === 'ready' && s.turn !== null && s.engineSessionId !== null; }, { timeout: 60_000, message: `B's session runs its first turn\n${b.log().slice(-4000)}` }).toBe(true);
    sessions.push({ app, engine: (await status(app))!.engineSessionId!, ...start });
  }
  const a = (held.a = await launchMaws({ userData: opts.aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
  keepMainLines(a);
  const { page } = a;
  await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B comes up over the relay\n${mainSaid(page)}` }).toBe('up');
  const bProject = machineProjectId((await scene.org.chain()).org, B_NAME);
  for (const s of sessions) await scene.sminos.list({ engine: s.engine, app: s.app, owners: [scene.member], project: bProject, title: s.title, cwd: checkout });
  for (const s of sessions) await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === s.app), { timeout: 60_000, message: `B's session ${s.title} is a row of A's\n${mainSaid(page)}` }).toBe(true);
  await expandMachine(page, b.ref);
  /** The session's row clicked in A: its space shown, its first prompt drawn, its turn running there (the composer offers Stop). */
  const openOnA = async (s: (typeof sessions)[number]) => {
    const row = sessionRow(page, addressOf(b.ref, s.app));
    await expect(row, `B's row in A's sidebar\n${mainSaid(page)}`).toBeVisible({ timeout: 30_000 });
    await row.click();
    await quoting(expect(chatText(page, s.first).first(), 'B’s history in A’s pane').toBeVisible({ timeout: 60_000 }), () => mainSaid(page));
    await expect(shownPrimary(page), 'B’s turn runs: the composer offers Stop').toHaveText('Stop', { timeout: 30_000 });
  };
  const turnRuns = async (app: string) => { const s = await status(app); return s !== null && s.process === 'ready' && s.turn !== null; };
  return { b, page, sessions, openOnA, turnRuns };
}

const stackOnA = (page: Page) => main(page).getByRole('region', { name: 'Queued messages' });
// The composer's round button in the tab in front (a tab behind it draws nothing).
const shownPrimary = (page: Page) => main(page).locator('[data-submit-state]:visible');
/** A types `text` into the session's empty box while B's turn runs and presses Enter: a "Next step" row, written on B. */
async function nextStepOnA(page: Page, b: RemoteScene['b'], app: string, text: string) {
  await composerOf(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(composerOf(page), 'the box is cleared by the send').toHaveText('');
  const row = stackOnA(page).locator('li[data-queue-state="next"]').filter({ hasText: text });
  await quoting(expect(row.locator('[data-mark]'), 'the message waits at the next step').toHaveText('Next step', { timeout: 30_000 }), () => mainSaid(page));
  await expect.poll(async () => (await steerOnB(b, app, text))?.uuid ?? null, { timeout: 30_000, message: 'B’s engine was written the `next` steer' }).not.toBeNull();
  return { row, uuid: (await steerOnB(b, app, text))!.uuid! };
}

test('U4b, Send now and a take-back on B: each acts on B’s engine through B’s engine host and stops nothing', async () => {
  test.setTimeout(300_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-u4b-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-u4b-'));
  const held: Held = { scene: null, a: null };
  try {
    const { b, page, sessions, openOnA, turnRuns } = await runningOnB(
      {
        root,
        aUserData,
        journals: (dir, checkout) => [
          onB(sendNowJournal(dir, 'u4b-b-now'), U4B_NOW, checkout),
          onB(steerStopJournal(dir, 'u4b-b-back'), U4B_BACK, checkout),
        ],
        starts: [
          { first: U4B_LONG, title: 'B’s session to send now in' },
          { first: U4B_COUNT, title: 'B’s session to take back from' },
        ],
      },
      held,
    );
    const [now, back] = sessions as [(typeof sessions)[number], (typeof sessions)[number]];
    await test.step('Send now on the first session’s next-step row: B’s engine is written the send-now request for its message, nothing is withdrawn, and the turn ends for the message', async () => {
      await openOnA(now);
      const message = 'Reply with one word, then carry on.';
      const { row, uuid } = await nextStepOnA(page, b, now.app, message);
      const sendNow = row.getByRole('button', { name: 'Send now' });
      await expect(sendNow, 'B lists rl2.send-now').toBeEnabled();
      await clickRevealed(row, sendNow);
      const interrupts = async () => (await writtenOnB(b, now.app)).filter((f) => f.type === 'control_request' && f.request?.subtype === 'interrupt');
      await quoting(expect.poll(async () => (await interrupts()).length, { timeout: 30_000, message: 'one request reached B’s engine' }).toBe(1), () => mainSaid(page));
      expect((await interrupts())[0]!.request, 'the send-now request, naming the row’s message: not a stop').toEqual({ subtype: 'interrupt', send_now: true, message_uuid: uuid });
      expect(await controlsOnB(b, now.app), 'nothing withdrawn').not.toContain('cancel_async_message');
      await expect(stackOnA(page), 'the row leaves once B’s engine starts the message').toHaveCount(0, { timeout: 30_000 });
      const transcript = main(page).locator('[data-transcript-scroller]:visible');
      await expect(transcript).toContainText('Ended for your message after', { timeout: 30_000 });
      await expect(transcript, 'B’s turn was not stopped').not.toContainText('You stopped after');
      await expect(toastsOf(page)).not.toContainText('Not sent now');
    });

    await test.step('↑ on the second session’s next-step row: the message is back in A’s box, withdrawn from B’s engine, kept on B as an ordinary draft, and B’s turn runs on', async () => {
      await openOnA(back);
      const message = 'Count only to ten.';
      const { uuid } = await nextStepOnA(page, b, back.app, message);
      await page.keyboard.press('ArrowUp');
      await expect(composerOf(page)).toHaveText(message, { timeout: 30_000 });
      await expect(composerOf(page), 'the box takes typing again once the take-back has settled').toHaveAttribute('contenteditable', 'true', { timeout: 30_000 });
      await expect(stackOnA(page)).toHaveCount(0);
      const cancels = (await writtenOnB(b, back.app)).filter((f) => f.type === 'control_request' && f.request?.subtype === 'cancel_async_message');
      expect(cancels.map((f) => (f.request as { message_uuid?: unknown }).message_uuid), 'the steer withdrawn from B’s engine').toEqual([uuid]);
      type Kept = { doc: unknown } | null;
      const kept = () => invoke<Kept>(page, 'session.drafts.get', { appSessionId: back.app }, b.ref).catch((error: unknown) => `unanswered: ${String(error)}`);
      await expect
        .poll(async () => { const draft = await kept(); return draft === null || typeof draft === 'string' ? draft : { text: JSON.stringify(draft.doc).includes(message), takeBack: ((draft.doc as { attrs?: { takeBack?: unknown } } | null)?.attrs?.takeBack ?? null) !== null }; }, { timeout: 30_000, message: 'the draft kept for the member on B' })
        .toEqual({ text: true, takeBack: false });
      expect(await turnRuns(back.app), 'B’s turn was not stopped').toBe(true);
      expect(await controlsOnB(b, back.app), 'no stop reached B’s engine').not.toContain('interrupt');
    });
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- UX wave U6f: a file outside the session's folders on B --------------------------------------------------------------
// docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §G (B1 to B4, B8). A session MAWS runs on B,
// whose agent links a text file in a fresh folder outside its checkout. B's transcript is the evidence B's daemon reads: the
// replay writes only the first prompt's record (src/engine-host/replay-transcript.ts), so the agent's row naming the file is
// appended there, as the engine writes one; the same words are the turn's reply A draws. B's HOME is a scratch folder (the
// chooser starts in it), which holds none of the folders macOS protects. What it asserts is on B's disk and in B's daemon
// log, never the page alone.
const U6F_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000f6';
const U6F_ASK = 'Where are the notes from outside?';
const U6F_LINK = 'the notes outside';
const U6F_REPLY = (notes: string) => `They are [${U6F_LINK}](${notes}).`;
const U6F_NOTES = 'An invented note outside the session’s folders.\n';
// The agent's row naming `text`'s links, appended to B's transcript of the session (U6c's counted form: the agent's own
// text), parented on the last row there
function appendAgentRow(file: string, sessionId: string, cwd: string, text: string): void {
  const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { uuid?: unknown });
  const parentUuid = rows.filter((row) => typeof row.uuid === 'string').at(-1)?.uuid ?? null;
  const message = { id: 'msg_u6f0000001', type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } };
  writeFileSync(file, `${JSON.stringify({ parentUuid, isSidechain: false, type: 'assistant', message, uuid: 'a6f00000-0000-4000-8000-000000000001', timestamp: new Date().toISOString(), cwd, sessionId, version: '2.1.300' })}\n`, { flag: 'a' });
}
// B's daemon log's lines of one kind of outside act (decision 10: `[files] outside write: member … device … session …
// op …: <ending>`, and `outside choice:`)
const outsideLogOnB = (b: { log(): string }, kind: 'write' | 'choice') => b.log().split('\n').filter((line) => line.includes(`[files] outside ${kind}: `));
const menuEnabled = (app: ElectronApplication, id: string) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled ?? null, id);

test('U6f: a file outside the session’s folders on B opens in A, is edited, and is written on B only by Save; Open File… picks a file on B, which saves there too', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-u6f-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-u6f-'));
  const held: Held = { scene: null, a: null };
  try {
    const w = { home: join(root, 'b-home'), linked: join(root, 'outside-linked'), picked: join(root, 'outside-picked') };
    for (const dir of Object.values(w)) mkdirSync(dir);
    const notes = join(w.linked, 'notes.txt');
    const picked = join(w.picked, 'chosen.txt');
    writeFileSync(join(w.home, 'todo.txt'), 'An invented list in B’s home.\n');
    writeFileSync(notes, U6F_NOTES);
    writeFileSync(picked, 'An invented file picked with Open File.\n');
    const checkout = join(root, 'b-checkout');
    const journal = new SideJournal(U6F_SESSION, checkout);
    journal.turn(U6F_REPLY(notes));
    const { scene, b, page, electron, app } = await laneBOpened({ root, aUserData, journal, first: U6F_ASK, firstReply: U6F_LINK, title: 'B’s session with a file outside', bEnv: { HOME: w.home } }, held);
    const said = () => `${mainSaid(page)}\nB's log:\n${b.log().slice(-3000)}`;
    const transcriptOnB = join(b.claudeConfigDir, 'projects', slugOf(checkout), `${U6F_SESSION}.jsonl`);
    await expect.poll(() => existsSync(transcriptOnB), { timeout: 30_000, message: `the replay wrote B’s transcript at ${transcriptOnB}` }).toBe(true);
    appendAgentRow(transcriptOnB, U6F_SESSION, checkout, U6F_REPLY(notes));

    await test.step('B1, B2, B8: the link opens the file beside the chat, editable; it is written on B only by Save, and B’s log has the line', async () => {
      const chip = main(page).locator(`[data-chip="path"][data-path="${notes}"]`).first();
      await expect(chip, 'the agent’s link to the file outside').toBeVisible({ timeout: 60_000 });
      await chip.click();
      const viewer = sideColumn(page).locator(`[data-file-viewer][data-path="${notes}"]`);
      await quoting(expect(viewer, 'the file beside the chat, editable').toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
      await expect(viewer.locator('.cm-content')).toContainText('An invented note outside');
      await viewer.locator('.cm-content').click();
      await page.keyboard.press('Meta+End');
      await page.keyboard.type('Typed on A.');
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
      expect(readFileSync(notes, 'utf8'), 'nothing written on B before Save').toBe(U6F_NOTES);
      expect(outsideLogOnB(b, 'write'), 'and nothing logged').toEqual([]);
      await menu(electron, 'file.save');
      await quoting(expect.poll(() => readFileSync(notes, 'utf8'), { timeout: 60_000, message: '⌘S wrote the file on B' }).toBe(`${U6F_NOTES}Typed on A.`), said);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      const written = outsideLogOnB(b, 'write');
      expect(written, 'one line in B’s daemon log for the save').toHaveLength(1);
      expect(written[0], 'naming A’s member, the session and what was written').toMatch(new RegExp(`\\[files\\] outside write: member ${scene.member} device \\S+ session ${app} op \\S+: ok \\d+ bytes ${escaped(notes)}$`));
    });

    await test.step('B3, B4, B8: ⌘O opens MAWS’s chooser on B’s home; a typed path lists a folder; the file picked opens beside the chat and saves on B, whose log has the choice', async () => {
      await expect.poll(() => menuEnabled(electron, 'file.open'), { message: 'Open File… with B’s chat in front' }).toBe(true);
      await menu(electron, 'file.open');
      const sheet = page.getByRole('dialog', { name: `Open a file on ${B_NAME}` });
      const field = sheet.locator('[data-chooser-path]');
      await quoting(expect(sheet.getByRole('button', { name: 'todo.txt', exact: true }), 'the chooser, MAWS’s own sheet, lists B’s home').toBeVisible({ timeout: 60_000 }), said);
      await field.fill(w.picked);
      await field.press('Enter');
      await sheet.getByRole('button', { name: 'chosen.txt', exact: true }).click({ timeout: 60_000 });
      await sheet.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(sheet, 'the sheet closes on the grant').toHaveCount(0, { timeout: 60_000 });
      const viewer = sideColumn(page).locator(`[data-file-viewer][data-path="${picked}"]`);
      await quoting(expect(viewer, 'the picked file beside the chat, editable').toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
      const chosen = outsideLogOnB(b, 'choice');
      expect(chosen, 'one choice in B’s daemon log').toHaveLength(1);
      expect(chosen[0]).toMatch(new RegExp(`outside choice: member ${scene.member} device \\S+ session ${app} op \\S+: granted ${escaped(picked)}$`));
      const original = readFileSync(picked, 'utf8');
      await viewer.locator('.cm-content').click();
      await page.keyboard.press('Meta+End');
      await page.keyboard.type('Saved on B from A.');
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
      await menu(electron, 'file.save');
      await quoting(expect.poll(() => readFileSync(picked, 'utf8'), { timeout: 60_000, message: 'the picked file written on B' }).toBe(`${original}Saved on B from A.`), said);
      expect(held.a!.consoleErrors()).toEqual([]);
    });
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test('RW10 G10: a task on B takes a picture from the Tasks page and offers Done in the chat', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-task-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-task-'));
  const held: Held = { scene: null, a: null };
  try {
    const cwd = join(root, 'b-tasks');
    mkdirSync(cwd);
    const cli = installedStandIn(join(root, 'door'), 12);
    const log = join(root, 'heard.jsonl');
    writeFileSync(cli, readFileSync(cli, 'utf8').replace('exec ', `FAKE_SMINOS_BOARD_HEARD='${log}' exec `));
    const step = 'comment-by-the-human-with-a-file';
    const id = '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7';
    const file = readFileSync(join(TASK_BOARD_FIXTURES, step, 'before', 'tasks', 'files', id + '.png'));
    const session = { ...sheetSession('terminal', 'Release checks'), engine: '5eed0000-0000-4000-8000-0000000000a1' };
    const rows = sheetTerminalRows(session, cwd);
    const scene = (held.scene = await startRemoteScene({
      scratch: join(root, 'scene'), aUserData,
      b: {
        env: { MAWS_SMINOS_CLI: cli, MAWS_TASK_BOARD: '1', MAWS_STORE_TASKS: '1', MAWS_TASK_BOARD_WAKE: '0' },
        prepare: ({ claudeConfigDir, sminosHome }) => {
          seedTranscript(claudeConfigDir, cwd, session.engine, rows);
          seedStore(sminosHome, step);
          // Start without the pin's placeholder attachments: only the picture chosen on A should be here.
          const state = join(sminosHome, 'tasks', 'state.json');
          const board = JSON.parse(readFileSync(state, 'utf8'));
          board.tasks.t1.files = [];
          writeFileSync(state, JSON.stringify(board));
          rmSync(join(sminosHome, 'tasks', 'files', id + '.png'));
          stageStep(sminosHome, step);
        },
      },
    }));
    const { b } = scene;
    scene.sminos.laneA(PROJECT, { engine: session.engine, title: session.title, cwd, owners: [scene.member], launch: 'L-press', main: rows, agents: {}, subagents: [] });
    const a = (held.a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
    keepMainLines(a);
    const { page } = a;
    const said = async () => `${mainSaid(page)}\n${await page.locator('body').innerText()}\n${b.log().slice(-2700)}\n${JSON.stringify(heardCalls(log).slice(-6))}`;
    const address = addressOf(b.ref, session.engine);
    const needs = await waitingRowOnA(page, address);
    await quoting(expect(needs).toBeVisible({ timeout: 60_000 }), said);
    await needs.click();
    const waiting = (await showSessionCards(page)).getByRole('region', { name: 'Waiting for you', exact: true });
    await quoting(expect(waiting.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 60_000 }), said);
    const shots = async (what: string) => {
      for (const theme of ['dark', 'light'] as const) {
        await invoke(page, 'settings.set', { theme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.screenshot({ path: join(REPO_ROOT, 'test-results', 'rw10-g10', `${what}-${theme}.png`) });
      }
    };
    await shots('done');
    await waiting.getByRole('button', { name: 'Open', exact: true }).click();
    const card = page.locator('[data-task-card="t1"]');
    await quoting(expect(card.getByRole('button', { name: 'Attach' })).toBeVisible({ timeout: 30_000 }), said);
    await card.getByRole('textbox').fill('this is what I see');
    await card.locator('input[type="file"]').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: file });
    await expect(card.getByText('shot.png', { exact: true })).toBeVisible();
    await shots('task-file');
    await card.getByRole('button', { name: 'Comment', exact: true }).click();
    const calls = () => heardCalls(log).filter(({ argv }) => ['kept', 'stage', 'act'].includes(argv[1] ?? ''));
    await quoting(expect.poll(() => calls().map(call => call.argv[1]), { timeout: 60_000 }).toEqual(['kept', 'stage', 'act']), said);
    expect(JSON.parse(calls()[2]!.stdin)).toMatchObject({ task: 't1', act: 'comment', files: [{ name: 'shot.png', id }] });
    expect(readFileSync(join(b.sminosHome, 'tasks', 'files', id + '.png')).equals(file)).toBe(true);
    await quoting(expect.poll(() => readFileSync(join(b.sminosHome, 'tasks', 'state.json'), 'utf8'), { timeout: 30_000 }).toContain('this is what I see'), said);
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, M4, Z19) ----------
// The acceptance in the app (B1, B2), for a session of B's of each kind: a terminal session (listed by sminos as lane A, its
// transcript served from the fake's plane and written in B's engine store before B starts, so B's index binds its engine
// session and tells its questions) and a session MAWS runs on B (its replayed engine started over B's machine.sock, as
// `laneBOpened`'s). The two are addressed differently in A: by the engine session id, and by the app session. B's sheets are
// real records under B's sminos home (profile-daemon.ts's `sminosHome`), seeded before B starts
// (test/support/sheet-records.ts), and B's door is the stand-in (test/support/fake-sminos-cli.mjs) behind a launcher. The
// fixture is checked on B, over B's own socket, before A is launched: B's index binds each session's engine session and B's
// `attention.list` holds its questions.
const SHEET_PROJECT = 'e2e-remote-sheet'; // sminos's project id for the folder of B's terminal sessions
const SHEET_AT = '2026-11-30T09:00:00.000Z';
type SheetKind = 'terminal' | 'run';
/** One session of B's: its kind, its engine session and its first turn. */
interface SheetSession { kind: SheetKind; engine: string; title: string; prompt: string; reply: string }
// A session of B's by its kind: a terminal session's engine id, or the one a journal pins
function sheetSession(kind: SheetKind, title: string): SheetSession {
  const engine = kind === 'terminal' ? '5eed0000-0000-4000-8000-0000000c62a1' : 'b0c0d0e0-0000-4000-8000-0000000000e1';
  return { kind, engine, title, prompt: `Ask me what you need (${title}).`, reply: `${title}: the questions are on your sheet.` };
}

/** A terminal session's transcript, as the engine writes it: the prompt and the reply. */
function sheetTerminalRows(s: SheetSession, cwd: string): PlaneRow[] {
  const rows: PlaneRow[] = [];
  const add = (type: 'user' | 'assistant', message: Record<string, unknown>) => {
    rows.push({ parentUuid: rows.at(-1)?.uuid ?? null, isSidechain: false, type, uuid: randomUUID(), timestamp: new Date(Date.parse(SHEET_AT) + rows.length * 1000).toISOString(), sessionId: s.engine, cwd, version: '2.1.312', message });
  };
  add('user', { role: 'user', content: s.prompt });
  add('assistant', { id: `msg_c62${randomUUID().replaceAll('-', '').slice(0, 16)}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: s.reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
  return rows;
}

/** B's door: a launcher of the stand-in, its barrier always there. */
function sheetDoorOnB(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const [cli, barrier] = ['sminos', 'barrier'].map((name) => join(dir, name)) as [string, string];
  writeFileSync(barrier, '');
  writeFileSync(cli, ['#!/bin/sh', `FAKE_SMINOS_BARRIER='${barrier}' exec '${process.execPath}' '${FAKE_SMINOS}' "$@"`, ''].join('\n'), { mode: 0o755 });
  return cli;
}

type InboxLine = { images?: string[]; kind: string; id?: string; key: string; by: string; picks?: string[]; text?: string; target?: string };
/** The lines B's door appended to a session's record (`<B's sminos home>/sheet/<engine session>/inbox.jsonl`). */
function inboxOnB(b: RemoteScene['b'], engine: string): InboxLine[] {
  const file = join(b.sminosHome, 'sheet', engine, 'inbox.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as InboxLine) : [];
}

/** Z19: the fixture on B, over B's own socket: B's index binds the engine session, and B's `attention.list` holds the questions `open`. */
async function sheetOnB(b: RemoteScene['b'], engine: string, open: readonly string[]): Promise<void> {
  type Listed = { sessions: { engineSessionId: string | null }[] };
  await expect
    .poll(async () => (await b.request<Listed>('session.list', {})).sessions.some((s) => s.engineSessionId === engine), { timeout: 60_000, message: `B's index binds ${engine}\n${b.log().slice(-3000)}` })
    .toBe(true);
  const prefix = `sheet:${engine}:`;
  await expect
    .poll(async () => (await b.request<AttentionItem[]>('attention.list')).flatMap((item) => (item.id.startsWith(prefix) ? [item.id.slice(prefix.length)] : [])).sort(), { timeout: 60_000, message: `B's attention.list holds ${engine}'s questions` })
    .toEqual([...open].sort());
}

const questionsOf = (ids: readonly string[], engine: string) => ids.flatMap((id) => (id.startsWith(`sheet:${engine}:`) ? [id.slice(`sheet:${engine}:`.length)] : []));
// A queued answer's sentence: the stopped session's where B's summary says the session is stopped, else the other
const SHEET_QUEUED = new RegExp(`^(${escaped(SHEET_WORDS.queued)}|${escaped(SHEET_WORDS.queuedStopped)})$`);

/**
 * B with `sessions` (a terminal session's transcript in its engine store, a MAWS-run one started and its first turn
 * over), the door, and each session's record under its sminos home before it starts; each session listed through sminos, and
 * the fixture checked on B (Z19: each session bound in B's index, `open` its questions B's `attention.list` holds); then A
 * launched over the relay, its link to B up and every session a row of A's.
 */
async function sheetScene(opts: { root: string; aUserData: string; sessions: readonly SheetSession[]; open: readonly string[]; direct?: boolean }, held: Held) {
  const terminalCwd = join(opts.root, 'b-terminal');
  const runCwd = join(opts.root, 'b-checkout');
  const journals = join(opts.root, 'journals');
  for (const dir of [terminalCwd, runCwd, journals]) mkdirSync(dir);
  const door = sheetDoorOnB(join(opts.root, 'door'));
  const terminals = opts.sessions.filter((s) => s.kind === 'terminal');
  const runs = opts.sessions.filter((s) => s.kind === 'run');
  const rows = new Map(terminals.map((s) => [s.engine, sheetTerminalRows(s, terminalCwd)]));
  const fixtures = runs
    .map((s, i) => {
      const journal = new SideJournal(s.engine, runCwd);
      journal.turn(s.reply);
      return journal.write(journals, `sheet-${i + 1}`);
    })
    .join(',');
  const scene = (held.scene = await startRemoteScene({
    scratch: join(opts.root, 'scene'),
    aUserData: opts.aUserData,
    b: {
      root: '/tmp', // as laneBOpened's: the replay writes a session's transcript only into a config home that is its own real path
      env: { MAWS_SMINOS_CLI: door, MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixtures, DISABLE_AUTOUPDATER: '1' },
      prepare: ({ claudeConfigDir, sminosHome }) => {
        writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [runCwd]: { hasTrustDialogAccepted: true } } }));
        writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        for (const [engine, written] of rows) seedTranscript(claudeConfigDir, terminalCwd, engine, written); // B's index binds each terminal session
        for (const s of opts.sessions) {
          const image = readFileSync(join(REPO_ROOT, 'test/fixtures/task-board/files/console.png'));
          const sha256 = createHash('sha256').update(image).digest('hex');
          seedRecord(sminosHome, 'batch', 'before', s.engine, state => {
            Object.assign(state.questions[2]!, { context: '![The example](example.png)', references: [{ kind: 'image', path: 'example.png', abs: '/example.png', bytes: image.length, size: image.length, mtimeMs: 1, mediaType: 'image/png', sha256 }] });
            return state;
          }, { [`refs/${sha256}`]: image });
        } // three open questions, a subagent's among them
      },
    },
  }));
  const { b } = scene;
  const apps = new Map<string, string>();
  await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
  const project = await b.request<{ id: string }>('session.projects.add', { directory: runCwd });
  type Status = { process: string; turn: unknown; engineSessionId: string | null };
  for (const s of runs) {
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: s.prompt, display: s.prompt }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    await expect
      .poll(async () => {
        const status = await b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
        return status !== null && status.process === 'ready' && status.turn === null ? status.engineSessionId : null;
      }, { timeout: 60_000, message: `${s.title} ends its first turn on B\n${b.log().slice(-4000)}` })
      .toBe(s.engine);
    apps.set(s.engine, app);
  }
  // listed before A starts, so A's first snapshot of B finds each row
  for (const s of terminals) scene.sminos.laneA(SHEET_PROJECT, { engine: s.engine, title: s.title, cwd: terminalCwd, owners: [scene.member], launch: `L-${s.engine.slice(-4)}`, main: rows.get(s.engine)!, agents: {}, subagents: [] });
  const bProject = machineProjectId((await scene.org.chain()).org, B_NAME);
  for (const s of runs) await scene.sminos.list({ engine: s.engine, app: apps.get(s.engine)!, owners: [scene.member], project: bProject, title: s.title, cwd: runCwd });
  for (const s of opts.sessions) await sheetOnB(b, s.engine, opts.open); // before anything of A's is asserted

  const a = (held.a = await launchMaws({ userData: opts.aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(opts.direct ?? false), MAWS_MACHINE_NAME: 'A' } }));
  keepMainLines(a);
  const { page } = a;
  const said = () => `${mainSaid(page)}\nB's endpoint to sminos:\n${scene.sminos.said().split('\n').slice(-30).join('\n')}\nB's log:\n${b.log().slice(-3000)}`;
  await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B comes up over the relay\n${mainSaid(page)}` }).toBe('up');
  const address = (s: SheetSession) => addressOf(b.ref, s.kind === 'terminal' ? s.engine : apps.get(s.engine)!);
  for (const s of opts.sessions) {
    await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === bareOf(address(s))), { timeout: 60_000, message: `${s.title} is a row of A's\n${said()}` }).toBe(true);
  }
  return { b, a, page, address, said };
}

for (const direct of [false, true]) test((direct ? 'Direct: ' : 'Relay: ') + 'the question sheet of a session on B (C6.2), a terminal’s and one MAWS runs: its row under Needs attention opens the side sheet at its question, the waiting card lists the three, one Send of two answers and a typed one reaches B’s record by MAWS, and a take-back reaches it too', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-sheet-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-sheet-'));
  const held: Held = { scene: null, a: null };
  try {
    const sessions = [sheetSession('terminal', 'terminal sheet'), sheetSession('run', 'run sheet')];
    const s = await sheetScene({ root, aUserData, direct, sessions, open: ['q1', 'q2', 'q3'] }, held);
    const { page, b } = s;
    for (const one of sessions) {
      await test.step(one.title, async () => {
        const address = s.address(one);
        if (one.kind === 'terminal') expect((await rowsOf(page)).find((r) => r.machine === b.ref && r.session === one.engine), 'the row is the terminal session’s own, listed').toMatchObject({ lane: 'A' });
        const needs = await waitingRowOnA(page, address, 'Question waiting');
        await quoting(expect(needs, 'its row under Needs attention').toBeVisible({ timeout: 60_000 }), s.said);
        await needs.click();
        const sheet = page.locator('[data-sheet-tool]');
        await quoting(expect(sheet.locator('[data-sheet-question="q1"]'), 'the side sheet, the keyboard on the first question’s card').toBeFocused({ timeout: 60_000 }), s.said);
        const cards = await showSessionCards(page);
        const waiting = cards.getByRole('region', { name: 'Waiting for you', exact: true });
        const cardLines = waiting.locator('[data-waiting-card-line]');
        await expect(cardLines, 'the waiting card lists three').toHaveCount(3, { timeout: 30_000 });
        const onCard = await cardLines.evaluateAll((lines) => lines.map((line) => line.getAttribute('data-waiting-card-line') ?? ''));
        expect(questionsOf(onCard.map((id) => id.slice(id.indexOf('/') + 1)), one.engine).sort(), `the waiting card’s lines: ${onCard.join(', ')}`).toEqual(['q1', 'q2', 'q3']);
        await waiting.locator('[data-waiting-card-line$=":q2"]').click();
        await expect(sheet.locator('[data-sheet-question="q2"]'), 'a line of it shows the sheet at its question').toBeFocused({ timeout: 30_000 });

        await sheet.locator('[data-sheet-question="q1"]').getByRole('radio', { name: 'Passkeys', exact: true }).click();
        await sheet.locator('[data-sheet-question="q2"]').getByRole('radio', { name: 'Yes', exact: true }).click();
        await sheet.getByRole('textbox', { name: SHEET_WORDS.answerName('q3'), exact: true }).fill('Nothing here yet.');
        await expect(sheet.locator('[data-sheet-question="q3"] [data-attached-file] img')).toBeVisible();
        await sheet.getByRole('textbox', { name: SHEET_WORDS.answerName('q3'), exact: true }).evaluate((target, base64) => {
          const data = new DataTransfer();
          data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'proof.png', { type: 'image/png' }));
          target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        }, PNG);
        const preview = sheet.locator('[data-sheet-upload] img');
        await sheet.locator('[data-sheet-scroll]').evaluate(el => el.scrollTop = el.scrollHeight);
        await expect(preview).toBeVisible();
        const sentImage = Buffer.from((await preview.getAttribute('src'))!.split(',')[1]!, 'base64');
        if (one.kind === 'run') {
          for (const theme of ['dark', 'light'] as const) {
            await invoke(page, 'settings.set', { theme });
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await page.screenshot({ path: join(REPO_ROOT, 'test-results', 'rw10-g10', `sheet-${direct ? 'direct' : 'relay'}-${theme}.png`) });
          }
        }
        await sheet.getByRole('button', { name: SHEET_WORDS.send(3), exact: true }).click();
        await quoting(expect.poll(() => inboxOnB(b, one.engine).length, { timeout: 60_000, message: 'B’s inbox holds the Send' }).toBe(3), s.said);
        const lines = inboxOnB(b, one.engine);
        const path = `uploads/store-${createHash('sha256').update(sentImage).digest('hex')}.png`;
        expect(lines[2]!.images).toEqual([path]);
        expect(readFileSync(join(b.sminosHome, 'sheet', one.engine, path)).equals(sentImage)).toBe(true);
        expect(lines.map((l) => [l.kind, l.id, l.by, l.picks ?? [], l.text ?? ''])).toEqual([
          ['answer', 'q1', 'maws', ['Passkeys'], ''],
          ['answer', 'q2', 'maws', ['Yes'], ''],
          ['answer', 'q3', 'maws', [], 'Nothing here yet.'],
        ]);
        expect(lines.every((l) => /^maws-[0-9a-f-]{36}$/.test(l.key)) && new Set(lines.map((l) => l.key)).size === 3, `three keys the window minted: ${lines.map((l) => l.key).join(', ')}`).toBe(true);
        await quoting(expect(sheet.getByText(SHEET_QUEUED), 'each card reads its answer queued').toHaveCount(3, { timeout: 60_000 }), s.said);

        await sheet.locator('[data-sheet-question="q1"]').getByRole('button', { name: SHEET_WORDS.takeBack, exact: true }).click();
        await quoting(expect.poll(() => inboxOnB(b, one.engine).length, { timeout: 60_000, message: 'the take-back reaches B’s inbox' }).toBe(4), s.said);
        expect(inboxOnB(b, one.engine).at(-1)).toMatchObject({ kind: 'retract', by: 'maws', target: lines[0]!.key });
      });
    }
    expect(s.a.consoleErrors()).toEqual([]);
  } finally {
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// RW10 G1 (docs/doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md): what a terminal session of B's asks
// is on A's lists and is answered there with the session opened nowhere on A, is one item once it is opened, and A says
// that nothing waits only while B says so. Its bridge is the fake one, on B; the answers pass B's endpoint and sminos.
const ASKING = { engine: 'b0c0d0e0-0000-4000-8000-0000000000f1', title: 'B’s terminal session that asks', launch: 'L-terminal-asks' };
const NOTHING_WAITS = 'Nothing needs you right now.';
for (const direct of [false, true]) {
  test(`G1: a terminal session on B asks, and is answered from A without being opened, ${direct ? 'straight to B' : 'through the hub'}; one item once it is opened; and nothing is said to wait for nobody while B is silent`, async () => {
    test.setTimeout(300_000);
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-asks-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-asks-'));
    const held: Held = { scene: null, a: null };
    const shots = join(REPO_ROOT, 'test-results', 'rw10-g1');
    let terminal: TerminalSession | null = null;
    try {
      const checkout = join(root, 'b-asks');
      mkdirSync(checkout);
      git(checkout, 'init', '-q', '-b', 'trunk');
      const rows = [terminalRow(1, 'user', 'Tidy this folder.', checkout), terminalRow(2, 'assistant', 'I will look first.', checkout)].map((row) => ({ ...row, sessionId: ASKING.engine }));
      const paths = { claudeConfigDir: '', sminosHome: '' };
      const scene = (held.scene = await startRemoteScene({
        scratch: join(root, 'scene'),
        aUserData,
        directPipe: direct,
        b: { prepare: (at) => { Object.assign(paths, at); void seedTranscript(at.claudeConfigDir, checkout, ASKING.engine, rows); } },
      }));
      const { b } = scene;
      const registry = (pid: number) => join(paths.claudeConfigDir, 'sessions', `${pid}.json`);
      mkdirSync(join(paths.claudeConfigDir, 'sessions'), { recursive: true });
      const { bridge } = (terminal = await terminalSession({
        store: { addRegistryRecord: async (pid: number, record: unknown) => (writeFileSync(registry(pid), JSON.stringify(record)), registry(pid)), removeRegistryRecord: async (pid: number) => rmSync(registry(pid), { force: true }) } as never,
        sminosHome: paths.sminosHome, sessionId: ASKING.engine, cwd: checkout, bridge: { launch: ASKING.launch },
      }));
      // B's sminos hands an answer to the session's bridge, which settles the request
      const answers: Array<{ rpc: string; args: Record<string, unknown>; context?: Record<string, unknown> }> = [];
      let proposed: { request: string; tool: string; input: { plan: string } } | undefined;
      scene.sminos.laneA(PROJECT, {
        raised: () => proposed,
        engine: ASKING.engine, title: ASKING.title, cwd: checkout, owners: [scene.member], launch: ASKING.launch, main: rows, agents: {}, subagents: [], capabilities: FULL_CAPABILITIES,
        rpc(command) {
          answers.push(command);
          bridge.settle(String((command.args.digest as { request: string }).request), 'other', command.args.decision === 'deny' ? 'deny' : 'allow');
          return { state: 'done', result: {} };
        },
      });

      const a = (held.a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(direct), MAWS_MACHINE_NAME: 'A' } }));
      keepMainLines(a);
      const { page } = a;
      page.setDefaultTimeout(30_000);
      const address = addressOf(b.ref, ASKING.engine);
      const said = async () => `${mainSaid(page)}\nto B's sminos: ${JSON.stringify(answers)}\n${scene.sminos.said().slice(-2500)}\nA shows: ${(await page.locator('body').innerText()).slice(0, 4000)}\nB's log:\n${b.log().slice(-3000)}`;
      const nothing = sidebarOf(page).getByText(NOTHING_WAITS, { exact: true });
      const silent = sidebarOf(page).getByText(`${B_NAME} hasn’t reported`);
      /** How long after `act` the page first has what `css` names, by the page's own watch on itself (its window may be hidden, so no frame is waited for). */
      const drawn = async (act: () => unknown, css: string): Promise<number> => {
        await page.evaluate((selector) => {
          const at = window as unknown as { drawnAt: number | null };
          at.drawnAt = null;
          const watch = new MutationObserver(() => {
            if (document.querySelector(selector) === null) return;
            at.drawnAt = Date.now();
            watch.disconnect();
          });
          watch.observe(document.body, { childList: true, subtree: true, attributes: true });
        }, css);
        const from = Date.now();
        await act();
        const at = () => page.evaluate(() => (window as unknown as { drawnAt: number | null }).drawnAt);
        await expect.poll(at, { timeout: 60_000, intervals: [50] }).not.toBeNull();
        return (await at())! - from;
      };
      const shoot = async (name: string, again?: () => Promise<void>) => {
        if (direct) return;
        for (const theme of ['dark', 'light'] as const) {
          await invoke(page, 'settings.set', { theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await again?.();
          await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
        }
      };
      const badge = async (says: string) => { if (process.platform === 'darwin') await expect.poll(() => dockBadge(a.app), { timeout: 30_000 }).toBe(says); };
      const measured: Record<string, number> = {};
      const waits = `[data-region="sidebar"] [data-place="attention"][data-menu="session:${address}"]`;

      await test.step('nothing is said to wait for nobody before B has said so', async () => {
        await showView(page, 'Attention');
        await quoting(expect(nothing).toBeVisible({ timeout: 60_000 }), said);
        expect((await machineOf(page, b.ref))?.state).toBe('up');
        await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === ASKING.engine), { timeout: 60_000, message: 'B’s terminal session is a row of A’s' }).toBe(true);
      });

      await test.step('a permission: under Needs attention, and allowed from its card there', async () => {
        // B follows the terminal's bridge already: what is timed is one request, not B's first look at it
        const asB = async () => (await b.request<{ states: { bridge: string }[] }>('laneA.list')).states.map((state) => state.bridge);
        console.log(`[e2e-remote] G1 bridge at the start: ${JSON.stringify(await asB())}`);
        await expect.poll(asB, { timeout: 30_000 }).toEqual(['live']);
        measured.permission = await quoting(drawn(() => bridge.raise({ request: 'toolu_ls', tool: 'Bash', input: { command: 'ls -la' } }), waits), said);
        await expect(waitingRow(page, address, 'Needs approval')).toBeVisible();
        await badge('1');
        const card = page.getByRole('dialog', { name: ASKING.title });
        const hovered = async () => {
          await page.mouse.move(700, 400); // a change of theme can close it
          await expect(card).toHaveCount(0);
          await waitingRow(page, address).hover();
          await quoting(expect(card.getByRole('button', { name: 'Allow once', exact: true })).toBeEnabled({ timeout: 30_000 }), said);
        };
        await hovered();
        await quoting(expect(card.getByText('ls -la')).toBeVisible({ timeout: 30_000 }), said);
        await shoot('card-of-an-unopened-session', hovered);
        await card.getByRole('button', { name: 'Allow once', exact: true }).click();
        await quoting(expect.poll(() => answers.length, { timeout: 30_000 }).toBe(1), said);
        expect(answers[0]).toMatchObject({ rpc: 'decide', args: { session: ASKING.engine, decision: 'allow', digest: { request: 'toolu_ls', tool: 'Bash' } }, context: { lane: 'A', launch: ASKING.launch } });
        await page.mouse.move(700, 400);
        await quoting(expect(waitingRow(page, address), 'answered').toHaveCount(0, { timeout: 30_000 }), said);
        await badge('');
      });

      const QUESTION = 'Which folder first?';
      await test.step('a question: answered under Questions on Fleet, the session still opened nowhere', async () => {
        bridge.raise({ request: 'toolu_q', tool: 'AskUserQuestion', input: { questions: [{ question: QUESTION, header: 'Order', multiSelect: false, options: [{ label: 'Source', description: 'src' }, { label: 'Docs', description: 'docs' }] }] } });
        await fleetRow(page).click();
        await page.locator('[data-fleet-bar]').filter({ visible: true }).getByRole('button', { name: /^Questions/ }).click();
        const asked = page.locator('[data-asked]');
        await quoting(expect(asked.getByText(QUESTION).first()).toBeVisible({ timeout: 30_000 }), said);
        await shoot('question-of-an-unopened-session');
        await asked.getByRole('radio', { name: 'Docs', exact: true }).click();
        await asked.getByRole('button', { name: 'Send answer', exact: true }).click();
        await quoting(expect.poll(() => answers.length, { timeout: 30_000 }).toBe(2), said);
        expect(answers[1]).toMatchObject({ rpc: 'answer', args: { answers: { [QUESTION]: 'Docs' }, digest: { request: 'toolu_q' } } });
        await quoting(expect(asked.getByText('Answered', { exact: true })).toBeVisible({ timeout: 30_000 }), said);
        expect(await mainTabs(page).filter({ hasText: ASKING.title }).count()).toBe(0);
        await backToTabs(page);
      });

      if (process.env.RW_DAY === 'current') await test.step('G12: a plan follows the question, settled only by the terminal’s own Implement', async () => {
        const plan = 'Read the docs before changing the source.';
        proposed = { request: 'toolu_plan', tool: 'ExitPlanMode', input: { plan } };
        bridge.raise(proposed);
        await showView(page, 'Attention');
        const review = waitingRow(page, address, 'Plan review');
        await expect(review).toHaveCount(1, { timeout: 30_000 });
        await expect(mainTabs(page).filter({ hasText: ASKING.title })).toHaveCount(0);
        await review.click();
        await page.mouse.move(700, 20);
        const card = main(page).getByRole('group', { name: 'Plan review' });
        const implement = card.getByRole('button', { name: 'Implement', exact: true });
        await expect(card).toContainText(plan, { timeout: 30_000 });
        await quoting(expect(implement).toBeEnabled({ timeout: 15_000 }), said);
        await shoot('terminal-plan');
        await implement.click();
        await quoting(expect.poll(() => answers.length, { timeout: 12_000 }).toBe(3), said);
        expect(answers[2]).toMatchObject({ rpc: 'decide', args: { decision: 'allow', digest: { request: 'toolu_plan' } } });
        await page.mouse.move(700, 400);
        proposed = undefined;
        await expect(review).toHaveCount(0);
      });

      await test.step('two at once, and the session opened: each is there once, answered there and at its terminal', async () => {
        bridge.raise({ request: 'toolu_a', tool: 'Bash', input: { command: 'rm notes.txt' } });
        bridge.raise({ request: 'toolu_b', tool: 'Bash', input: { command: 'touch notes.md' } });
        await showView(page, 'Attention');
        await quoting(expect(waitingRow(page, address)).toHaveCount(1, { timeout: 30_000 }), said);
        await waitingRow(page, address).click();
        await quoting(expect(page.getByText('touch notes.md').first()).toBeVisible({ timeout: 60_000 }), said);
        const listed = (await showSessionCards(page)).getByRole('region', { name: 'Waiting for you', exact: true });
        for (const command of ['rm notes.txt', 'touch notes.md']) await quoting(expect(listed.getByText(command, { exact: true }), command).toHaveCount(1), said);
        await quoting(expect(main(page).getByRole('group', { name: 'Approval needed' }), 'the pane asks the first').toHaveCount(1), said);
        await expect(listHeading(page, 'Needs attention')).toHaveAccessibleName('Needs attention, 1');
        bridge.settle('toolu_b', 'terminal', 'allow');
        bridge.settle('toolu_a', 'terminal', 'allow');
        await quoting(expect(waitingRow(page, address)).toHaveCount(0, { timeout: 30_000 }), said);
      });

      await test.step('B out of reach: it is named, and nothing is said to wait for nobody, until it has reported again', async () => {
        await showView(page, 'Attention');
        await composerOf(page).click(); // a row that was pressed keeps its place until the keyboard is elsewhere
        await quoting(expect(nothing).toBeVisible({ timeout: 60_000 }), said);
        const ways = [scene.aHub, ...(scene.aDirect === null ? [] : [scene.aDirect])];
        const from = Date.now();
        for (const way of ways) way.cut();
        await quoting(expect(nothing).toHaveCount(0, { timeout: 60_000 }), said);
        await quoting(expect(silent).toBeVisible({ timeout: 60_000 }), said);
        measured.named = Date.now() - from;
        await menu(a.app, 'attention.next');
        await expect(page.locator('[data-toast-viewport]').getByText(`Nothing needs you, but ${B_NAME} hasn’t reported.`).first(), 'the jump key says it').toBeVisible();
        await shoot('not-reported');
        await fleetRow(page).click();
        await page.locator('[data-fleet-bar]').filter({ visible: true }).getByRole('button', { name: /^Questions/ }).click();
        await expect(page.getByText('No questions here yet.').filter({ visible: true })).toContainText(`${B_NAME} hasn’t reported, so one may be waiting there.`);
        await expect(page.getByText('No question waits for you.')).toHaveCount(0);
        await shoot('not-reported-questions');
        await backToTabs(page);
        await showView(page, 'Attention');
        bridge.raise({ request: 'toolu_late', tool: 'Bash', input: { command: 'ls docs' } });
        for (const way of ways) way.restore();
        await quoting(expect(waitingRow(page, address, 'Needs approval'), 'what it asked meanwhile').toBeVisible({ timeout: 90_000 }), said);
        await expect(silent).toHaveCount(0);
      });

      await test.step('B started again: what waits there waits here again, and it alone', async () => {
        await b.restart();
        await quoting(expect(waitingRow(page, address, 'Needs approval')).toBeVisible({ timeout: 90_000 }), said);
        await expect(silent).toHaveCount(0, { timeout: 30_000 });
        bridge.settle('toolu_late', 'terminal', 'allow');
        await quoting(expect(waitingRow(page, address)).toHaveCount(0, { timeout: 30_000 }), said);
        await quoting(expect(nothing).toBeVisible({ timeout: 60_000 }), said);
      });
      console.log(`[e2e-remote] G1 ${direct ? 'direct' : 'relay'} ${JSON.stringify(measured)}`);
      expect(a.consoleErrors()).toEqual([]);
    } finally {
      await held.a?.cleanup();
      await terminal?.close();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// RW10 G12. A question and its plan come before anyone opens the chat. The answer from Fleet,
// then the plan's approval and the picture from the chat must reach the same original engine.
if (process.env.RW_DAY === 'current') for (const direct of [false, true]) test(`G12: one request leads to another on B, ${direct ? 'direct' : 'relay'}`, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-day-')));
  const aUserData = join(root, 'a');
  mkdirSync(aUserData);
  const held: Held = { scene: null, a: null };
  const journal = new SideJournal(PLACE_SESSION, join(root, 'b-checkout'));
  const question = 'Which chart should I check?';
  const plan = 'Compare the chart with the logbook.';
  const agent = 'a10c0ffee10c0ffe1';
  journal.turn('I found two charts.');
  const turn = journal.prompt();
  journal.permission(turn, 'AskUserQuestion', { questions: [{ question, header: 'Chart', multiSelect: false,
    options: [{ label: 'East', description: 'Morning' }, { label: 'West', description: 'Evening' }] }] });
  journal.plan(plan, 'default');
  journal.reply(turn, 'Send the chart.');
  journal.completed(turn);
  const next = journal.prompt();
  const job = journal.agent(agent, 'Read the chart');
  journal.reply(next, 'An agent is reading it.');
  journal.completed(next);
  journal.read({ subtype: 'stop_task', task_id: agent }, {});
  job.completed('The chart is closed.');
  try {
    const { b, page, app, sendOnB } = await laneBOpened({ root, aUserData, direct, journal, first: 'Look for the charts.',
      firstReply: 'I found two charts.', title: 'Survey', transcript: true, open: false }, held);
    const address = addressOf(b.ref, app);
    const theme = direct ? 'light' : 'dark';
    const shot = (step: string) => page.screenshot({ path: join(REPO_ROOT, 'test-results', 'rw-day', step + '-' + theme + '.png') });
    await invoke(page, 'settings.set', { theme });
    await expect.poll(async () => (await machineOf(page, b.ref))?.carrier, { timeout: 60_000 }).toBe(direct ? 'direct' : 'relay');
    await showView(page, 'Attention');
    await sendOnB('Please check one.');
    await expect(waitingRow(page, address, 'Question')).toHaveCount(1, { timeout: 30_000 });
    await fleetRow(page).click();
    await page.locator('[data-fleet-bar]:visible').getByRole('button', { name: /^Questions/ }).click();
    const asked = page.locator('[data-asked]');
    await expect(asked.getByText(question).first()).toBeVisible();
    await asked.getByRole('radio', { name: 'West', exact: true }).click();
    await shot('question');
    await asked.getByRole('button', { name: 'Send answer', exact: true }).click();
    const said = async () => `${(await page.locator('body').innerText()).slice(0,3000)}\nB writes: ${JSON.stringify(await writtenOnB(b,app)).slice(-1800)}\n${b.log().slice(-1200)}`;
    await quoting(expect(asked.getByText('Answered', { exact: true })).toBeVisible({ timeout: 15_000 }), said);
    await backToTabs(page);
    await showView(page, 'Attention');
    const review = waitingRow(page, address, 'Plan review');
    await quoting(expect(review).toHaveCount(1, { timeout: 15_000 }), said);
    expect(await mainTabs(page).filter({ hasText: 'Survey' }).count()).toBe(0);
    await review.click();
    await page.mouse.move(700, 20);
    const card = main(page).getByRole('group', { name: 'Plan review' });
    await expect(card).toContainText(plan, { timeout: 30_000 });
    await shot('plan');
    await card.getByRole('button', { name: /^Implement/ }).first().click();
    await expect(chatText(page, 'Send the chart.').first()).toBeVisible({ timeout: 30_000 });
    await expect(waitingRow(page, address)).toHaveCount(0);
    await composerOf(page).click();
    await pastePng(page);
    await expect(main(page).getByRole('list', { name: 'attachments' }).getByText('shot.png')).toBeVisible();
    await page.keyboard.type('Here is the chart.');
    await shot('picture');
    await page.keyboard.press('Enter');
    await expect(chatText(page, 'An agent is reading it.').first()).toBeVisible({ timeout: 30_000 });
    await openSurface(page, 'Agents');
    const panel = page.locator('[data-region="panel"]');
    await panel.locator(`[data-agent-row="${agent}"]`).click();
    await panel.getByRole('button', { name: 'Stop agent', exact: true }).click();
    await shot('stop');
    await page.getByRole('dialog').getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(async () => (await controlsOnB(b, app)).filter(command => command === 'stop_task').length, { timeout: 30_000 }).toBe(1);
    const frames = await writtenOnB(b, app);
    expect(frames.filter(frame => frame.type === 'user' && JSON.stringify(frame.message).includes('image/png'))).toHaveLength(1);
    expect(frames.filter(frame => frame.type === 'control_response' && JSON.stringify(frame).includes('West'))).toHaveLength(1);
  } finally {
    held.transcript?.();
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

// RW10 G5. The answers for both sessions, and for the same query across a cut and a restart, come over the real link.
// Only the last pictures stand in for the outcomes that depend on an older build, a slow read or an index failure.
for (const direct of [true, false]) test(`Find it: both sessions on another machine, over the ${direct ? 'direct link' : 'relay'}`, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-find-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-find-'));
  const held: Held = { scene: null, a: null };
  try {
    const cwd = join(root, 'b-checkout');
    const firstReply = 'The breakwater needs another survey.';
    const secondReply = 'I measured the breakwater at low tide.';
    const journal = new SideJournal(PLACE_SESSION, cwd);
    journal.turn(firstReply);
    const terminal = [terminalRow(1, 'user', 'Check the tide tables.', cwd), terminalRow(2, 'assistant', secondReply, cwd)];
    const { scene, b, page, electron, app, bProject } = await laneBOpened({
      root, aUserData, journal, first: 'Read the coastal survey.', firstReply, title: 'Coastal survey', transcript: true, open: false, search: { terminal, direct },
    }, held);
    scene.sminos.laneA(bProject, { engine: PANEL_TERMINAL.engine, title: 'Tide tables', cwd, owners: [scene.member], launch: PANEL_TERMINAL.launch, main: terminal, agents: {}, subagents: [] });
    const link = async () => (await machineOf(page, b.ref))?.carrier;
    const up = () => expect.poll(link, { timeout: 60_000 }).toBe(direct ? 'direct' : 'relay');
    await up();
    const ready = () => expect.poll(async () => (await rowsOf(page)).filter((row) => row.machine === b.ref && [app, PANEL_TERMINAL.engine].includes(row.session)).length, { timeout: 60_000 }).toBe(2);
    await ready();
    type Reply = { hits: { appSessionId: string; place?: { conversation: string; message: string } }[] };
    const query = 'breakwater';
    const read = () => invoke<Reply>(page, 'session.search', { query, terminal: true, places: true }, b.ref);
    await expect.poll(async () => (await read()).hits.map((h) => h.place?.conversation).sort(), { timeout: 60_000, message: 'both public message ids from B’s index' }).toEqual([PLACE_SESSION, PANEL_TERMINAL.engine].sort());
    const start = Date.now();
    const local = await invoke<Reply>(page, 'session.search', { query, places: true });
    expect(local.hits).toHaveLength(0);
    const remoteStart = Date.now();
    const reply = await read();
    expect(reply.hits.find((hit) => hit.appSessionId === PANEL_TERMINAL.engine)?.place?.message).toBe(terminal[1]!.uuid);
    console.log('[rw10-g5]', { direct, localMs: remoteStart - start, remoteMs: Date.now() - remoteStart, bytes: Buffer.byteLength(JSON.stringify(reply)) });
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    const input = palette.getByRole('combobox');
    const search = async () => {
      await menu(electron, 'palette.open');
      await expect(input).toBeFocused();
      await palette.getByRole('button', { name: 'Conversations' }).click();
      await input.fill(query);
      await expect(palette.getByRole('option')).toHaveCount(2, { timeout: 30_000 });
    };
    const shots = join(REPO_ROOT, 'test-results', 'rw10-g5');
    const picture = async (name: string) => {
      if (direct) return;
      for (const theme of ['dark', 'light'] as const) {
        await invoke(page, 'settings.set', { theme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
      }
    };
    for (const [index, words] of [firstReply, secondReply].entries()) {
      await search();
      if (!index) await picture('hits');
      await palette.getByRole('option').filter({ hasText: words }).click();
      await expect(main(page).locator('[data-landed]').filter({ hasText: words })).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => page.evaluate(() => (CSS.highlights as unknown as Map<string, Set<Range>>).get('transcript-place')?.size ?? 0)).toBe(1);
      await picture(index ? 'terminal' : 'app');
    }
    await search();
    await input.fill('lighthouse');
    const earlier = palette.getByRole('option').filter({ hasText: PAST_REPLY });
    await expect(earlier).toContainText('Ended', { timeout: 30_000 });
    await picture('ended');
    await earlier.click();
    await expect(main(page).locator('[data-landed]').filter({ hasText: PAST_REPLY })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => (CSS.highlights as unknown as Map<string, Set<Range>>).get('transcript-place')?.size ?? 0)).toBe(1);
    await expect(main(page).getByRole('heading', { name: 'Read the logbook.' })).toBeVisible();
    await picture('earlier');
    await search();
    scene.aDirect?.cut();
    scene.aHub.cut();
    await expect(palette.getByRole('status')).toContainText(B_NAME, { timeout: 60_000 });
    await expect(palette.getByText('Nothing matches')).toHaveCount(0);
    await expect(palette.getByText('No matches so far')).toBeVisible();
    await picture('away');
    scene.aDirect?.restore();
    scene.aHub.restore();
    await up();
    await expect(palette.getByRole('option')).toHaveCount(2, { timeout: 30_000 });
    if (direct) return;
    await b.restart();
    await up();
    await ready();
    await input.fill('breakwater ');
    await expect(palette.getByRole('option')).toHaveCount(2, { timeout: 30_000 });
    await input.fill('albatross');
    await expect(palette.getByText('Nothing matches')).toBeVisible({ timeout: 30_000 });
    await picture('empty');
    await page.keyboard.press('Escape');
    await menu(electron, 'palette.open');
    await expect(input).toBeFocused();
    await expect(palette.getByRole('group', { name: 'Recent' })).toContainText('Tide tables');
    await expect(palette.getByRole('group', { name: 'Recent' })).toContainText('@B');
    await picture('recent');
    await palette.getByRole('button', { name: 'Conversations' }).click();
    await electron.evaluate(({ ipcMain }, machine) => {
      type Handler = (event: unknown, input: { query: string }, to: string) => Promise<unknown>;
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
      const key = 'maws:cmd:session.search';
      const read = handlers.get(key)!;
      handlers.set(key, async (event, input, to) => {
        if (machine !== to) return read(event, input, to);
        if (input.query === 'headland') await new Promise((resolve) => setTimeout(resolve, 6000));
        if (input.query === 'beach') return { ok: false, error: { code: 'host_unavailable', message: 'not offered', issues: { refusal: 'not-offered' } } };
        if (input.query === 'harbour') return { ok: false, error: { code: 'timeout', message: 'late' } };
        return { ok: true, value: { hits: [], indexing: input.query === 'dunes', incomplete: input.query === 'coast' } };
      });
    }, b.ref);
    for (const [word, state] of [['headland', 'Still searching'], ['dunes', 'Indexing'], ['coast', 'aren’t indexed'], ['beach', 'newer MAWS'], ['harbour', 'Search failed']] as const) {
      await input.fill(word);
      await expect(palette.getByRole('status')).toContainText(state);
      await picture(word);
    }
  } finally {
    held.transcript?.();
    await held.a?.cleanup();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// RW10 G3 (docs/doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md; docs/protocol/session-summaries.md):
// B's sessions followed from A without being opened, of both kinds: which failed, which finished and waits to be read, what
// runs in one, what each last said, in the sidebar, on the card, on Fleet and under Recent; a turn that ends there told as
// one here; a reply from the card, to one at rest, which only the Send wakes; and what isn't known drawn as not known.
const TOLD = {
  works: { engine: 'b0c0d0e0-0000-4000-8000-0000000001a1', title: 'Sort the invoices', first: 'Sort the invoices', says: 'I have an agent reading them.' },
  fails: { engine: 'b0c0d0e0-0000-4000-8000-0000000001a2', title: 'Move the archive', first: 'Move the archive', why: 'The disk of the archive is full.' },
  rests: { engine: 'b0c0d0e0-0000-4000-8000-0000000001a3', title: 'Name the folders', first: 'Name the folders', says: 'They are named after the clients.' },
  terminal: { engine: 'b0c0d0e0-0000-4000-8000-0000000001a4', title: 'Tidy the desk folder', says: 'The desk folder is tidy.', launch: 'L-terminal-told' },
};
const AGENT_DONE = 'The invoices are sorted.';
const WOKEN = 'Named again, by year.';
type Told = { tag: string; session: string; delivery: string };

async function toldScene(opts: { root: string; aUserData: string; direct: boolean; env?: Record<string, string> }, held: Held & { terminal?: TerminalSession | null }) {
  const checkout = join(opts.root, 'b-checkout');
  const journals = join(opts.root, 'journals');
  for (const dir of [checkout, journals]) mkdirSync(dir);
  git(checkout, 'init', '-q', '-b', 'invoices');
  git(checkout, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'first');
  const works = new SideJournal(TOLD.works.engine, checkout);
  const asked = works.prompt();
  const agent = works.agent('a000000000000001', 'Read the invoices');
  works.reply(asked, TOLD.works.says);
  works.completed(asked);
  const next = works.prompt();
  agent.completed('All of them are read.');
  works.reply(next, AGENT_DONE);
  works.completed(next);
  works.turn('By year, then.');
  const fails = new SideJournal(TOLD.fails.engine, checkout);
  fails.failedTurn(TOLD.fails.why);
  const rests = new SideJournal(TOLD.rests.engine, checkout);
  rests.turn(TOLD.rests.says);
  const woken = new SideJournal(TOLD.rests.engine, checkout, [], 1);
  woken.turn(WOKEN);
  const fixtures = [works, fails, rests, woken].map((journal, n) => journal.write(journals, `launch-${n}`)).join(',');
  const rows = [terminalRow(1, 'user', TOLD.terminal.title, checkout), terminalRow(2, 'assistant', TOLD.terminal.says, checkout)].map((row, n) => ({ ...row, gitBranch: 'invoices', sessionId: TOLD.terminal.engine, timestamp: new Date(Date.now() - (30 - n) * 60_000).toISOString() }));
  const paths = { claudeConfigDir: '', sminosHome: '' };
  const scene = (held.scene = await startRemoteScene({
    scratch: join(opts.root, 'scene'),
    aUserData: opts.aUserData,
    directPipe: opts.direct,
    b: {
      root: '/tmp', // as laneBOpened's
      env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixtures, DISABLE_AUTOUPDATER: '1', ...opts.env },
      prepare: (at) => {
        Object.assign(paths, at);
        writeFileSync(join(at.claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
        writeFileSync(join(at.claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        void seedTranscript(at.claudeConfigDir, checkout, TOLD.terminal.engine, rows);
      },
    },
  }));
  const { b } = scene;
  await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
  const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
  type Status = { process: string; turn: unknown; engineSessionId: string | null };
  const status = (app: string) => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
  const turnOver = async (app: string) => { const s = await status(app); return s !== null && s.process === 'ready' && s.turn === null; };
  const runs = async (app: string) => (await status(app))?.process === 'ready';
  const ends: (() => void)[] = [];
  held.transcript = () => ends.forEach((end) => end());
  const bProject = machineProjectId((await scene.org.chain()).org, B_NAME);
  const start = async (one: { engine: string; title: string; first: string }) => {
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    ends.push(goOnWithTranscript({ userData: b.userData, configHome: b.claudeConfigDir, directory: checkout, app, sessionId: one.engine, entrypoint: 'sdk-ts' }));
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: one.first, display: one.first }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    await expect.poll(() => turnOver(app), { timeout: 60_000, message: `${one.title}: its first turn ends\n${b.log().slice(-4000)}` }).toBe(true);
    await scene.sminos.list({ engine: one.engine, app, owners: [scene.member], project: bProject, title: one.title, cwd: checkout });
    return app;
  };
  const app = { works: await start(TOLD.works), fails: await start(TOLD.fails), rests: await start(TOLD.rests), terminal: TOLD.terminal.engine };
  await expect.poll(async () => (await b.request<{ conversation?: { mark: string | null } }>('session.status', { appSessionId: app.rests })).conversation?.mark ?? null, { timeout: 30_000 }).not.toBeNull();
  await b.request('session.stop', { appSessionId: app.rests, reason: 'archive' }); // as MAWS lets an idle one go: nobody stopped it
  await expect.poll(() => runs(app.rests), { timeout: 30_000 }).toBe(false);
  const registry = (pid: number) => join(paths.claudeConfigDir, 'sessions', `${pid}.json`);
  mkdirSync(join(paths.claudeConfigDir, 'sessions'), { recursive: true });
  const { bridge } = (held.terminal = await terminalSession({
    store: { addRegistryRecord: async (pid: number, record: unknown) => (writeFileSync(registry(pid), JSON.stringify(record)), registry(pid)), removeRegistryRecord: async (pid: number) => rmSync(registry(pid), { force: true }) } as never,
    sminosHome: paths.sminosHome, sessionId: TOLD.terminal.engine, cwd: checkout, bridge: { launch: TOLD.terminal.launch },
  }));
  const sent: { rpc: string; args: Record<string, unknown> }[] = []; // to the terminal's bridge, through sminos
  let pause: ((send: () => void) => void) | null = null;
  const hold = () => {
    const waiting: (() => void)[] = [];
    pause = send => { waiting.push(send); };
    return {
      ready: () => waiting.length > 0,
      release() {
        pause = null;
        waiting.forEach(send => send());
      },
    };
  };
  scene.sminos.laneA(PROJECT, { snapshot: send => pause ? pause(send) : send(), engine: TOLD.terminal.engine, title: TOLD.terminal.title, cwd: checkout, owners: [scene.member], launch: TOLD.terminal.launch, main: rows, agents: {}, subagents: [], capabilities: FULL_CAPABILITIES, rpc: (command) => (sent.push(command), { state: 'done', result: {} }) });
  const a = (held.a = await launchMaws({ userData: opts.aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(opts.direct), MAWS_MACHINE_NAME: 'A' } }));
  keepMainLines(a);
  const { page } = a;
  page.setDefaultTimeout(30_000);
  await page.evaluate(() => {
    const told: Told[] = ((window as unknown as { __told: Told[] }).__told = []);
    window.maws.on('attention.notified', (payload, from) => void told.push({ tag: String((payload as { attentionId: unknown }).attentionId), session: `${JSON.stringify(from ?? null)} ${(payload as { appSessionId: string }).appSessionId}`, delivery: (payload as { delivery: string }).delivery }));
  });
  const at = { works: addressOf(b.ref, app.works), fails: addressOf(b.ref, app.fails), rests: addressOf(b.ref, app.rests), terminal: addressOf(b.ref, app.terminal) };
  await expect.poll(async () => (await machineOf(page, b.ref))?.state ?? null, { timeout: 60_000, message: `A's link to B\n${mainSaid(page)}` }).toBe('up');
  for (const id of Object.values(app)) await expect.poll(async () => (await rowsOf(page)).some((row) => row.machine === b.ref && row.session === id), { timeout: 60_000, message: `${id} is a row of A's\n${mainSaid(page)}` }).toBe(true);
  const told = () => page.evaluate(() => (window as unknown as { __told: Told[] }).__told);
  const said = async () => `${mainSaid(page)}\nA shows: ${(await page.locator('body').innerText()).slice(0, 5000)}\nnotices: ${JSON.stringify(await told())}\nB's log:\n${b.log().slice(-3000)}`;
  /** The hover card of a session's sidebar row. */
  const card = async (key: keyof typeof at) => {
    const dialog = page.getByRole('dialog', { name: TOLD[key].title });
    await page.mouse.move(900, 500);
    // one that is written in stays with the pointer gone; the first Escape is a notice's, where one is up
    await expect(async () => {
      if ((await page.locator('[data-hover-card]').count()) > 0) await page.keyboard.press('Escape');
      await expect(page.locator('[data-hover-card]')).toHaveCount(0, { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await sessionRow(page, at[key]).hover();
    await quoting(expect(dialog).toBeVisible({ timeout: 15_000 }), said);
    return dialog;
  };
  /** What its engine was asked in this launch of it. */
  const wrote = async (key: 'works' | 'rests') => (await writtenOnB(b, app[key])).flatMap(({ type, message }) => (type !== 'user' ? [] : [typeof message?.content === 'string' ? message.content : ((message?.content as { text?: string }[])[0]?.text ?? '')]));
  return { scene, b, a, page, app, at, bridge, told, said, card, runs, turnOver, sent, wrote, hold };
}

for (const direct of [false, true]) {
  test(`RW10 G3: B’s sessions followed from A without being opened, ${direct ? 'straight to B' : 'through the hub'}: failed, finished, at work, what each last said, a turn’s end told once, and a reply that alone wakes`, async () => {
    test.setTimeout(420_000);
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-told-')));
    const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-told-'));
    const held: Held & { terminal?: TerminalSession | null } = { scene: null, a: null };
    try {
      const s = await toldScene({ root, aUserData, direct }, held);
      const { page, at, app, b } = s;
      const shots = join(REPO_ROOT, 'test-results', 'rw10-g3');
      mkdirSync(shots, { recursive: true });
      const shoot = async (name: string, again?: () => Promise<unknown>) => {
        if (direct) return;
        for (const theme of ['dark', 'light'] as const) {
          await invoke(page, 'settings.set', { theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await again?.();
          await page.waitForTimeout(400);
          await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
        }
      };
      const row = (key: keyof typeof at) => sessionRow(page, at[key]);
      const marks = async (key: keyof typeof at) => row(key).getByRole('img').first().getAttribute('aria-label', { timeout: 5_000 }).catch(() => null);
      /** What B holds of it, for a mark that is another. */
      const onB = async (key: keyof typeof at) => {
        const { person, unread, lastSeen, updatedAt, holder } = (await b.request<Partial<SessionRecord> | null>('session.get', { appSessionId: app[key] })) ?? {};
        return `B holds of it: ${JSON.stringify({ person, unread, lastSeen, updatedAt, holder })}`;
      };
      const isMarked = (key: keyof typeof at, says: string | RegExp, message?: string) => quoting(expect.poll(() => marks(key), { timeout: 150_000, message }).toMatch(typeof says === 'string' ? new RegExp(`^${says}$`) : says), async () => `${await onB(key)}\n${await s.said()}`);
      const noticesOf = async (key: keyof typeof at) => (await s.told()).filter(({ session }) => session.includes(app[key])).length;
      await expandMachine(page, b.ref);
      await isMarked('fails', 'Stopped on an error');
      await isMarked('works', 'Running');
      await isMarked('rests', 'Wrote to you');
      await isMarked('terminal', 'Wrote to you');
      await expect(row('terminal'), 'when it last did something, not when it was listed').toContainText('29m');
      await shoot('sidebar');
      const says: Record<keyof typeof at, string[]> = {
        works: ['⎇ invoices', 'Waits for a subagent', TOLD.works.says],
        fails: ['⎇ invoices', 'The turn ended with an error'],
        rests: ['⎇ invoices', TOLD.rests.says],
        terminal: ['⎇ invoices', 'Running in Terminal', TOLD.terminal.says],
      };
      for (const key of ['works', 'fails', 'rests', 'terminal'] as const) {
        const card = await s.card(key);
        for (const words of says[key]) await quoting(expect(card.getByText(words, { exact: true }), `${key}: ${words}`).toBeVisible({ timeout: 15_000 }), s.said);
        await expect(card.getByRole('textbox')).toBeVisible();
        await shoot(`card-${key}`, () => s.card(key));
      }
      await page.mouse.move(900, 500);
      await showView(page, 'Attention');
      await openEveryList(page);
      // `works` joins these, "still running", 30 s after its answer (ANSWER_MS): read before that
      await expect(listHeading(page, 'Needs attention')).toHaveAccessibleName('Needs attention, 3');
      await expect(listHeading(page, 'Working')).toHaveAccessibleName('Working, 1, 1 running');
      await shoot('lists');
      await fleetRow(page).click();
      const onFleet = page.locator('[data-fleet-session]').filter({ visible: true });
      await quoting(expect(onFleet).toHaveCount(4, { timeout: 30_000 }), s.said);
      for (const name of [/^Move the archive, Stopped on an error/, /^Tidy the desk folder, Wrote to you, .*29m$/, /^Name the folders, Wrote to you/, /^Sort the invoices, Running, .*1 subagent running/]) await expect(page.getByRole('row', { name })).toHaveCount(1);
      await shoot('fleet');
      for (const key of ['works', 'fails', 'rests', 'terminal'] as const) {
        await page.locator(`[data-fleet-session="${at[key]}"]`).first().click();
        await page.mouse.move(400, 700);
        const status = page.locator('[data-fleet-status]').filter({ visible: true });
        await quoting(expect(status.getByText('says' in TOLD[key] ? (TOLD[key] as { says: string }).says : 'The turn ended with an error').first()).toBeVisible({ timeout: 15_000 }), s.said);
        await expect(status.locator('[data-status-facts]')).toContainText({ works: '1 subagent running', fails: 'No subagents', rests: 'No subagents', terminal: 'Subagents not known' }[key]);
        await expect(status.getByRole('textbox')).toBeVisible();
        await shoot(`status-${key}`);
      }
      await backToTabs(page);
      await menu(s.a.app, 'palette.open');
      const recent = page.getByRole('dialog', { name: 'Command palette' }).getByRole('group', { name: 'Recent' });
      for (const { title } of Object.values(TOLD)) await expect(recent.getByRole('option', { name: title }), `Recent: ${title}`).toContainText(`@${B_NAME}`);
      await shoot('recent');
      await page.keyboard.press('Escape');
      expect(await s.told(), 'what was so when A started is told to nobody').toEqual([]);
      expect(await s.runs(app.rests), 'nothing A drew has started it').toBe(false);
      await showProjectList(page);

      await test.step('a turn that ends on B is told once, and its row and card say what came of it', async () => {
        await b.request('session.send', { appSessionId: app.works, content: 'Go on.' });
        await quoting(expect.poll(() => noticesOf('works'), { timeout: 60_000 }).toBe(1), s.said);
        await isMarked('works', 'Wrote to you');
        const card = await s.card('works');
        await quoting(expect(card.getByText(AGENT_DONE)).toBeVisible({ timeout: 30_000 }), s.said);
        await expect(card.getByTestId('hover-behind')).toHaveCount(0);
        await page.waitForTimeout(6_000);
        expect(await noticesOf('works')).toBe(1);
      });

      await test.step('a terminal session at work, and at rest again', async () => {
        s.bridge.emit({ type: 'turn', phase: 'start', turnId: 'told-1', agentId: null });
        await isMarked('terminal', /running$/);
        s.bridge.emit({ type: 'turn', phase: 'complete', turnId: 'told-1', agentId: null });
        await isMarked('terminal', 'Wrote to you');
      });

      await test.step('a reply from the card, to one at rest: writing starts nothing, the words stay, and Enter wakes it', async () => {
        await s.card('rests');
        const field = () => page.getByRole('dialog', { name: TOLD.rests.title }).getByRole('textbox', { name: `Reply to ${TOLD.rests.title}` });
        await field().click();
        await page.keyboard.type('By year, ');
        await page.waitForTimeout(4_000);
        expect(await s.runs(app.rests), 'written in, and it rests').toBe(false);
        await shoot('reply');
        await page.keyboard.press('Escape');
        const card = await s.card('rests');
        await expect(field(), 'the card closed and opened again').toHaveValue('By year, ');
        await field().click();
        await page.keyboard.press('End');
        await page.keyboard.type('please.');
        const from = Date.now();
        await page.keyboard.press('Enter');
        await quoting(expect.poll(() => s.runs(app.rests), { timeout: 60_000 }).toBe(true), s.said);
        await quoting(expect(card.getByText(WOKEN)).toBeVisible({ timeout: 60_000 }), s.said);
        console.log(`[g3] ${direct ? 'direct' : 'relay'}: the reply to one at rest, from Enter to its answer on the card: ${Date.now() - from} ms`);
        expect(await mainTabs(page).filter({ hasText: TOLD.rests.title }).count(), 'opened nowhere').toBe(0);
        expect(await s.wrote('rests'), 'once').toEqual(['By year, please.']);
      });

      await test.step('a reply to the terminal’s from the card', async () => {
        const gate = process.env.RW_DAY === 'current' ? s.hold() : null;
        const card = await s.card('terminal');
        const field = card.getByRole('textbox', { name: `Reply to ${TOLD.terminal.title}` });
        await field.click();
        await page.keyboard.type('Thank you.');
        if (gate) await expect.poll(gate.ready, { timeout: 15_000 }).toBe(true);
        await page.keyboard.press('Enter');
        if (gate) {
          await quoting(expect(card.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible({ timeout: 3500 }), s.said);
          await page.mouse.move(900, 500);
          await page.keyboard.press('Escape');
          await expect(card).toBeHidden({ timeout: 1500 });
          expect(s.sent).toHaveLength(0);
          gate.release();
        }
        await quoting(expect.poll(() => s.sent.length, { timeout: 30_000 }).toBe(1), s.said);
        expect(s.sent[0]).toMatchObject({ rpc: 'send', args: { session: TOLD.terminal.engine, text: 'Thank you.' } });
        if (!gate) await expect(card.getByText(`The terminal on ${B_NAME} has it`)).toBeVisible({ timeout: 15_000 });
      });

      await test.step('B out of hearing: its rows are as last heard, and the turn that ends meanwhile is told when it is back, once', async () => {
        s.bridge.emit({ type: 'turn', phase: 'start', turnId: 'told-2', agentId: null });
        await isMarked('terminal', /running$/);
        const ways = [s.scene.aHub, ...(s.scene.aDirect === null ? [] : [s.scene.aDirect])];
        for (const way of ways) way.cut();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 60_000 }).not.toBe('up');
        await isMarked('terminal', /when last heard$/);
        const card = await s.card('terminal');
        await expect(card.getByText(TOLD.terminal.says), 'its last words stay').toBeVisible();
        await expect(card.getByRole('textbox'), 'nothing can be sent there now').toHaveCount(0);
        await shoot('cut', () => s.card('terminal'));
        await b.request('session.send', { appSessionId: app.works, content: 'And now?' });
        await expect.poll(() => s.turnOver(app.works), { timeout: 60_000 }).toBe(true);
        for (const way of ways) way.restore();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 90_000 }).toBe('up');
        await quoting(expect.poll(() => noticesOf('works'), { timeout: 60_000 }).toBe(2), s.said);
        s.bridge.emit({ type: 'turn', phase: 'complete', turnId: 'told-2', agentId: null });
        await isMarked('terminal', 'Wrote to you');
        await isMarked('works', 'Wrote to you');
      });

      await test.step('B’s MAWS started again: the rows say the same, and nothing is told a second time', async () => {
        const before = await s.told();
        await b.restart();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state, { timeout: 90_000 }).toBe('up');
        await page.waitForTimeout(8_000);
        await isMarked('fails', 'Stopped on an error');
        await isMarked('works', 'Wrote to you');
        expect(await s.told()).toEqual(before);
      });

      await test.step('words left on the card are in its composer once it is opened', async () => {
        const card = await s.card('works');
        await card.getByRole('textbox', { name: `Reply to ${TOLD.works.title}` }).click();
        await page.keyboard.type('Then send them.');
        await page.keyboard.press('Escape');
        await row('works').click();
        await quoting(expect(composerOf(page)).toContainText('Then send them.', { timeout: 60_000 }), s.said);
      });
      expect(s.a.consoleErrors()).toEqual([]);
    } finally {
      held.transcript?.();
      await held.a?.cleanup();
      await held.terminal?.close();
      await held.scene?.stop();
      rmSync(aUserData, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('RW10 G3: a B from before says of its sessions what its listing does, and what it doesn’t say is not known', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-remote-told-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-ra-told-'));
  const held: Held & { terminal?: TerminalSession | null } = { scene: null, a: null };
  try {
    const s = await toldScene({ root, aUserData, direct: false, env: { MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.summaries' } }, held);
    const { page, at } = s;
    await expandMachine(page, s.b.ref);
    const card = await s.card('works');
    await expect(card.getByTestId('hover-answer'), 'its last words').toHaveCount(0);
    await page.mouse.move(900, 500);
    await fleetRow(page).click();
    await page.getByRole('searchbox', { name: 'Find a session' }).or(page.getByPlaceholder('Find a session')).first().fill(TOLD.works.title.slice(0, 8)); // nothing says that it runs: it has no row here until it is looked for
    await page.locator(`[data-fleet-session="${at.works}"]`).first().click();
    const status = page.locator('[data-fleet-status]').filter({ visible: true });
    await quoting(expect(status.locator('[data-status-facts]')).toContainText('Subagents not known', { timeout: 30_000 }), s.said);
    mkdirSync(join(REPO_ROOT, 'test-results', 'rw10-g3'), { recursive: true });
    const shoot = async (name: string) => {
      for (const theme of ['dark', 'light'] as const) {
        await invoke(page, 'settings.set', { theme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(REPO_ROOT, 'test-results', 'rw10-g3', `${name}-${theme}.png`) });
      }
    };
    await shoot('older-status');
    await backToTabs(page);
    // and a word for its state that this app doesn't know says nothing of whether it runs
    const project = machineProjectId((await s.scene.org.chain()).org, B_NAME);
    await s.scene.sminos.list({ engine: TOLD.works.engine, app: s.app.works, owners: [s.scene.member], project, title: TOLD.works.title, state: 'hibernating' });
    await quoting(expect(sessionRow(page, at.works).getByRole('img', { name: 'Open elsewhere, its state not known' })).toBeVisible({ timeout: 30_000 }), s.said);
    await expect((await s.card('works')).getByTestId('hover-too-old')).toHaveText('State not known. The MAWS on B is too old to say.');
    await shoot('older-unknown');
    await s.b.request('session.send', { appSessionId: s.app.works, content: 'Go on.' });
    await expect.poll(() => s.turnOver(s.app.works), { timeout: 60_000 }).toBe(true);
    const field = (await s.card('works')).getByRole('textbox', { name: `Reply to ${TOLD.works.title}` });
    await field.click();
    await page.keyboard.type('By year?');
    await page.keyboard.press('Enter');
    await quoting(expect.poll(() => s.wrote('works'), { timeout: 60_000, message: 'the reply reaches it all the same' }).toEqual([TOLD.works.first, 'Go on.', 'By year?']), s.said);
    expect(await s.told(), 'a turn nobody told of is not announced').toEqual([]);
  } finally {
    held.transcript?.();
    await held.a?.cleanup();
    await held.terminal?.close();
    await held.scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
