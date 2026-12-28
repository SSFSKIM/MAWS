// Invented work to try the Fleet page on (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acceptance"): sessions over
// a few projects, two leads with their teams in one channel, a lead that is put away, what they told the person in this
// Mac's journal, questions on their sheets, tasks on a stand-in board and a session stopped at its terminal. Everything
// is written as sminos, the engine and the app's own index hold it, so what the page shows is what its services make of
// them. Nothing here reaches an engine or a real sminos.
//
//   const scene = fleetScene();
//   const maws = await launchMaws({ env: scene.env, prepare: scene.prepare });
//   await scene.open(maws);
//   scene.stop();
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type Page } from '@playwright/test';
import { sheetSrc } from '../../src/shared/ipc/schema/channel';
import { FULL_CAPABILITIES, startFakeBridge, type FakeBridge } from '../../test/support/fake-bridge';
import { FAKE_SMINOS, SHEET_FIXTURES, fixtureSession } from '../../test/support/sheet-records';
import { installedStandIn } from '../../test/support/task-board-records';
import { addProjects, seedAttentionProfile, type AttentionProfile, type SeedSession, type Standing } from './attention-profile';
import { invoke, value } from './c7-replay';
import type { MawsLaunch } from './launch';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const FAKE_THREADS = join(__dirname, '../../test/support/fake-sminos-fleet.mjs');
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

const s = (project: string, title: string, standing: Standing, ago: number, act?: SeedSession['act']): SeedSession => ({ project, title, standing, ago, ...(act && { act }) });
export const ASKS = 'first-view';
export const ASKS_TWO = 'orchard-harvest-planner-for-the-long-winter-and-everything-after-it';
export const STOPPED = 'deploy-check';
export const ASKS_OLD = 'tide-table'; // asks with the tool before the sheet, over its terminal's bridge
export const TIMES = 'Before: 19 minutes'; // in the file faster-export's message links
export const LEAD = 'paper-atlas'; // leads eight in `atlas`, and one that went to work in `orchard`
export const LEAD_TWO = 'winter-print'; // leads two there, in the same channel
export const ASKING = 'north-sheets'; // a member that asks
export const TELLING = ['ink-tests', 'shore-notes'] as const; // members that said something and wait for nothing
export const AWAY = 'seed-planner'; // a lead that is snoozed
export const SPEAKS = 'seed-count'; // and the member it leaves to speak for itself
const SESSIONS: SeedSession[] = [
  s('atlas', LEAD, 'answered', 8 * MIN), s('atlas', 'river-audit', 'runs', 2 * MIN), s('atlas', ASKING, 'runs', 6 * MIN), s('atlas', TELLING[0], 'wrote', 25 * MIN),
  s('atlas', 'shore-draw', 'runs', 4 * MIN), s('atlas', TELLING[1], 'wrote', 50 * MIN), s('atlas', 'label-fit', 'runs', MIN), s('atlas', 'glass-check', 'runs', 9 * MIN), s('atlas', 'fold-lines', 'silent', 2 * HOUR),
  s('atlas', LEAD_TWO, 'runs', 3 * MIN), s('atlas', 'paper-order', 'runs', 5 * MIN), s('atlas', 'fold-test', 'silent', 70 * MIN),
  s('orchard', 'harvest-map', 'runs', 7 * MIN), s('orchard', AWAY, 'open', 6 * HOUR, { act: 'snooze' }), s('orchard', SPEAKS, 'wrote', 35 * MIN),
  s('atlas', ASKS, 'open', 2 * HOUR), s('atlas', 'map-tiles', 'answered', 12 * MIN), s('atlas', 'faster-export', 'answered', 41 * MIN),
  s('atlas', 'coast-path', 'open', 3 * HOUR), s('atlas', 'field-check', 'open', 26 * HOUR), s('atlas', 'new-disk', 'open', 3 * HOUR),
  s('orchard', ASKS_TWO, 'open', 5 * HOUR), s('orchard', 'new-layout', 'answered', 90 * MIN),
  s('harbour', STOPPED, 'asks', 58 * MIN), s('harbour', ASKS_OLD, 'runs', 6 * MIN), s('harbour', '지도 타일 캐시 만료 시간 비교', 'answered', 4 * HOUR),
  s('relay', 'release-notes', 'open', 26 * HOUR), s('journal', 'offline-bookmarks', 'open', 4 * DAY),
  s('', 'Name ideas for the boat', 'answered', 3 * HOUR),
];

/** What each told the person: how long ago (`read`: before the person was last there), and its words. */
const TOLD: { from: string; ago: number; text: string; question?: string[] }[] = [
  { from: LEAD, ago: 8 * MIN, text: '**The new water draws in half the time, and two of the twelve test sheets look different.** I kept the old look for those two until you have seen them.\n\n- **Cause:** reflections took a third of each sheet.\n- **Next:** the same change for glass.\n\n| Sheet | Before | Now |\n| --- | --- | --- |\n| Harbour | 110 s | 58 s |\n| Reading room | 78 s | 41 s |' },
  { from: TELLING[0], ago: 25 * MIN, text: 'The darker ink holds on both papers. I am printing the last four sheets with it now.' },
  { from: TELLING[1], ago: 50 * MIN, text: 'The shore has names now, except for two bays nobody agrees on.' },
  { from: SPEAKS, ago: 35 * MIN, text: 'All the seeds are counted. There are 212 short of what the plan wants.' },
  { from: 'map-tiles', ago: 12 * MIN, text: 'The map tiles now build on both machines, and the four sheets that were too dark match the printed atlas again.\n\nOne is still a shade off in the north. I left it, because fixing it would change the other three.' },
  { from: 'faster-export', ago: 41 * MIN, text: 'A full atlas exports in 6 minutes instead of 19. It is on for this project only, until you say otherwise. What I measured is in [the times](times.txt).' },
  { from: 'coast-path', ago: 3 * HOUR, text: 'The coast path now follows the line you drew. Two old sheets needed new corners, and I made them.' },
  { from: 'new-disk', ago: 3.2 * HOUR, text: 'Hill shading is in. It costs 8% more time a sheet, within what you allowed.' },
  { from: 'new-layout', ago: 90 * MIN, text: ['The new layout is ready to try. What changed:', '', ...['The rows are 32 px high and keep their place while you scroll.', 'A long name gives way before its count does, so the count is always whole.', 'The list opens where you left it.', 'Search looks at names and at what the rows say.'].map((line) => `- ${line}`), '', '## What I measured', '', '| Rows | Before | After |', '| --- | --- | --- |', '| 100 | 14 ms | 5 ms |', '| 1,000 | 160 ms | 9 ms |', '| 10,000 | 1.9 s | 11 ms |', '', '```ts', 'const rows = visible(list, { from: scroller.scrollTop, height: scroller.clientHeight, over: 6, keep: (row) => row.focused });', '```', '', ...Array.from({ length: 7 }, (_, i) => `${i + 1}. ${['Open the list at 1,000 rows and scroll to its end.', 'Come back, and look whether it stands where it stood.', 'Type two letters into the search.'][i % 3]}`), '', 'I would keep the old one behind a switch for a week. Say so if you would rather not.'].join('\n') },
  { from: '지도 타일 캐시 만료 시간 비교', ago: 4 * HOUR, text: '세 가지 만료 시간을 비교했어요. 1시간이 가장 안정적이고, 10분은 요청이 여섯 배로 늘어납니다.' },
  { from: ASKS_TWO, ago: 5 * HOUR, text: 'Which rows should be picked first?', question: ['The south side', 'The old trees'] },
  { from: 'release-notes', ago: 26 * HOUR, text: 'The pull request is open. Approve it when you have read the first paragraph.' },
  { from: 'offline-bookmarks', ago: 4 * DAY, text: 'Export finished.' },
  { from: 'Name ideas for the boat', ago: 3 * HOUR, text: 'Ten names, the first three are my favourites.' },
];

// Who started whom, as sminos's listing says it, and the channels each is in
const STARTED: Record<string, readonly string[]> = {
  [LEAD]: ['river-audit', ASKING, TELLING[0], 'shore-draw', 'label-fit', 'glass-check', 'fold-lines', 'harvest-map'],
  'shore-draw': [TELLING[1]],
  [LEAD_TWO]: ['paper-order', 'fold-test'],
  [AWAY]: [SPEAKS],
};
const CHANNELS = { quality: 'c0ffee00-0000-8000-8000-000000000001', maps: 'c0ffee00-0000-8000-8000-000000000002', harvest: 'c0ffee00-0000-8000-8000-000000000003' } as const;
const NAMES: Record<string, string> = { [CHANNELS.quality]: 'atlas-quality', [CHANNELS.maps]: 'atlas-maps', [CHANNELS.harvest]: 'harvest' };
const channelsOf = (title: string): string[] => {
  if (title === 'harvest-map') return [CHANNELS.maps, CHANNELS.harvest];
  if (title === LEAD || STARTED[LEAD]!.includes(title) || title === TELLING[1]) return [CHANNELS.quality, CHANNELS.maps];
  if (title === LEAD_TWO || STARTED[LEAD_TWO]!.includes(title)) return [CHANNELS.quality];
  return title === AWAY || title === SPEAKS ? [CHANNELS.harvest] : [];
};
const WORKS: Record<string, { charge: string; doing: string; made: string; next: string }> = {
  [LEAD]: { charge: 'Prints the atlas again with the new water', doing: 'Comparing two ways to draw the shore', made: 'A test sheet, and its timing', next: 'Asks which one to keep' },
  'river-audit': { charge: 'Checks every river against the survey', doing: 'Reading the northern rivers', made: 'Nine of fourteen are right', next: 'Redraws the two that moved' },
};

const question = (id: string, ago: number, over: Record<string, unknown>) => ({ askedAt: new Date(Date.now() - ago).toISOString(), asker: 'main', callId: `toolu_01Inbox${id}`, header: 'Preview', id, multiSelect: false, options: [], references: [], revision: 1, ...over });
// More than a window holds: the question is read from its start
const LONG = Array.from({ length: 24 }, (_, i) => `Sheet ${i + 41} is numbered in the old survey and again in the new one, and the index names both.`).join('\n\n');
const SHEETS: Record<string, Record<string, unknown>[]> = {
  [ASKING]: [question('q1', 6 * MIN, { header: 'North', question: 'Should the northern sheets keep their old numbers?', context: LONG, options: [{ label: 'Keep them', description: 'Two numbers are then used twice' }, { label: 'Number them again', description: 'The printed index no longer fits' }] })],
  [ASKS]: [question('q1', 2 * HOUR, { question: 'Which view should open first when a sheet is edited?', options: [{ label: 'The changed corner', description: 'Opens at the point you edited' }, { label: 'The whole sheet', description: 'Opens as it is printed' }] })],
  [ASKS_TWO]: [
    question('q1', 5 * HOUR, { header: 'Order', question: 'Which rows should be picked first?', context: 'The south side ripens a week earlier. The old trees bruise when they are left.', options: [{ label: 'The south side', recommended: true, preview: 'South → north\n\n  day 1-3   rows 1 to 12\n  day 4-6   rows 13 to 30' }, { label: 'The old trees', preview: 'Old trees first\n\n  day 1-2   rows 7, 9 and 22\n  day 3-6   the rest' }] }),
    question('q2', 5 * HOUR - MIN, { header: 'Crates', question: 'What should the crates be labelled with, given that the market reads them from across the hall and the names have grown longer every year?' }),
  ],
};

const task = (n: number, title: string, body: string, asker: string, ago: number, over: Record<string, unknown> = {}) => {
  const at = new Date(Date.now() - ago).toISOString();
  return { id: `t${n}`, title, body, class: 'needed', state: 'open', acts: 0, agentSeq: n, seenSeq: n, born: n, revision: 1, createdAt: at, updatedAt: at, due: null, tags: [], project: null, comments: [], outcomes: [], closed: null, askers: [{ agent: null, alias: null, session: asker, thread: null }], ...over };
};

/** The sidebar's two numbers: messages unread of leads and of sessions in no team, and what waits: questions, tasks, a dialog. */
export const UNREAD = 7;
export const WAITS = 14;

export interface FleetScene {
  env: Record<string, string>;
  prepare(paths: { shellHome: string; claudeConfigDir: string }): void;
  /** The projects added and the journal told; answers once the page's counts are had. */
  open(maws: MawsLaunch): Promise<void>;
  engine(title: string): string;
  answers(title: string): Record<string, unknown>[]; // the lines the door appended to a session's sheet
  decided(): unknown[]; // the answers the older tool's bridge was handed
  closed(): string[]; // the acts the board's door was handed, `act task`
  lines(): Record<string, unknown>[]; // the lines sminos's channel door was handed
  /** The listing as it stands, changed and written again: what sminos says from its next read on. */
  relist(change: (rows: Record<string, unknown>[]) => void): void;
  stop(): void;
}

export function fleetScene(): FleetScene {
  const root = realpathSync(mkdtempSync('/private/tmp/maws-fleet-'));
  const [home, sminos, board, threads] = ['home', 'sminos', 'board', 'threads'].map((name) => join(root, name)) as [string, string, string, string];
  for (const directory of [home, join(sminos, 'tasks'), join(sminos, 'sheet'), join(sminos, 'session-records'), board, join(threads, 'channels')]) mkdirSync(directory, { recursive: true });
  // `sminos sheet …` answers from the sheet's stand-in, `list` and `channel` from the threads', everything else from the board's
  const boardCli = installedStandIn(join(board, 'installed'), 12);
  const standIn = `${boardCli}-board`;
  renameSync(boardCli, standIn);
  writeFileSync(boardCli, `#!/bin/sh\nif [ "$1" = sheet ]; then exec '${process.execPath}' '${FAKE_SMINOS}' "$@"; fi\nif [ "$1" = list ] || [ "$1" = channel ]; then exec '${process.execPath}' '${FAKE_THREADS}' "$@"; fi\nexec '${standIn}' "$@"\n`);
  chmodSync(boardCli, 0o755);
  mkdirSync(join(board, 'installed', '.claude-plugin'), { recursive: true });
  writeFileSync(join(board, 'installed', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.92.0' }));
  let profile: AttentionProfile | undefined;
  let bridge: FakeBridge | undefined;
  const engine = (title: string) => profile!.ids.get(title)!;
  const times = () => join(profile!.directories.find((directory) => directory.endsWith('/atlas'))!, 'times.txt');
  const lines = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>) : []);
  const relist: FleetScene['relist'] = (change) => {
    const rows = JSON.parse(readFileSync(join(threads, 'listing.json'), 'utf8')) as Record<string, unknown>[];
    change(rows);
    writeFileSync(join(threads, 'next.json'), JSON.stringify(rows));
    renameSync(join(threads, 'next.json'), join(threads, 'listing.json'));
  };
  return {
    engine,
    lines: () => lines(join(threads, 'runs.jsonl')).filter(({ argv }) => (argv as string[]).join(' ') === 'channel act').map(({ input }) => JSON.parse(String(input)) as Record<string, unknown>),
    relist,
    answers: (title) => lines(join(sminos, 'sheet', engine(title), 'inbox.jsonl')),
    decided: () => bridge?.decisions ?? [],
    closed: () => lines(join(board, 'heard.jsonl')).filter(({ argv }) => (argv as string[]).join(' ') === 'task act').flatMap(({ stdin }) => String(stdin).split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as { act: string; task: string })).map(({ act, task: id }) => `${act} ${id}`),
    env: {
      HOME: home, PATH, MAWS_MACHINE_NAME: 'workbench', MAWS_SESSION_SOURCE: 'index', MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_FOREGROUND: '0',
      MAWS_TASK_BOARD: '1', MAWS_SMINOS_CLI: boardCli, SMINOS_HOME: sminos, FAKE_SMINOS_FLEET: threads, FAKE_SMINOS_TARGETS: join(board, 'targets.json'), FAKE_SMINOS_BOARD_HEARD: join(board, 'heard.jsonl'),
    },
    prepare({ shellHome, claudeConfigDir }) {
      for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
      profile = seedAttentionProfile({ home, config: claudeConfigDir, sessions: SESSIONS });
      for (const directory of profile.directories) writeFileSync(join(directory, '.smns'), JSON.stringify({ project: `p-${directory.split('/').at(-1)}`, name: directory.split('/').at(-1) }));
      writeFileSync(times(), `${TIMES}\nAfter: 6 minutes\n`);
      for (const [title, questions] of Object.entries(SHEETS)) {
        const record = join(sminos, 'sheet', engine(title));
        const from = join(SHEET_FIXTURES, 'batch', 'before', 'sheet', fixtureSession('batch'));
        cpSync(from, record, { recursive: true });
        writeFileSync(join(record, 'inbox.jsonl'), '');
        writeFileSync(join(record, 'state.json'), JSON.stringify({ calls: [], closed: {}, import: { calls: {}, never: false }, inbox: { offset: 0, skipped: 0 }, log: { next: 4, owed: [], projects: {} }, nextId: 4, pending: [], questions, seq: 4, session: engine(title), v: 1, verdicts: {} }));
      }
      const tasks = [
        task(1, 'Look at the new water color on your phone', 'Open the sheet “Harbour” on your phone.\n\nDone when you have said whether the water is too dark.', engine('field-check'), DAY, { class: 'blocking', project: 'p-atlas' }),
        task(2, 'Approve the map server’s new disk', 'The order waits in the shop. Done when it is approved.', engine('new-disk'), 3 * HOUR, { project: 'p-atlas' }),
        task(3, 'Renew the certificate the harbour’s timetable is signed with, before it stops being read on the boards at the two far piers', 'It expires on Friday.', engine(STOPPED), 50 * MIN, { project: 'p-harbour' }),
        task(4, 'Say which of the two ladders stays in the south shed', 'Both are in the way of the crates.', engine(ASKS_TWO), 6 * DAY, { project: 'p-orchard' }),
        task(5, 'Read the first paragraph of the release notes', 'Done when it says what you would say.', engine('release-notes'), 9 * DAY, { project: 'p-relay' }),
        task(6, 'Pick the picture for the top of the release page', 'Three are attached to the pull request.', engine('release-notes'), 12 * DAY, { project: 'p-relay' }),
        task(7, 'Order more labels for the crates', 'Forty are left.', engine(ASKS_TWO), 13 * DAY, { project: 'p-orchard' }),
      ];
      writeFileSync(join(sminos, 'tasks', 'state.json'), JSON.stringify({ v: 1, version: 1, nextId: 8, seq: 7, successors: {}, applied: {}, tasks: Object.fromEntries(tasks.map((one) => [one.id, one])) }));
      const spawner = new Map(Object.entries(STARTED).flatMap(([by, all]) => all.map((title) => [title, engine(by)] as const)));
      writeFileSync(join(threads, 'listing.json'), JSON.stringify(SESSIONS.map(({ title, project, standing, ago }, i) => {
        const says = WORKS[title];
        const threadOf = `7d000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
        return {
          session: engine(title), alias: title, machine: 'workbench', local: true, project: project || null, kind: project === '' ? 'interactive' : 'seat', opened: spawner.has(title) ? 'spawned' : 'human',
          thread: threadOf, former: [], origin: spawner.has(title) ? { kind: 'session', spawnerSession: spawner.get(title) } : { kind: 'terminal' }, by_machine: null,
          first_joined: new Date(Date.now() - ago - 5 * HOUR).toISOString(), seat: { created: new Date(Date.now() - ago - 5 * HOUR).toISOString() }, state: standing === 'runs' ? 'busy' : standing === 'asks' ? 'waiting' : 'idle',
          charge: says?.charge ?? '', charge_session: engine(title), channels: channelsOf(title),
          ...(says && { summary: { doing: says.doing, made: says.made, next: says.next }, summary_age: 540, summary_session: engine(title) }),
        };
      })));
      writeFileSync(join(threads, 'door.json'), JSON.stringify({ set: 3 }));
      for (const [id, name] of Object.entries(NAMES)) writeFileSync(join(threads, 'channels', `${id}.json`), JSON.stringify({ id, name, lead: null, members: [], requests: [], pool: [], pins: [] }));
      writeFileSync(join(board, 'targets.json'), JSON.stringify(Object.fromEntries(tasks.map((one) => [one.askers[0]!.session, { state: 'running', alias: SESSIONS.find(({ title }) => engine(title) === one.askers[0]!.session)!.title, project_name: String(one.project).slice(2) }]))));
    },
    async open(maws) {
      const { page } = maws;
      await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.length, { timeout: 60_000 }).toBe(SESSIONS.length);
      await addProjects(page, profile!);
      const db = new DatabaseSync(join(maws.userData, 'index.sqlite'));
      db.exec('PRAGMA busy_timeout = 5000');
      const put = db.prepare('INSERT INTO channel_entries (project, app_session_id, engine_session_id, lane, kind, text, choices, at, src, call) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)');
      TOLD.forEach(({ from, ago, text, question: choices }, i) => {
        const { project } = SESSIONS.find(({ title }) => title === from)!;
        put.run(project === '' ? 'p-none' : `p-${project}`, engine(from), 'A', choices === undefined ? 'message' : 'question', text, choices === undefined ? null : JSON.stringify(choices), Date.now() - ago, choices === undefined ? `inbox/${i}` : sheetSrc(`p-${project}`, engine(from), 'q1', 'question'), `toolu_told${i}`);
      });
      db.close();
      await expect.poll(async () => value(await invoke(page, 'messages.overview', undefined)).projects.reduce((n, { unread }) => n + unread, 0), { timeout: 40_000 }).toBe(UNREAD + TELLING.length);
      const capabilities = { ...FULL_CAPABILITIES, controls: { ...FULL_CAPABILITIES.controls, 'decide.dismiss': { available: true } } };
      const asking = (bridge = await startFakeBridge({ home: sminos, session: engine(ASKS_OLD), capabilities }));
      asking.answer('decision', () => {
        setTimeout(() => asking.settle('toolu_tides', 'web', 'answered'), 50); // the session takes it and says so a moment later
        return { status: 200, body: { accepted: true } };
      });
      asking.raise({
        request: 'toolu_tides', tool: 'mcp__sminos__AskUserQuestion', async: true,
        input: { questions: [
          { question: 'Which piers should the tide table cover?', header: 'Piers', multiSelect: true, options: [{ label: 'The two far piers', description: 'The ones the timetable already names' }, { label: 'The fish pier', description: 'Only in summer' }] },
          { question: 'What should the table say on a day with no low tide?', header: 'No low tide', multiSelect: false, options: [{ label: 'Leave the row empty' }, { label: 'Name the next one' }] },
        ] },
      });
      expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
      await expect(rowOf(page).locator('[data-fleet-unread]')).toHaveText(String(UNREAD), { timeout: 40_000 });
      await expect(rowOf(page).locator('[data-fleet-waiting]')).toHaveText(String(WAITS), { timeout: 40_000 });
    },
    stop() {
      void bridge?.close();
      profile?.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
export const rowOf = (page: Page) => page.locator('[data-region="sidebar"] [data-fleet-row]');
