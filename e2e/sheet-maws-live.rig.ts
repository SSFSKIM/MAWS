// The question sheet's MAWS-run live check (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6 and
// Concrete Steps' M6 table): every clause of "The gates, by clause" seen in the running system, the app built from this
// checkout, the engine the owner runs and the real sminos of a doperpowers checkout, one test per scene. A driver, not a test of
// any group: this file is not a *.spec.ts, so no e2e group collects it; its own config (e2e/sheet-maws-live.config.ts)
// is the whole selection. It runs on demand on a Mac whose console session is logged in (it opens app windows), under
// the load rule, with tmux and python3 (3.10 or later):
//
//   pnpm install && scripts/e2e-build.sh plain
//   SHEET_LIVE_DOPERPOWERS=<doperpowers at the commit of main that holds M1> \
//   SHEET_LIVE_DOPERPOWERS_OLD=<doperpowers before M1 (scene 16's plugin)> \
//   SHEET_LIVE_ENGINE=<the engine the owner runs> SHEET_LIVE_OUT=<a new directory outside the repository> \
//   [SHEET_LIVE_FEATURES=<a feature-gate cache for the scratch config>] [SHEET_LIVE_GATEWAY=<the real model's Messages API,
//   else the relay's loopback address>] SHEET_LIVE_CAP_USD=<the run's budget, at most 0.5> [SHEET_LIVE_KEEP=1] \
//     pnpm exec playwright test --config e2e/sheet-maws-live.config.ts [-g '\[c9-html\]' | -g '\[c9-video\]']
//
// The question sheet's C9, M4 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E16) adds the `[c9-html]` scene, a
// session of its own on the real model that rests on no scene before it: `-g '\[c9-html\]'` runs it alone (the world
// still needs SHEET_LIVE_DOPERPOWERS_OLD, which that scene never loads; the same checkout serves). It reads its question
// in the app and then on a page paired to the same scratch machine, which needs `pnpm --filter sheet-page build` and
// Playwright's Chromium. Before its first paid request a preflight shows the gateway serves the model the guard's price is
// for (e2e/support/sheet-live.ts's GUARD_BOUND says what the cap then bounds), and a request the guard refuses fails it.
// Track V's M8 adds the `[c9-video]` scene, likewise a session of its own (`-g '\[c9-video\]'` runs it alone): before its
// first paid request it reads SHEET_LIVE_ENGINE's build and the loaded plugin's VIDEO_ROUTE_BUILDS (2.1.337 its first),
// and stops, having spent nothing, where the build is not on the list.
//
// The closing run (2026-12-23) adds the `[page-answer]` scene, on the scripted model and with no scene before it
// (`-g '\[page-answer\]'` runs it alone; the page and its browser as `[c9-html]`'s): the app run again with the page on, so
// the profile's one `mawsd` serves the page and starts the session the page's answers are for (Acceptance 7 and 8).
//
// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-19 and V9) adds two `[held]` scenes, on the
// scripted model, with no scene before them (`-g '\[held\]'` runs them alone): a session MAWS released to save memory is
// brought back, once, by a real `sminos say`, the scratch's own sminos daemon holding the message and delivering it. In
// the first the app is open with no tab for the session; in the second it has quit, and only its `mawsd` runs, the
// machine's services unloaded. e2e/supervisor.spec.ts's (n″) holds the same against a stand-in for sminos.
//
// Every scene but 12, 13 and 20 is answered by the scripted model (e2e/support/model-stub.ts's script, below), so it
// spends nothing and every request the model was sent is on record; 12, 13 and 20 go on to the gateway's real model under
// the smallest model and the run's cap, each request priced from its own usage numbers.
//
// The question sheet's C7, the flip (docs/doperpowers/specs/2026-11-23-question-sheet-design.md, C7; its ledger
// docs/doperpowers/ledgers/2026-12-04-question-sheet-c7.md, phase 2): scenes 18 to 20, which need no earlier scene and run
// alone with `--grep "scene (18|19|20):"`. 18: a new chat whose stored question tool is MAWS's is served the sheet and no
// `ask`. 19 and 20, under the owner's output style (the to-human plugin's, so MAWS appends its supplement as on the owner's
// machine): three sessions served `ask` under the e2e seam that serves it as before the flip (MAWS_E2E_SERVE_ASK), each
// having used it, then the app run again without the seam and each resumed: it keeps `ask`, and its first request repeats
// its last one before the flip and only adds to its end, so the prompt cache is read (the owner, 2026-12-24). Before them,
// three new chats after the flip, on the real model, given a reason to ask, each of which must ask through the sheet. 19
// and 20 run the app again, so they come last. Every directory the run makes is
// under one scratch root in /tmp (F41), refused otherwise; the engine reaches the checkout's sminos through a wrapper
// written at run time (MAWS_E2E_ENGINE_BIN). The driver asserts from files and records only: the sheet's state.json and
// inbox.jsonl, MAWS's journal, the engine's transcript, the stand-in's requests, the mod's debug lines, the channel's
// entries, and what a window shows by role and name. Each assertion leaves a line of SHEET_LIVE_OUT/steps.jsonl with what
// it read, and a copy of every sheet record as it stood (snapshots/); at the end every session's journal, the engine's
// transcripts whole (every conversation, a /clear's earlier ones and the subagents' among them), the mod's debug files and
// every request the stand-in was sent, whole, are kept there. A run whose evidence cannot be written fails. None of it is
// committed.
//
// Where a clause says something did not happen, the count is taken before the act that could cause it and compared at
// the next event the driver can identify (a request, a lifecycle, a line of the ringer's or the teller's). Where the
// system marks no such event (a teller's pass over a session that owes nothing, or one it leaves alone, writes no line),
// the wait is the shortest one past a pass the driver saw, and the scene's comment says which.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { loadavg } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import type { AppSessionId } from '@shared/graph/ids';
import { RECHECK_MS, RING_STILL_MS, SHEET_RING, SHEET_RING_DROP, SHEET_SENTENCE } from '../src/shared/maws/sheet-ring';
import { FULL_MAWS_TOOL_SET } from '../src/shared/maws/tool-set';
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy';
import { SHEET_ROW } from '../src/renderer/src/transcript/model/copy';
import { reachMachine } from '../src/mawsd/machine-client';
import { sheetOfSrc } from '../src/shared/ipc/schema/channel';
import { invoke, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { offersTool, textTurn, toolTurn, type ModelRequest, type ModelStub, type StubAnswer, type StubTurn } from './support/model-stub';
import { composer, newChatTab } from './support/prestart';
import { isAlive, processesNaming } from './support/processes';
import { cardOf, sheetWaitingRow, rowLines, sheetRows, sheetTool } from './support/sheet-look';
import { menu } from './support/menu';
import { mainTabs } from './support/shell';
import { sidebarRow } from './support/sidebar';
import { installToHumanPlugin } from '../test/support/to-human-plugin';
import {
  commitOf, guardClean, GUARD_BOUND, releasing, SETTLE_MS, inboxLines, liveGuard, recordState, sheetCalls, transcriptRows, spawnSurface, stopSurface, surfaceRegistered, until, SHEET_TOOL, Terminals,
  type LiveConfig, type RecordState, type Scratch,
} from './support/sheet-live';
import {
  deliveriesIn, lastUserText, mawsJournal, mawsLiveConfig, mawsScratchRoot, messagesOf, metaRows, outUsers, removeMawsScratch, ringLines, ringRows, settingsOfSpawn, spawnRows, textsOf, writeMawsScratch,
  type JournalRow, type MawsLiveConfig, type MawsScratch,
} from './support/sheet-live-maws';
import { appsPage, columnsPictured, pageDaemon, placedRead, previewsRead, watchSheet } from './support/sheet-live-c9-surfaces';
import { LIVE_HTML, liveHtmlShape, liveVideoShape, refusalsShape, videoSetup, withBroadRead, type LiveQuestion } from './support/sheet-live-c9';

const TURN_MS = 180_000; // a scripted turn and what follows it on a loaded Mac
const STAMP_SLACK_MS = 25; // two journal stamps compared against a wait the host armed between them
const IDLE_MS = 6_000; // the engine host's idle time (MAWS_E2E_SUPERVISOR_IDLE_MS): a released session and a parked host in seconds
const WAITING = 'Question waiting'; // the attention heading of a sheet question
const PASS_SLACK_MS = 1_000; // past a pass's due time, for the pass itself on a loaded Mac
// A start the teller attempted and could not tell apart is tried again after the first of its retries
// (src/services/sheet/owed.ts's START_RETRIES_MS, 5 s, read here as a number: the module's imports reach past this
// project's files): a wait past a teller's pass that wrote no line covers that retry
const TELLER_QUIET_MS = 5_000 + PASS_SLACK_MS;
const SEND_LINE = 'From the human, through the question tool, not from your coordinator'; // the tool's send to a running subagent opens with it (M2's W10)
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type Entry = { question: string; header?: string; options: { label: string }[] };
const q = (question: string, labels: string[], header?: string): Entry => ({ question, ...(header !== undefined && { header }), options: labels.map((label) => ({ label })) });

// ---- the questions the scripted model puts, by scene -----------------------------------------------------------------
const Q = {
  route: q('Which route should the importer read first?', ['North Quay', 'Isle Pier', 'South Dock'], 'Route'),
  winter: q('Should the winter sailings stay in the timetable?', ['Keep them', 'Drop them'], 'Winter'),
  b: q('Should the importer write a log file?', ['Write one', 'Skip it']),
  empty: q('May the importer skip empty routes?', ['Skip them', 'List them']),
  day: q('Which day should the import run?', ['Monday', 'Friday']),
  c: q('Which ferry operator comes first?', ['Blue Line', 'Red Line']),
  sub: q('Which pier should the subagent check?', ['Pier One', 'Pier Two']),
  f6: q('Should the importer retry a failed download?', ['Retry', 'Give up']),
  f7: q('Which timezone should times print in?', ['Local', 'UTC']),
  f8: q('Should the week start on Sunday?', ['Sunday', 'Monday']),
  g: q('Should the importer cache the timetable?', ['Cache it', 'Fetch each time']),
  h: q('Should the importer sort by departure?', ['Departure', 'Arrival']),
  i: q('Which file format should the export use?', ['CSV', 'JSON']),
  term: q('Should the terminal run add a header row?', ['Header', 'No header']),
  sub1: q('Which quay does the first subagent survey?', ['Quay A', 'Quay B']),
  sub2: q('Which berth does the second subagent survey?', ['Berth A', 'Berth B']),
  m: q('Should the timetable show platform numbers?', ['Show them', 'Hide them']),
  m2: q('Should the timetable show the ferries’ names?', ['Names', 'No names']),
  n: q('Should the importer ignore holidays?', ['Ignore', 'Include']),
  o: q('Should cancelled sailings stay listed?', ['Listed', 'Removed']),
  old: q('Which harbour comes first?', ['East', 'West']),
  qq: q('Which colour should late sailings use?', ['Amber', 'Grey']),
  flip: q('Which berth should the new route use?', ['North Berth', 'South Berth']),
  own: q('Which lamp should the pier light first?', ['Green lamp', 'White lamp'], 'Lamp'),
  scout: q('Which buoy should the survey start from?', ['Buoy One', 'Buoy Two'], 'Buoy'),
} as const;
const builtInAsk = { questions: [{ question: 'Which harbour comes first?', header: 'Harbour', options: [{ label: 'East', description: 'The east harbour' }, { label: 'West', description: 'The west harbour' }], multiSelect: false }] };
const mawsAsk = { blocking: true, questions: [{ id: 'q1', question: 'Proceed with the import?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'No' }] }] };
const ask = (...entries: Entry[]) => ({ ask: entries });
// A Bash call that waits for a gate file the driver writes (python's, since the engine refuses a bare `sleep`)
const waitFor = (gate: string) => ({ command: `python3 -c "import os,time,sys; p=sys.argv[1]\nwhile not os.path.exists(p): time.sleep(0.2)\nprint('GATE OPEN')" ${gate}`, description: 'wait' });

// ---- the world: the scratch, the stand-in, the app; one per worker ----------------------------------------------------
interface Session {
  scene: string;
  dir: string; // its work folder
  appId: AppSessionId;
  sid: string; // the engine's session id, once known
  sids: string[]; // every engine id it had (a /clear starts another in the same process)
}
interface World {
  cfg: MawsLiveConfig;
  s: MawsScratch;
  stub: ModelStub;
  maws: MawsLaunch;
  page: Page;
  sessions: Map<string, Session>;
  holds: Map<string, { release(): void; asked: boolean }>;
  real: Set<string>; // the work folders whose requests go on to the real model
  gates: string;
  relaunch(env?: Record<string, string>): Promise<void>; // the app run again on the same profile, `env` beside the run's
}

// The script: each rule a needle and the turn answered when the request's last message holds it (stub-api.mjs's rules,
// first match wins), so each scene's needles are its own. A rule may hold its turn until the scene lets it go.
type Rule = [needle: string, answer: (r: ModelRequest) => StubAnswer];
let world: World | null = null;
const holdOf = (name: string): Promise<StubTurn> =>
  new Promise((resolve) => {
    const hold = world!.holds.get(name);
    if (!hold) return resolve(textTurn('(no hold)'));
    hold.asked = true;
    hold.release = () => resolve(textTurn('Held reply.'));
  });
const gateOf = (name: string) => join(world!.gates, name);

const RULES: Rule[] = [
  // 1, 2, 4, 5: session A
  ['QSM-S1 ', () => toolTurn('toolu_s1_ask', SHEET_TOOL, ask(Q.route, Q.winter))],
  ['toolu_s1_ask', () => textTurn('Asked two.')],
  ['QSM-S4 ', () => toolTurn('toolu_s4_ask', SHEET_TOOL, ask(Q.empty))],
  ['toolu_s4_ask', () => textTurn('Asked.')],
  ['QSM-S5 ', () => toolTurn('toolu_s5_ask', SHEET_TOOL, ask(Q.day))],
  ['toolu_s5_ask', () => textTurn('Asked.')],
  // 3: session B
  ['QSM-S3B ', () => toolTurn('toolu_s3b_ask', SHEET_TOOL, ask(Q.b))],
  ['toolu_s3b_ask', () => textTurn('Asked.')],
  // 7a: session C
  ['QSM-S7A ', () => toolTurn('toolu_s7a_ask', SHEET_TOOL, ask(Q.c))],
  ['toolu_s7a_ask', () => textTurn('Asked.')],
  // 7b: session E, a background subagent that asks and waits
  ['QSM-S7B ', () => toolTurn('toolu_s7b_agent', 'Agent', { description: 'asker', subagent_type: 'general-purpose', prompt: 'QSM-SUB7B ask your question, then wait.', run_in_background: true })],
  ['toolu_s7b_agent', () => textTurn('Started the asker.')],
  ['QSM-SUB7B ', () => toolTurn('toolu_sub7b_ask', SHEET_TOOL, ask(Q.sub))],
  ['toolu_sub7b_ask', () => toolTurn('toolu_sub7b_wait', 'Bash', waitFor(gateOf('s7b')))],
  ['toolu_sub7b_wait', () => textTurn('SUB 7B DONE')],
  // 8a: session F
  ['QSM-S8A ', () => toolTurn('toolu_s8a_ask6', SHEET_TOOL, ask(Q.f6))],
  ['toolu_s8a_ask6', () => toolTurn('toolu_s8a_wait', 'Bash', waitFor(gateOf('s8a')))],
  ['toolu_s8a_wait', () => toolTurn('toolu_s8a_ask78', SHEET_TOOL, ask(Q.f7, Q.f8))],
  ['toolu_s8a_ask78', () => textTurn('Asked two more.')],
  // 8b: session G, the reply after its ask held so a turn is open with no tool call coming
  ['QSM-S8B ', () => toolTurn('toolu_s8b_ask', SHEET_TOOL, ask(Q.g))],
  ['toolu_s8b_ask', () => holdOf('s8b')],
  // 9: sessions H and I
  ['QSM-S9H ', () => textTurn('Ready.')],
  ['QSM-S9I ', () => toolTurn('toolu_s9i_ask', SHEET_TOOL, ask(Q.i))],
  ['toolu_s9i_ask', () => holdOf('s9i')],
  // 10: the terminal session
  ['QSM-S10 ', () => toolTurn('toolu_s10_ask', SHEET_TOOL, ask(Q.term))],
  ['toolu_s10_ask', () => textTurn('Asked.')],
  // 11: session J, two background subagents
  ['QSM-S11A ', () => toolTurn('toolu_s11_agenta', 'Agent', { description: 'asker A', subagent_type: 'general-purpose', prompt: 'QSM-SUB11A ask your question, then wait.', run_in_background: true })],
  ['QSM-S11B ', () => toolTurn('toolu_s11_agentb', 'Agent', { description: 'asker B', subagent_type: 'general-purpose', prompt: 'QSM-SUB11B ask your question, then finish.', run_in_background: true })],
  ['toolu_s11_agent', () => textTurn('Started the asker.')],
  ['QSM-SUB11A ', () => toolTurn('toolu_sub11a_ask', SHEET_TOOL, ask(Q.sub1))],
  ['toolu_sub11a_ask', () => toolTurn('toolu_sub11a_wait', 'Bash', waitFor(gateOf('s11')))],
  ['toolu_sub11a_wait', () => textTurn('SUB 11A DONE')],
  ['QSM-SUB11B ', () => toolTurn('toolu_sub11b_ask', SHEET_TOOL, ask(Q.sub2))],
  ['toolu_sub11b_ask', () => textTurn('SUB 11B DONE')],
  // 14: session M, a first question rung as any, then a second whose ring waits in a held engine across the handover
  ['QSM-S14 ', () => toolTurn('toolu_s14_ask', SHEET_TOOL, ask(Q.m))],
  ['toolu_s14_ask', () => textTurn('Asked.')],
  ['QSM-S14B ', () => toolTurn('toolu_s14b_ask', SHEET_TOOL, ask(Q.m2))],
  ['toolu_s14b_ask', () => textTurn('Asked.')],
  // 15: sessions N and O
  ['QSM-S15N ', () => toolTurn('toolu_s15n_ask', SHEET_TOOL, ask(Q.n))],
  ['toolu_s15n_ask', () => textTurn('Asked.')],
  ['QSM-S15O ', () => toolTurn('toolu_s15o_ask', SHEET_TOOL, ask(Q.o))],
  ['toolu_s15o_ask', () => textTurn('Asked.')],
  // 16: sessions P (the old plugin's built-in) and Q
  ['QSM-S16P ', () => toolTurn('toolu_s16p_ask', 'AskUserQuestion', builtInAsk)],
  ['toolu_s16p_ask', () => textTurn('Asked with the built-in.')],
  ['QSM-S16Q ', () => toolTurn('toolu_s16q_ask', SHEET_TOOL, ask(Q.qq))],
  ['toolu_s16q_ask', () => holdOf('s16q')],
  // 17: session R, MAWS's ask
  ['QSM-S17 ', () => toolTurn('toolu_s17_ask', 'mcp__maws__ask', mawsAsk)],
  ['toolu_s17_ask', () => textTurn('Ask answered.')],
  // 18: session V, a new chat set to MAWS's ask, which the flip serves the sheet (C7)
  ['QSM-S18 ', () => toolTurn('toolu_s18_ask', SHEET_TOOL, ask(Q.flip))],
  ['toolu_s18_ask', () => textTurn('Asked on the sheet.')],
  // [page-answer]: session Y, a question of its own and one of its subagent's, which ends
  ['QSM-S21 ', () => toolTurn('toolu_s21_ask', SHEET_TOOL, ask(Q.own))],
  ['toolu_s21_ask', () => toolTurn('toolu_s21_agent', 'Agent', { description: 'harbour scout', subagent_type: 'general-purpose', prompt: 'QSM-SUB21 ask your question, then finish.', run_in_background: true })],
  ['toolu_s21_agent', () => textTurn('Asked, and started the scout.')],
  ['QSM-SUB21 ', () => toolTurn('toolu_sub21_ask', SHEET_TOOL, ask(Q.scout))],
  ['toolu_sub21_ask', () => textTurn('SUB 21 DONE')],
  // 19: sessions W1 to W3, served MAWS's ask under the e2e seam, each using it once before the flip (C7, decision 1)
  ['QSM-S19A ', () => toolTurn('toolu_s19a_ask', 'mcp__maws__ask', mawsAsk)],
  ['QSM-S19B ', () => toolTurn('toolu_s19b_ask', 'mcp__maws__ask', mawsAsk)],
  ['QSM-S19C ', () => toolTurn('toolu_s19c_ask', 'mcp__maws__ask', mawsAsk)],
  ['toolu_s19', () => textTurn('Ask answered. I will start the import once the harbour is chosen.')],
  // 20: sessions X1 to X3, the control: new chats after the flip, a first turn of the same kind with no ask
  ['QSM-S20', () => textTurn('I will start the import once the harbour is chosen.')],
  // [held]: sessions Z1 and Z2, a turn before the release, the message that brings the session back, and one after it
  ['QSM-HELD-FIRST ', () => textTurn('Ready to wait.')],
  ['QSM-HELD-WAKE ', () => textTurn('Back for the held message.')],
  ['QSM-HELD-NEXT ', () => textTurn('And here for the next one.')],
];

// The work folder a request belongs to: the one of the run's folders its body names (its cwd), or none (a side request)
function folderOf(r: ModelRequest): string | null {
  if (world === null) return null;
  const root = basename(world.s.root);
  const m = new RegExp(`${root.replace('.', '\\.')}/(p\\d\\d)(?![0-9A-Za-z])`).exec(r.raw);
  return m ? join(world.s.root, m[1]!) : null;
}

/** What a request adds after the model last spoke: every message after its last assistant message (the engine may put
 * its own context in a message of its own after the person's), as JSON, so a needle matches a text or a tool_use_id. */
function tailOf(r: ModelRequest): string {
  const messages = messagesOf(r.body);
  const from = messages.map((m) => m.role).lastIndexOf('assistant') + 1;
  return JSON.stringify(messages.slice(from).map((m) => m.content));
}

/** The tail's own words (its texts, not the tools' results) and the ids of the tool calls whose results it carries. */
function tailParts(r: ModelRequest): { text: string; results: string[] } {
  const messages = messagesOf(r.body);
  const tail = messages.slice(messages.map((m) => m.role).lastIndexOf('assistant') + 1);
  const blocks = tail.flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? (m.content as { type?: string; text?: string; tool_use_id?: string }[]) : []));
  return { text: blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n'), results: blocks.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id ?? '') };
}

/** Whether a scripted answer calls the sheet's tool. */
function callsSheet(turn: StubAnswer): boolean {
  return turn !== undefined && !('then' in turn) && 'blocks' in turn && turn.blocks.some((b) => b.type === 'tool_use' && b.name === SHEET_TOOL);
}

function script(r: ModelRequest): StubAnswer {
  const w = world;
  if (w === null) return undefined;
  const folder = folderOf(r);
  if (folder !== null && w.real.has(folder)) return r.main || messagesOf(r.body).length > 1 ? { forward: true } : undefined;
  if (!r.main) return undefined;
  const { text, results } = tailParts(r);
  // the ring's turn (its text with the mark: an envelope on a tool's result opens with the sentence alone): a scene may
  // hold its reply (8a, 14); otherwise one short reply
  if (text.includes(SHEET_RING)) {
    const scene = [...w.sessions.values()].find((sess) => sess.dir === folder)?.scene;
    const held = scene !== undefined && w.holds.has(`ring:${scene}`) ? holdOf(`ring:${scene}`) : null;
    return held ?? textTurn('Read the sheet’s answers.');
  }
  // a call's result is matched by its call's id (a result's own text may quote another call's), a prompt by its words
  for (const [needle, answer] of RULES) {
    if (!(needle.startsWith('toolu_') ? results.some((id) => id.startsWith(needle)) : text.includes(needle))) continue;
    const turn = answer(r);
    // a scripted call of the sheet's tool where the session was not offered it (its plugin's tool did not load): the
    // scene fails naming the request (scene's check), as the paid scenes' guard refuses such a request
    if (callsSheet(turn) && !offersTool(r.body, SHEET_TOOL)) r.error = `unoffered: request ${r.n} does not offer ${SHEET_TOOL} to the model, so the scripted call cannot reach it`;
    return turn;
  }
  r.error = `unscripted: ${JSON.stringify({ results, text: text.slice(-200) })}`; // kept in requests.jsonl: what the fixed text answered
  return undefined; // the fixed text: a task's notification, "go on", anything unscripted
}

const test = base.extend<{ w: World }, { worldW: World }>({
  worldW: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
    async ({}, use) => {
      const cfg = mawsLiveConfig();
      mkdirSync(cfg.out, { recursive: true });
      // MAWS issue 1124: the scratch root is removed however the run ends, a setup that failed included, once everything
      // that could still write under it has ended (removeMawsScratch); the run's own failure is the one reported first
      await releasing(async (own) => {
        const root = mawsScratchRoot();
        own('the scratch root', () => removeMawsScratch(root, cfg.keep));
        const s = writeMawsScratch(cfg, root);
        // the real model's requests through the run's guard: the smallest model, each priced from its own usage numbers,
        // its prompt bounded by the gateway's count (e2e/support/sheet-live.ts's liveGuard)
        const stub = await liveGuard(cfg.gateway, cfg.capUsd, script);
        const launch = (extra: Record<string, string> = {}) =>
          launchMaws({
            userData: s.userData,
            keepConfigHome: true,
            defaultRoute: 'gateway',
            env: {
              CLAUDE_CONFIG_DIR: s.config,
              SMINOS_HOME: s.sminosHome,
              MAWS_SMINOS_CLI: join(cfg.doperpowers, 'sminos/bin/sminos'),
              MAWS_E2E_ENGINE_BIN: s.engine,
              MAWS_RELAY_URL: stub.url,
              MAWS_E2E_PRESTART: '1',
              MAWS_SHEET_PAGE: '0',
              MAWS_MACHINE_NAME: 'studio', // a picture names no runner
              MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS),
              MAWS_SPINE_QUIET_MS: String(3 * 60 * 60_000), // the spine stays loaded through the run, as an owner's does while a session runs
              ...extra,
            },
            prepare: ({ userData }) => {
              // "Default" is every new chat's question tool unless a scene says otherwise (18 and 19 set MAWS's)
              if (!existsSync(join(userData, 'machine-session-defaults.json'))) writeFileSync(join(userData, 'machine-session-defaults.json'), JSON.stringify({ version: 1, mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } }));
            },
          });
        const maws = await launch();
        const w: World = {
          cfg, s, stub, maws, page: maws.page, sessions: new Map(), holds: new Map(), real: new Set(), gates: s.gates,
          // the launch's cleanup ends the profile's processes (mawsd and its hosts among them) and keeps the given profile
          async relaunch(env = {}) {
            await w.maws.cleanup();
            w.maws = await launch(env);
            w.page = w.maws.page;
          },
        };
        world = w;
        let unkept: unknown = null;
        try {
          // within the teardown's reach: a setup that fails once the app runs ends it before the root is removed
          log('setup', { ok: true, admissionLoad: loadavg().map((n) => n.toFixed(2)), engine: versionOf(cfg.engine), sminos: pluginVersion(s.plugins.main), sminosOld: pluginVersion(s.plugins.old), root: '<scratch>' });
          await use(w);
        } finally {
          // the evidence before anything ends; a run whose evidence cannot be written fails, after its cleanup
          try {
            keepEvidence(w);
          } catch (error) {
            unkept = error;
          }
          for (const hold of w.holds.values()) hold.release();
          await w.maws.cleanup().catch((error: unknown) => console.error('[sheet-maws-live] the app’s cleanup', error));
          await stub.finish(SETTLE_MS); // what is in flight booked before the spend is written
          await stub.close();
          log('teardown', { ok: unkept === null, spentUsd: stub.spentUsd(), reservedUsd: stub.reservedUsd(), forwarded: stub.requests.filter((r) => r.answered === 'forwarded').length, refused: stub.requests.filter((r) => r.answered === 'refused').length, ...(unkept !== null && { evidence: String(unkept) }) });
          world = null;
        }
        if (unkept !== null) throw new Error(`the run’s evidence could not be kept: ${String(unkept)}`);
        guardClean(stub); // the guard's whole verdict once it has finished: a halt, or any request it refused
      });
    },
    { scope: 'worker', timeout: 5 * 60_000 },
  ],
  w: async ({ worldW }, use) => use(worldW),
});
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', timeout: 20 * 60_000 }); // a scene builds on the ones before it: after a failure the rest are skipped

// ---- evidence -----------------------------------------------------------------------------------------------------------
function log(step: string, evidence: Record<string, unknown>): void {
  const out = world?.cfg.out ?? process.env.SHEET_LIVE_OUT;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  appendFileSync(join(out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, ...evidence })}\n`);
}

let snapshots = 0;
/** Every sheet record as it stands (state.json, inbox.jsonl), copied under SHEET_LIVE_OUT/snapshots: an assertion's boundary. */
function snapshot(w: World, label: string): string {
  const to = join(w.cfg.out, 'snapshots', `${String(++snapshots).padStart(3, '0')}-${label.replace(/[^\w.-]+/g, '_')}`);
  mkdirSync(to, { recursive: true });
  const sheets = join(w.s.sminosHome, 'sheet');
  if (existsSync(sheets)) execFileSync('/bin/cp', ['-R', sheets, join(to, 'sheet')]);
  return basename(to);
}

/** One scene: its steps logged with what they read, each with a snapshot of the records; a failure logged, with a picture
 * of each window and a snapshot, and thrown. */
async function scene(w: World, name: string, body: (note: (step: string, evidence?: Record<string, unknown>) => void) => Promise<void>): Promise<void> {
  const note = (step: string, evidence: Record<string, unknown> = {}) => log(`${name}/${step}`, { ok: true, snapshot: snapshot(w, `${name}-${step}`), ...evidence });
  const from = w.stub.requests.length;
  try {
    await body(note);
    const unoffered = w.stub.requests.slice(from).find((r) => r.error?.startsWith('unoffered:'));
    if (unoffered) throw new Error(unoffered.error);
    log(name, { ok: true, spentUsd: w.stub.spentUsd() });
  } catch (error) {
    log(name, { ok: false, snapshot: snapshot(w, `${name}-FAILED`), error: String(error).slice(0, 6_000) });
    for (const [n, page] of w.maws.app.windows().entries()) await page.screenshot({ path: join(w.cfg.out, `${name}-FAILED-${n}.png`) }).catch(() => undefined);
    throw error;
  }
}

// The run's evidence, whole: each session's journal; the engine's transcripts as its configuration directory holds them
// (every conversation of every session, a /clear's earlier ones and the subagents' among them) with which session each
// id was; the mod's debug files; every request the stand-in was sent, its body whole. Any failure to write it is thrown.
function keepEvidence(w: World): void {
  const dir = join(w.cfg.out, 'sessions');
  mkdirSync(dir, { recursive: true });
  for (const sess of w.sessions.values()) {
    const journal = join(w.s.userData, 'engine-host', 'journal', sess.appId);
    if (existsSync(journal)) for (const file of readdirSync(journal)) copyFileSync(join(journal, file), join(dir, `${sess.scene}-${file}`));
  }
  writeFileSync(join(dir, 'index.json'), JSON.stringify([...w.sessions.values()].map((sess) => ({ scene: sess.scene, folder: basename(sess.dir), appId: sess.appId, sids: sess.sids })), null, 1));
  const projects = join(w.s.config, 'projects');
  if (existsSync(projects)) execFileSync('/bin/cp', ['-R', projects, join(w.cfg.out, 'transcripts')]);
  writeFileSync(join(w.cfg.out, 'requests.jsonl'), w.stub.requests.map((r) => JSON.stringify({ n: r.n, at: r.at, main: r.main, answered: r.answered, folder: folderOf(r) === null ? null : basename(folderOf(r)!), forwarded: r.forwarded, error: r.error, body: r.body })).join('\n'));
  if (existsSync(w.s.debug)) for (const file of readdirSync(w.s.debug)) copyFileSync(join(w.s.debug, file), join(dir, `debug-${file}`));
  for (const [name, path] of [['host.log', join(w.s.userData, 'supervisor', 'host.log')], ['mawsd.log', join(w.s.userData, 'mawsd', 'mawsd.log')]] as const) if (existsSync(path)) copyFileSync(path, join(w.cfg.out, name));
}

const versionOf = (bin: string) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout.trim();
const pluginVersion = (dir: string) => (JSON.parse(readFileSync(join(dir, '.claude-plugin/plugin.json'), 'utf8')) as { version: string }).version;
const scratchOf = (w: World): Scratch => ({ root: w.s.root, home: w.s.home, config: w.s.config, sminosHome: w.s.sminosHome, work: w.s.projects[8]!, envFile: join(w.s.root, 'env'), sminos: join(w.cfg.doperpowers, 'sminos/bin/sminos'), plugin: w.s.plugins.main });

// ---- reading -----------------------------------------------------------------------------------------------------------
const journal = (w: World, sess: Session): JournalRow[] => mawsJournal(w.s.userData, sess.appId);
/** The session's record (state.json), or an empty one while none is written: a scene waits on it to fill. */
const state = (w: World, sess: Session): RecordState =>
  existsSync(join(w.s.sminosHome, 'sheet', sess.sid, 'state.json')) ? recordState(scratchOf(w), sess.sid) : { questions: [], pending: [], closed: {}, verdicts: {}, inbox: { offset: 0 } };
const hasRecord = (w: World, sess: Session) => existsSync(join(w.s.sminosHome, 'sheet', sess.sid, 'state.json'));
const inbox = (w: World, sess: Session) => inboxLines(scratchOf(w), sess.sid);
const transcript = (w: World, sess: Session) => transcriptRows(scratchOf(w), sess.sid);
/** The requests the model was sent for a session's folder (its subagents' among them), in order. */
const requestsOf = (w: World, sess: Session) => w.stub.requests.filter((r) => folderOf(r) === sess.dir);
const subagent = (r: ModelRequest) => textsOf(messagesOf(r.body)[0]?.content).join('\n').includes('QSM-SUB');
const mainRequestsOf = (w: World, sess: Session) => requestsOf(w, sess).filter((r) => r.main && !subagent(r));
/** How many delivery blocks naming `key` the latest main request of the session holds in its history. */
function heldOnce(w: World, sess: Session, key: string): { count: number; message: number | null; request: number | null } {
  const last = mainRequestsOf(w, sess).at(-1);
  if (!last) return { count: 0, message: null, request: null };
  const blocks = deliveriesIn(last.body).filter((b) => b.keys.includes(key));
  return { count: blocks.length, message: blocks[0]?.message ?? null, request: last.n };
}
/** The message (by index) of a request's history that carries the ring's text. */
const ringMessage = (r: ModelRequest) => messagesOf(r.body).findIndex((m) => m.role === 'user' && textsOf(m.content).some((t) => t.includes(SHEET_RING)));
const status = async (w: World, sess: Session) => value(await invoke(w.page, 'session.status', { appSessionId: sess.appId }));
const record = async (w: World, sess: Session) => value(await invoke(w.page, 'session.get', { appSessionId: sess.appId }));

async function idle(w: World, sess: Session, ms = TURN_MS): Promise<void> {
  let calm: number | null = null;
  await until(`${sess.scene} idle`, ms, async () => {
    const st = await invoke(w.page, 'session.status', { appSessionId: sess.appId });
    if (!st.ok || st.value.process !== 'ready' || st.value.turn !== null) {
      calm = null;
      return false;
    }
    calm ??= Date.now();
    return Date.now() - calm >= 1_500;
  });
}
const noProcess = async (w: World, sess: Session) => {
  const rec = await invoke(w.page, 'session.get', { appSessionId: sess.appId });
  return rec.ok && rec.value !== null && rec.value.holder.kind === 'none';
};

// ---- acting --------------------------------------------------------------------------------------------------------------
/** A New chat in the scene's folder, its model the smallest, its first message typed and sent; the session once named. */
async function startSession(w: World, name: string, folder: number, prompt: string, opts: { mawsTools?: typeof FULL_MAWS_TOOL_SET; prestart?: boolean } = {}): Promise<Session> {
  const dir = w.s.projects[folder - 1]!;
  const debugBefore = readdirSync(w.s.debug).length;
  const { id } = await newChatTab(w.page, dir);
  value(await invoke(w.page, 'session.intent.patch', { appSessionId: id as AppSessionId, patch: { model: 'haiku', ...(opts.mawsTools && { mawsTools: opts.mawsTools }) } }));
  await composer(w.page).click();
  await w.page.keyboard.type(prompt);
  // the prestarted engine journals nothing until Send reveals it; its start is its debug file (the wrapper names one per start)
  if (opts.prestart) await until(`${name}'s prestart`, 60_000, () => readdirSync(w.s.debug).length > debugBefore);
  await w.page.keyboard.press('Enter');
  const sess: Session = { scene: name, dir, appId: id as AppSessionId, sid: '', sids: [] };
  w.sessions.set(name, sess);
  await until(`${name}'s engine session`, 90_000, async () => {
    const rec = await invoke(w.page, 'session.get', { appSessionId: sess.appId });
    sess.sid = (rec.ok && rec.value?.engineSessionId) || '';
    return sess.sid !== '';
  });
  sess.sids.push(sess.sid);
  await keep(w, sess, true); // no idle release but the one a scene asks for
  return sess;
}

/** The session in the main pane. */
async function show(w: World, sess: Session): Promise<void> {
  await (await sidebarRow(w.page, { appSessionId: sess.appId })).click();
  await expect(composer(w.page)).toBeVisible({ timeout: 15_000 });
  await composer(w.page).hover(); // off the sidebar, whose project rows open a hover card over the pane
}

/** A message the person types in the session's composer and sends. */
async function say(w: World, sess: Session, text: string): Promise<void> {
  await show(w, sess);
  await composer(w.page).click();
  await w.page.keyboard.type(text);
  await w.page.keyboard.press('Enter');
  // a typed `/<name>` opens the command list, whose Enter takes the command into the box; the next Enter sends it
  if (text.startsWith('/')) {
    await w.page.waitForTimeout(500);
    if (((await composer(w.page).textContent()) ?? '').trim() !== '') await w.page.keyboard.press('Enter');
  }
  await expect(composer(w.page), 'the box emptied: sent').toHaveText('', { timeout: 15_000 });
}

/** `/compact` as a person runs it: typed, which opens MAWS's Compact dialog, and its Compact pressed. */
async function compact(w: World, sess: Session): Promise<void> {
  await show(w, sess);
  await composer(w.page).click();
  await w.page.keyboard.type('/compact');
  await w.page.keyboard.press('Enter');
  const dialog = w.page.getByRole('dialog').filter({ hasText: 'Compact' });
  if (!(await dialog.isVisible())) await w.page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Compact', exact: true }).click({ timeout: 15_000 });
}

/** The session kept from the idle release (every session is, but the one a scene releases). */
const keep = async (w: World, sess: Session, kept: boolean) => value(await invoke(w.page, 'session.setKeep', { appSessionId: sess.appId, keep: kept }));

/** The engine host's log (supervisor/host.log). */
const hostLog = (w: World) => (existsSync(join(w.s.userData, 'supervisor', 'host.log')) ? readFileSync(join(w.s.userData, 'supervisor', 'host.log'), 'utf8') : '');

/** The lines of a log (each led by the time it was written) that hold `text`, written at `since` or later, oldest first. */
function stampedLines(path: string, text: string, since: number): { at: number; line: string }[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter((line) => line.includes(text)).map((line) => ({ at: Date.parse(line.slice(0, line.indexOf(' '))), line: line.slice(line.indexOf(' ') + 1) })).filter((l) => l.at >= since);
}
/** The engine host's lines about a session (the host names each of a session's lines by its id): the ringer's among them. */
const hostLines = (w: World, sess: Session, text: string, since = 0) => stampedLines(join(w.s.userData, 'supervisor', 'host.log'), `${sess.appId}: ${text}`, since);
/** The spine teller's lines about a session, in mawsd's log (it writes one for each start it makes or holds back, none
 * for a session that owes nothing or that it leaves alone). */
const tellerLines = (w: World, sess: Session, since = 0) => stampedLines(join(w.s.userData, 'mawsd', 'mawsd.log'), `[sheet teller] ${sess.appId}: `, since);
/** The journal's time of a row, as a number. */
const atOf = (row: JournalRow | undefined) => (row?.at === undefined ? Number.NaN : Date.parse(row.at));

/** What the index holds of a session's transcript (index.sqlite, read beside the spine): the size it read and the time of
 * the last record it took for activity. */
async function indexed(w: World, sess: Session): Promise<{ size: number; lastRecordAt: string | null; path: string | null } | null> {
  const got = await run('/usr/bin/sqlite3', ['-readonly', '-json', join(w.s.userData, 'index.sqlite'), `SELECT transcript_size AS size, last_record_at AS lastRecordAt, transcript_path AS path FROM sessions WHERE app_id = '${sess.appId}'`], { env: { PATH: '/usr/bin:/bin' } });
  if (got.status !== 0) throw new Error(`sqlite3: ${got.stderr}`);
  return got.stdout.trim() === '' ? null : ((JSON.parse(got.stdout) as { size: number; lastRecordAt: string | null; path: string | null }[])[0] ?? null);
}

/** A release: the session's keep mark cleared, so the host's idle release takes it once no interest holds it; answers the
 * host's line for it, once the session has no process. */
async function release(w: World, sess: Session): Promise<string> {
  await keep(w, sess, false);
  // left, since a session on screen is attended: Close on its own chat goes back to the session shown before
  const tab = mainTabs(w.page).locator(`[role="tab"][data-tab-id*="${sess.appId}"]`);
  if (await tab.count()) {
    await tab.click();
    await menu(w.maws.app, 'tab.close');
  }
  await expect(tab, `${sess.scene} left`).toHaveCount(0);
  const said = `idle release of ${sess.appId}: idle for`;
  const line = await until(`${sess.scene} released`, 120_000, () => hostLog(w).split('\n').find((l) => l.includes(said)) ?? null);
  await until(`${sess.scene} has no process`, 60_000, () => noProcess(w, sess));
  return line.replace(/^\S+ /, '');
}

/** The question's card in the side sheet, opened from its call's row in the session's transcript. */
async function openCard(w: World, sess: Session, id: string): Promise<void> {
  await show(w, sess);
  const asker = (state(w, sess).questions.find((x) => x.id === id) as { asker?: string } | undefined)?.asker ?? 'main';
  if (asker === 'main') {
    await w.page.locator('[data-region="main"]').getByRole('button', { name: SHEET_ROW.openName(id), exact: true }).last().click();
    await expect(cardOf(w.page, id), `the side sheet at ${id}`).toBeFocused({ timeout: 15_000 });
    return;
  }
  // a subagent's call has no row in the main transcript: the sheet opens from the session's row under Needs attention
  await (await sheetWaitingRow(w.page, sess.appId)).click({ timeout: 30_000 });
  await expect(cardOf(w.page, id), `the side sheet with ${id}`).toBeVisible({ timeout: 15_000 });
}

/** An answer sent in the side sheet: the option picked by label, a note typed if given, Send; answers its inbox line. */
async function answerInSheet(w: World, sess: Session, id: string, pick: string, note?: string): Promise<Record<string, unknown>> {
  await openCard(w, sess, id);
  await cardOf(w.page, id).getByRole('radio', { name: pick, exact: true }).click();
  if (note !== undefined) await sheetTool(w.page).getByRole('textbox', { name: SHEET_WORDS.answerName(id), exact: true }).fill(note);
  const before = inbox(w, sess).length;
  await sheetTool(w.page).getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
  return until(`${id}'s answer line`, 30_000, () => inbox(w, sess).slice(before).find((l) => l.kind === 'answer' && l.id === id) ?? null);
}

type Ran = { status: number | null; stdout: string; stderr: string };
/** A command run without blocking this process, whose event loop serves the model's stand-in. */
function run(bin: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd?: string; input?: string; argv0?: string; timeoutMs?: number }): Promise<Ran> {
  return new Promise((done, failed) => {
    const child = spawn(bin, args, { env: opts.env, cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'], ...(opts.argv0 !== undefined && { argv0: opts.argv0 }) });
    let [stdout, stderr] = ['', ''];
    child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      failed(new Error(`${basename(bin)} ${args.join(' ')} did not end within ${opts.timeoutMs ?? 60_000} ms: ${stdout}${stderr}`));
    }, opts.timeoutMs ?? 60_000);
    child.once('exit', (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr });
    });
    child.stdin.end(opts.input ?? '');
  });
}

/** A dismissal in the side sheet: Dismiss on the card, then Send if the sheet holds it for Send; answers its inbox line. */
async function dismissInSheet(w: World, sess: Session, id: string): Promise<Record<string, unknown>> {
  await openCard(w, sess, id);
  const before = inbox(w, sess).length;
  const line = () => inbox(w, sess).slice(before).find((l) => l.kind === 'dismiss' && l.id === id) ?? null;
  await cardOf(w.page, id).getByRole('button', { name: SHEET_WORDS.dismiss, exact: true }).click();
  const sent = await until(`${id}'s dismissal sent at once`, 3_000, line).catch(() => null);
  if (sent !== null) return sent;
  await sheetTool(w.page).getByRole('button', { name: /^Send/ }).click();
  return until(`${id}'s dismissal line`, 30_000, line);
}

/** `sminos` from a shell, the run's homes in its environment, answering its output. */
function sminos(w: World, args: string[], input?: string, cwd = w.s.root): Promise<Ran> {
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: w.s.home, CLAUDE_CONFIG_DIR: w.s.config, SMINOS_HOME: w.s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' };
  return run(join(w.cfg.doperpowers, 'sminos/bin/sminos'), args, { env, cwd, ...(input !== undefined && { input }) });
}

/** `engine.sheetOwed`, told as the spine's teller tells it, from a client of machine.sock; answers `held`. */
async function tellOwed(w: World, sessions: { appSessionId: AppSessionId; main: string[]; rest: string[] }[]): Promise<string[]> {
  const reached = await reachMachine(daemonPaths(w.s.userData), { build: 'sheet-maws-live' });
  if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
  try {
    const answer = await reached.link.request('engine.sheetOwed', { sessions });
    if (!answer.ok) throw new Error(`engine.sheetOwed: ${answer.error.code}: ${answer.error.message}`);
    return (answer.value as { held: string[] }).held;
  } finally {
    reached.link.close();
  }
}

/** The profile's engine host process (its pid), or null while none runs. */
function enginePid(w: World): number | null {
  const p = processesNaming(w.s.userData).find((proc) => /^maws-supervisor(\s|$)/.test(proc.command));
  return p?.pid ?? null;
}
/** How many welcomes mawsd's log holds from an engine host (each start of one, a handover's successor among them). */
const welcomes = (w: World) => (existsSync(join(w.s.userData, 'mawsd', 'mawsd.log')) ? readFileSync(join(w.s.userData, 'mawsd', 'mawsd.log'), 'utf8') : '').split('\n').filter((l) => /\[hosts\] connected to supervisor pid \d+ .*engine\.questionSheet/.test(l)).length;

/** Every main transcript row of the session in front whose kind is `kind` and whose text holds `text`. */
const rowsWith = (w: World, kind: string, text: string) => w.page.locator(`[data-region="main"] .transcript-row[data-kind="${kind}"]`).filter({ hasText: text });

/** The row line of question `id`, whichever call's row holds it, or ''. */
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
  return { tabs: await strip.locator('[role="tab"]').allTextContents(), active: await strip.locator('[role="tab"][aria-selected="true"]').allTextContents() };
}

const counts = (w: World, sess: Session) => ({ rings: ringRows(journal(w, sess)).length, requests: requestsOf(w, sess).length, spawns: spawnRows(journal(w, sess)).length });
const keyOf = (line: Record<string, unknown>) => String(line.key);
const newKey = () => `cli-${Math.random().toString(16).slice(2, 10)}${Date.now().toString(16).slice(-8)}`;

function need(w: World, name: string): Session {
  const sess = w.sessions.get(name);
  if (!sess) throw new Error(`this scene needs scene ${name}'s session, which this worker has not run`);
  return sess;
}

// ===========================================================================================================================
// The scenes, in Concrete Steps' order. A: 1 to 6 (and 17's channel); each later scene a session of its own.
// ===========================================================================================================================

test('scene 1: a new Default chat, prestarted, asks two questions on its sheet; nothing opens (A.a, A.o, A.p)', async ({ w }) => {
  await scene(w, 's1', async (note) => {
    const before = await sideStrip(w.page);
    const a = await startSession(w, 'A', 1, 'QSM-S1 Put two questions on your sheet.', { prestart: true });
    await until('the call of two', TURN_MS, () => state(w, a).questions.length === 2 || null);
    await idle(w, a);
    await keep(w, a, true);
    const rows = journal(w, a);
    const spawn = spawnRows(rows).at(-1)!;
    expect(spawn.envKeys, 'the spawn row names MAWS_QUESTION_SHEET').toContain('MAWS_QUESTION_SHEET');
    const settings = settingsOfSpawn(spawn) as { env?: Record<string, string> } | null;
    expect(settings?.env?.SMINOS_HOME, 'the settings name the scratch sminos home').toBe(w.s.sminosHome);
    const revealed = metaRows(rows, 'prestart').filter((r) => r.frame.phase === 'revealed');
    expect(revealed.length, 'Send took the prestarted engine').toBeGreaterThan(0);
    expect(state(w, a).questions.map((x) => x.id), 'state.json under the scratch sminos home holds q1 and q2').toEqual(['q1', 'q2']);
    expect(await sideStrip(w.page), 'the side column as it was').toEqual(before);
    await expect(sheetTool(w.page), 'nothing opened by itself').toHaveCount(0);
    const row = sheetRows(w.page).last();
    await expect.poll(() => rowLines(row), { timeout: 15_000, message: 'one line per question, each with Open' }).toEqual([`q1 | Route | ${Q.route.question} | Open`, `q2 | Winter | ${Q.winter.question} | Open`]);
    await expect((await sidebarRow(w.page, { appSessionId: a.appId })).getByRole('img', { name: WAITING }), 'the session’s row reads Question waiting').toBeVisible({ timeout: 15_000 });
    note('asserted', { envKeys: spawn.envKeys?.filter((k) => /SHEET|SMINOS/.test(k)), settingsHome: settings?.env?.SMINOS_HOME === w.s.sminosHome ? '<scratch>/s' : settings?.env?.SMINOS_HOME, prestartRevealed: revealed.map((r) => r.frame), questions: state(w, a).questions.map((x) => x.id), sideStrip: await sideStrip(w.page), lines: await rowLines(row) });
  });
});

test('scene 2: q1 answered in the side sheet of the idle session: one ring carries it once; the plain sentence is the person’s (A.b, A.t)', async ({ w }) => {
  await scene(w, 's2', async (note) => {
    const a = need(w, 'A');
    const NOTE = 'Start with the pier, please.';
    const line = await answerInSheet(w, a, 'q1', 'Isle Pier', NOTE);
    await until('q1 delivered', TURN_MS, () => state(w, a).closed.q1?.deliveredAt !== undefined);
    await idle(w, a);
    const rows = journal(w, a);
    expect(ringRows(rows), 'one sheet_ring row').toHaveLength(1);
    const held = heldOnce(w, a, keyOf(line));
    expect(held.count, 'the history holds q1’s envelope once').toBe(1);
    const last = mainRequestsOf(w, a).at(-1)!;
    expect(held.message, 'in the same message as the ring’s sentence').toBe(ringMessage(last));
    const carrier = textsOf(messagesOf(last.body)[held.message!]!.content).join('\n');
    for (const words of [Q.route.question, 'Isle Pier', NOTE]) expect(carrier, `the envelope holds ${words}`).toContain(words);
    expect(state(w, a).pending.some((p) => p.id === 'q1'), 'q1 left pending').toBe(false);
    expect(inbox(w, a).some((l) => l.kind === 'delivered'), 'the inbox holds no delivered line').toBe(false);
    await show(w, a);
    await expect(rowsWith(w, 'user', SHEET_SENTENCE), 'no message of the person’s for the ring').toHaveCount(0);
    await expect(rowsWith(w, 'notice', 'q1').or(rowsWith(w, 'notice', SHEET_ROW.ring)).first(), 'the sheet’s line').toBeVisible({ timeout: 15_000 });
    await expect.poll(() => lineFor(w.page, 'q1'), { timeout: 15_000, message: 'the line is the receipt' }).toBe(`q1 | Route | ${SHEET_ROW.arrow} Isle Pier`);
    note('the ring', { ring: ringRows(rows)[0], key: keyOf(line), request: held.request, message: held.message, receipt: await lineFor(w.page, 'q1') });

    // the sentence itself, as the person's message, alone and then beside an image, nothing being ready
    const drops = ringLines(w.s, a.sid).filter((l) => l.includes('dropped')).length;
    const n = mainRequestsOf(w, a).length;
    await say(w, a, SHEET_SENTENCE);
    await until('the sentence’s request', TURN_MS, () => mainRequestsOf(w, a).length > n || null);
    await idle(w, a);
    const sent = value(await invoke(w.page, 'session.send', { appSessionId: a.appId, content: [{ type: 'text', text: SHEET_SENTENCE }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1PX } }] as never }));
    await until('the image’s request', TURN_MS, () => mainRequestsOf(w, a).length > n + 1 || null);
    await idle(w, a);
    expect(ringLines(w.s, a.sid).filter((l) => l.includes('dropped')), 'the mod dropped neither').toHaveLength(drops);
    const [plain, imaged] = mainRequestsOf(w, a).slice(n, n + 2);
    expect(lastUserText(plain!.body).trim().endsWith(SHEET_SENTENCE), 'the request holds the sentence as the person’s message').toBe(true);
    const lastContent = messagesOf(imaged!.body).filter((m) => m.role === 'user').at(-1)!.content as { type: string }[];
    expect(lastContent.some((b) => b.type === 'image'), 'the image with the second').toBe(true);
    await show(w, a);
    await expect(rowsWith(w, 'user', SHEET_SENTENCE), 'drawn as theirs').toHaveCount(2, { timeout: 15_000 });
    note('the person’s sentence', { requests: [plain!.n, imaged!.n], sent: sent.disposition, dropsSince: ringLines(w.s, a.sid).filter((l) => l.includes('dropped')).length - drops, sentenceRows: await rowsWith(w, 'user', SHEET_SENTENCE).count() });
  });
});

test('scene 3: q2 through the real command: applied, closed, applied again, too-late; a cancelled queued answer starts nothing (A.d)', async ({ w }) => {
  await scene(w, 's3', async (note) => {
    const a = need(w, 'A');
    const [k1, k2, k3] = [newKey(), newKey(), newKey()];
    const lines = [
      { v: 1, key: k1, kind: 'answer', id: 'q2', revision: 1, picks: ['Keep them'], by: 'cli' },
      { v: 1, key: k2, kind: 'answer', id: 'q2', revision: 1, picks: ['Drop them'], by: 'cli' },
      { v: 1, key: k1, kind: 'answer', id: 'q2', revision: 1, picks: ['Keep them'], by: 'cli' },
      { v: 1, key: k3, kind: 'retract', target: k2, by: 'cli' },
    ];
    // one put each: within one put the door takes a retract before any answer (its step 3), which would cancel the second
    const results: { key: string; state: string }[] = [];
    for (const l of lines) {
      const put = await sminos(w, ['sheet', 'put', '--session', a.sid], `${JSON.stringify(l)}\n`);
      expect(put.status, `sheet put: ${put.stderr}`).toBe(0);
      results.push((JSON.parse(put.stdout) as { results: { key: string; state: string }[] }).results[0]!);
    }
    expect(results.map((r) => r.state), 'the door’s verdicts').toEqual(['applied', 'closed', 'applied', 'too-late']);
    await until('q2 delivered', TURN_MS, () => state(w, a).closed.q2?.deliveredAt !== undefined);
    await idle(w, a);
    expect(heldOnce(w, a, k1).count, 'q2 once, with the first answer').toBe(1);
    expect(heldOnce(w, a, k2).count, 'the refused one never').toBe(0);
    const block = deliveriesIn(mainRequestsOf(w, a).at(-1)!.body).find((b) => b.keys.includes(k1))!;
    expect(block.answered.find((x) => x.id === 'q2')?.picks, 'the first answer’s pick').toEqual([1]);
    note('q2', { verdicts: results.map((r) => r.state), delivered: state(w, a).closed.q2?.deliveredAt !== undefined });

    // a session with no process, one question open: an answer and its retract, both queued
    const b = await startSession(w, 'B', 2, 'QSM-S3B Put one question on your sheet.');
    await until('B asked', TURN_MS, () => (hasRecord(w, b) && state(w, b).questions.length === 1) || null);
    await idle(w, b);
    value(await invoke(w.page, 'session.stop', { appSessionId: b.appId, reason: 'stop' }));
    await until('B has no process', 60_000, () => noProcess(w, b));
    const spawns = counts(w, b).spawns; // before the act that could start it
    const putAt = Date.now();
    const k4 = newKey();
    const queued = await sminos(w, ['sheet', 'put', '--session', b.sid], `${JSON.stringify({ v: 1, key: k4, kind: 'answer', id: 'q1', revision: 1, picks: ['Write one'], by: 'cli' })}\n${JSON.stringify({ v: 1, key: newKey(), kind: 'retract', target: k4, by: 'cli' })}\n`);
    expect(queued.status, `sheet put: ${queued.stderr}`).toBe(0);
    expect((JSON.parse(queued.stdout) as { results: { state: string }[] }).results.map((r) => r.state), 'both queued').toEqual(['queued', 'queued']);
    // the spine has read the record (its model shows both lines): the change the teller's pass follows. B owes nothing
    // (its answer's retract is queued with it), and the teller writes no line for a session that owes nothing, so no
    // event marks that pass: the stated exception, the shortest wait past the read that covers the pass and a start's
    // first retry
    await until('the spine read the queued lines', 30_000, async () => {
      const read = await invoke(w.page, 'sheet.read', { session: b.sid });
      return read.ok && (read.value.model?.sent ?? []).length >= 2;
    });
    const readAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, TELLER_QUIET_MS));
    expect(counts(w, b).spawns, 'not started').toBe(spawns);
    expect(tellerLines(w, b, putAt).map((l) => l.line), 'the teller wrote nothing for B: no start made or held back').toEqual([]);
    expect(await noProcess(w, b), 'still no process').toBe(true);
    // its next start, the person's: the one launch since the put, after their message; nothing delivered for that question
    const n = requestsOf(w, b).length;
    const sayAt = Date.now();
    await say(w, b, 'QSM-S3B-NEXT go on.');
    await until('B’s start answered', TURN_MS, () => mainRequestsOf(w, b).length > 0 && requestsOf(w, b).length > n || null);
    await idle(w, b);
    const launches = metaRows(journal(w, b), 'spawn').slice(spawns);
    expect(launches.length, 'one launch since the put').toBe(1);
    expect(atOf(launches[0]), 'and it is the person’s, after their message').toBeGreaterThanOrEqual(sayAt - STAMP_SLACK_MS);
    const forQ1 = requestsOf(w, b).slice(n).flatMap((r) => deliveriesIn(r.body)).filter((d) => d.keys.includes(k4) || d.answered.some((x) => x.id === 'q1'));
    expect(forQ1, 'nothing delivered for that question').toEqual([]);
    note('B', { spawnsBeforePut: spawns, quietMsAfterRead: Date.now() - readAt, launchesSincePut: launches.length, launchAfterSayMs: atOf(launches[0]) - sayAt, deliveredForQ1: forQ1.length });
  });
});

test('scene 4: q3 dismissed in the side sheet rings nothing; it rides "go on" once (A.j)', async ({ w }) => {
  await scene(w, 's4', async (note) => {
    const a = need(w, 'A');
    const n = mainRequestsOf(w, a).length;
    await say(w, a, 'QSM-S4 Put one more question on your sheet.');
    await until('q3 asked', TURN_MS, () => state(w, a).questions.some((x) => x.id === 'q3') || null);
    await idle(w, a);
    expect(mainRequestsOf(w, a).length).toBeGreaterThan(n);
    const at = counts(w, a); // before the dismissal
    const lastN = w.stub.requests.length;
    await dismissInSheet(w, a, 'q3');
    await until('the dismissal pending', 30_000, () => state(w, a).pending.some((p) => p.id === 'q3') || null);
    await say(w, a, 'QSM-S4-GO go on.');
    // the next event after the dismissal is go on's request: nothing the model was sent, and no ring, came before it
    const goOn = await until('go on’s request', TURN_MS, () => mainRequestsOf(w, a).find((r) => r.n > lastN && lastUserText(r.body).includes('QSM-S4-GO')) ?? null);
    const before = requestsOf(w, a).filter((r) => r.n > lastN && r.n < goOn.n && !r.raw.includes('QSM-S4-GO'));
    const ringsAtGoOn = counts(w, a).rings - at.rings;
    expect(before.map((r) => r.n), 'no request between the dismissal and go on').toEqual([]);
    expect(ringsAtGoOn, 'no ring between the dismissal and go on').toBe(0);
    await idle(w, a);
    expect(counts(w, a).rings, 'nor after it').toBe(at.rings);
    const dismissals = deliveriesIn(goOn.body).filter((d) => d.dismissed.includes('q3'));
    expect(dismissals, 'the dismissal once').toHaveLength(1);
    expect(dismissals[0]!.message, 'as context on that message').toBe(messagesOf(goOn.body).length - 1);
    note('q3', { ringsBetween: ringsAtGoOn, requestsBetween: before.map((r) => r.n), request: goOn.n, dismissalMessage: dismissals[0]!.message, messages: messagesOf(goOn.body).length });
  });
});

test('scene 5: q4 asked, then a release: the session has no process while q4 is open (A.q)', async ({ w }) => {
  await scene(w, 's5', async (note) => {
    const a = need(w, 'A');
    await say(w, a, 'QSM-S5 Put a question on your sheet.');
    await until('q4 asked', TURN_MS, () => state(w, a).questions.some((x) => x.id === 'q4') || null);
    await idle(w, a);
    const line = await release(w, a);
    expect(await noProcess(w, a), 'no process').toBe(true);
    const st = state(w, a);
    expect(st.closed.q4, 'q4 open').toBeUndefined();
    expect(st.questions.some((x) => x.id === 'q4'), 'q4 open').toBe(true);
    note('released', { hostLog: line, holder: (await record(w, a))?.holder.kind, q4Closed: st.closed.q4 ?? null, q4Asked: st.questions.some((x) => x.id === 'q4') });
  });
});

test('scene 6: q4 answered in the app starts the released session with nothing sent; one ring carries it, marked (A.c)', async ({ w }) => {
  await scene(w, 's6', async (note) => {
    const a = need(w, 'A');
    const before = counts(w, a);
    const outsBefore = outUsers(journal(w, a)).length;
    const line = await answerInSheet(w, a, 'q4', 'Friday');
    await until('A started', 120_000, async () => counts(w, a).spawns > before.spawns && !(await noProcess(w, a)));
    await until('q4 delivered', TURN_MS, () => state(w, a).closed.q4?.deliveredAt !== undefined);
    await idle(w, a);
    await keep(w, a, true);
    const rows = journal(w, a);
    const outs = outUsers(rows).slice(outsBefore);
    expect(outs.map((o) => o.text), 'nothing sent but one ring').toEqual([SHEET_RING]);
    expect(ringRows(rows).length - before.rings, 'one ring after it is ready').toBe(1);
    const held = heldOnce(w, a, keyOf(line));
    expect(held.count, 'q4 once').toBe(1);
    const carrier = textsOf(messagesOf(mainRequestsOf(w, a).at(-1)!.body)[held.message!]!.content).join('\n');
    expect(carrier, 'marked as answered while the session was stopped').toContain('while this session was stopped');
    note('q4', { spawns: counts(w, a).spawns - before.spawns, outs: outs.length, request: held.request });
  });
});

test('scene 7a: a parked host woken by one answer from the command line: started, one ring, once; mawsd again delivers nothing more (A.c)', async ({ w }) => {
  await scene(w, 's7a', async (note) => {
    const c = await startSession(w, 'C', 3, 'QSM-S7A Put a question on your sheet.');
    await until('C asked', TURN_MS, () => state(w, c).questions.length === 1 || null);
    await idle(w, c);
    // every other session ends, so nothing but C's answer can start the host again
    for (const sess of w.sessions.values()) if (sess !== c) await invoke(w.page, 'session.stop', { appSessionId: sess.appId, reason: 'stop' }).catch(() => undefined);
    for (const sess of w.sessions.values()) if (sess !== c) await until(`${sess.scene} has no process`, 60_000, () => noProcess(w, sess));
    // the keeper: a client of machine.sock holds mawsd as an owner's unit daemon is held, so it stays while no app is there
    const keeper = await reachMachine(daemonPaths(w.s.userData), { build: 'sheet-maws-live-keeper' });
    if (!keeper.ok) throw new Error(`machine.sock: ${keeper.state}: ${keeper.why}`);
    try {
      const engine = (await status(w, c)).pid!;
      const host = value(await invoke(w.page, 'host.status', undefined)).supervisor!.pid;
      const before = counts(w, c);
      const killedAt = Date.now();
      process.kill(engine, 'SIGKILL');
      process.kill(host, 'SIGKILL');
      await w.maws.app.close();
      // mawsd starts a host killed under it again at once; parked is that host's own exit, asked by mawsd once no app
      // and no interest is left (mawsd's line for it), not the moment between the kill and the restart
      const mawsdLog = join(w.s.userData, 'mawsd', 'mawsd.log');
      const asked = await until('mawsd asked the host to exit', 120_000, () => stampedLines(mawsdLog, 'to exit idle', killedAt)[0] ?? null);
      const pid = /supervisor pid (\d+)/.exec(asked.line)?.[1] ?? '';
      const exited = await until('the host parked', 60_000, () => stampedLines(mawsdLog, `supervisor pid ${pid} exited`, asked.at)[0] ?? null);
      await until('no host process', 30_000, () => enginePid(w) === null || null);
      // the host's leaving is a change the teller's pass follows; with nothing owed it writes no line, so no event marks
      // that pass: the stated exception, the shortest wait past the parking that covers it and a start's first retry
      const parkedAt = exited.at;
      await new Promise((resolve) => setTimeout(resolve, TELLER_QUIET_MS));
      expect(enginePid(w), 'the host stays parked with nothing owed').toBeNull();
      const parked = { exit: exited.line, welcomes: stampedLines(mawsdLog, '[hosts] connected to supervisor pid', parkedAt).length, spawns: counts(w, c).spawns - before.spawns, quietMs: Date.now() - parkedAt };
      expect(parked.welcomes, 'no host welcomed while parked').toBe(0);
      const answeredAt = Date.now();
      const answered = await sminos(w, ['sheet', 'answer', '--session', c.sid, 'q1', '--pick', 'Red Line']);
      expect(answered.status, `sheet answer: ${answered.stderr}`).toBe(0);
      await until('the host started', 120_000, () => enginePid(w) !== null || null);
      // the next event, the host's welcome: the first since the parking, after the answer
      const welcome = await until('the host’s welcome', 120_000, () => stampedLines(join(w.s.userData, 'mawsd', 'mawsd.log'), '[hosts] connected to supervisor pid', parkedAt).find((l) => l.line.includes('engine.questionSheet')) ?? null);
      expect(welcome.at, 'the host woke after the answer, not before').toBeGreaterThanOrEqual(answeredAt - STAMP_SLACK_MS);
      await until('C delivered', TURN_MS, () => state(w, c).closed.q1?.deliveredAt !== undefined || null);
      const key = state(w, c).closed.q1!.key!;
      await until('the ring’s request', TURN_MS, () => heldOnce(w, c, key).count > 0 || null);
      const rows = journal(w, c);
      expect(spawnRows(rows).length - before.spawns, 'the session acquired once').toBe(1);
      expect(ringRows(rows).length - before.rings, 'one ring').toBe(1);
      const lastLaunch = rows.findLastIndex((r) => r.direction === 'meta' && r.frame.event === 'spawn');
      expect(outUsers(rows.slice(lastLaunch)).map((o) => o.text), 'nothing sent but the ring').toEqual([SHEET_RING]);
      expect(heldOnce(w, c, key).count, 'once').toBe(1);
      note('woken', { parked, answered: JSON.parse(answered.stdout), key, hostRestarted: enginePid(w) !== host, welcomeAfterAnswerMs: welcome.at - answeredAt, spawns: spawnRows(rows).length - before.spawns, rings: ringRows(rows).length - before.rings, held: heldOnce(w, c, key) });
      // mawsd again, nothing new: the session started once more at most, nothing more delivered
      await until('the ring’s turn ended', TURN_MS, () => journal(w, c).slice(lastLaunch).some((r) => r.direction === 'in' && r.frame.type === 'result') || null);
      keeper.link.close();
      const after = counts(w, c);
      const relaunchedAt = Date.now();
      await w.relaunch();
      // the new spine's sheet read for C: its first pass has a model to read. C owes nothing, and the teller writes no
      // line for it, so no event marks the pass: the stated exception, the shortest wait past the read that covers it and
      // a start's first retry
      await until('the new spine read C’s record', 60_000, async () => {
        const read = await invoke(w.page, 'sheet.read', { session: c.sid });
        return (read.ok && read.value.model !== null && read.value.model !== undefined) || null;
      });
      await new Promise((resolve) => setTimeout(resolve, TELLER_QUIET_MS));
      const again = { spawns: counts(w, c).spawns - after.spawns, rings: ringRows(journal(w, c)).length - after.rings, held: heldOnce(w, c, key).count, teller: tellerLines(w, c, relaunchedAt).map((l) => l.line) };
      expect(again.spawns, 'started once more at most').toBeLessThanOrEqual(1);
      expect(again.rings, 'no second ring').toBe(0);
      expect(again.held, 'nothing more delivered: the history holds it once').toBe(1);
      note('mawsd again', again);
    } finally {
      keeper.link.close();
    }
  });
});

test('scene 7b: a dead subagent’s question answered starts its session under the running host with nothing sent; one ring names the asker (A.c)', async ({ w }) => {
  await scene(w, 's7b', async (note) => {
    const alive = await startSession(w, 'D', 4, 'QSM-S9H Say ready.');
    await idle(w, alive);
    const e = await startSession(w, 'E', 5, 'QSM-S7B Start a subagent that asks.');
    await until('the subagent asked', TURN_MS, () => state(w, e).questions.length === 1 || null);
    await until('the subagent waits', TURN_MS, () => requestsOf(w, e).some((r) => tailOf(r).includes('toolu_sub7b_ask')) || null);
    const host = enginePid(w);
    const welcomed = welcomes(w);
    const queueBefore = value(await invoke(w.page, 'session.queue.list', { appSessionId: e.appId }));
    const before = counts(w, e);
    process.kill((await status(w, e)).pid!, 'SIGKILL');
    await until('E has no process', 60_000, () => noProcess(w, e));
    expect(await noProcess(w, alive), 'the other session still runs').toBe(false);
    const id = state(w, e).questions[0]!.id;
    const line = await answerInSheet(w, e, id, 'Pier Two');
    await until('E delivered', TURN_MS, () => state(w, e).closed[id]?.deliveredAt !== undefined || null);
    await until('the ring’s request', TURN_MS, () => heldOnce(w, e, keyOf(line)).count > 0 || null);
    await idle(w, e);
    const rows = journal(w, e);
    expect(enginePid(w), 'under the host that was already running').toBe(host);
    expect(welcomes(w), 'no second welcome').toBe(welcomed);
    expect(spawnRows(rows).length - before.spawns, 'started once').toBe(1);
    expect(ringRows(rows).length - before.rings, 'one ring').toBe(1);
    const lastLaunch = rows.findLastIndex((r) => r.direction === 'meta' && r.frame.event === 'spawn');
    expect(outUsers(rows.slice(lastLaunch)).map((o) => o.text), 'nothing sent but the ring').toEqual([SHEET_RING]);
    const held = heldOnce(w, e, keyOf(line));
    expect(held.count, 'once').toBe(1);
    const carrier = textsOf(messagesOf(mainRequestsOf(w, e).at(-1)!.body)[held.message!]!.content).join('\n');
    expect(carrier, 'named as the subagent’s, which has ended').toMatch(/from the subagent asker.*which has ended/);
    expect(value(await invoke(w.page, 'session.queue.list', { appSessionId: e.appId })).entries, 'its retained messages as they were').toEqual(queueBefore.entries);
    note('E', { host: host === enginePid(w), welcomes: welcomes(w) - welcomed, key: keyOf(line), request: held.request, named: /from the subagent asker[^"]*/.exec(carrier)?.[0] });
  });
});

test('scene 8a: an answer on a tool result rings nothing; a Stop at the ring’s start, a dismissal, then "go on" (A.e, A.f)', async ({ w }) => {
  await scene(w, 's8a', async (note) => {
    const f = await startSession(w, 'F', 6, 'QSM-S8A Ask, then wait.');
    await until('q1 asked and the wait running', TURN_MS, () => requestsOf(w, f).some((r) => tailOf(r).includes('toolu_s8a_ask6')) || null);
    const ringsAt = counts(w, f).rings;
    const l6 = await answerInSheet(w, f, 'q1', 'Retry');
    await until('the first answer pending', 30_000, () => state(w, f).pending.some((p) => p.key === keyOf(l6)) || null);
    writeFileSync(gateOf('s8a'), '');
    await until('two more asked', TURN_MS, () => (['q2', 'q3'].every((id) => state(w, f).questions.some((x) => x.id === id)) ? true : null));
    await idle(w, f);
    expect(counts(w, f).rings, 'no ring for the first').toBe(ringsAt);
    const onResult = requestsOf(w, f).find((r) => tailOf(r).includes('toolu_s8a_wait'))!;
    expect(deliveriesIn(onResult.body).filter((d) => d.keys.includes(keyOf(l6))), 'the first once, on the wait’s result').toHaveLength(1);
    // the second answered; the ring's turn held at the model; Stop as soon as it starts. The count is taken there, before
    // the Stop: the ring and its held request are in it
    w.holds.set('ring:F', { release: () => undefined, asked: false });
    const l7 = await answerInSheet(w, f, 'q2', 'UTC');
    await until('the ring’s turn started', 60_000, () => w.holds.get('ring:F')!.asked || null);
    const atStop = counts(w, f);
    const lastN = w.stub.requests.length;
    const stopAt = Date.now();
    value(await invoke(w.page, 'session.interrupt', { appSessionId: f.appId, cancelEngineQueued: false, holdEngineQueued: true }));
    w.holds.get('ring:F')!.release();
    w.holds.delete('ring:F');
    // the ring's end as the ringer read it, and its next pass: the deadline its end arms (the first of RING_STILL_MS),
    // where the answer is all in the Stop's hold and nothing is written. That pass writes no line: the stated exception,
    // the wait to its due time past the end's line
    const ended = await until('the ringer read the Stop', 60_000, () => hostLines(w, f, 'sheet ring: ended', stopAt)[0] ?? null);
    expect(ended.line, 'the ring ended by the Stop').toContain('sheet ring: ended stopped');
    await idle(w, f);
    // the third dismissed (a dismissal is in no table: nothing for the ringer to read); then go on
    await dismissInSheet(w, f, 'q3');
    await until('the dismissal pending', 30_000, () => state(w, f).pending.some((p) => p.id === 'q3') || null);
    const due = ended.at + RING_STILL_MS[0] + PASS_SLACK_MS;
    if (Date.now() < due) await new Promise((resolve) => setTimeout(resolve, due - Date.now()));
    await say(w, f, 'QSM-S8A-GO go on.');
    // the next event after the Stop is go on's request: nothing the model was sent, no ring and no launch came before it
    const goOn = await until('go on’s request', TURN_MS, () => mainRequestsOf(w, f).find((r) => r.n > lastN && lastUserText(r.body).includes('QSM-S8A-GO')) ?? null);
    const between = { requests: requestsOf(w, f).filter((r) => r.n > lastN && r.n < goOn.n && !r.raw.includes('QSM-S8A-GO')).map((r) => r.n), rings: counts(w, f).rings - atStop.rings, spawns: counts(w, f).spawns - atStop.spawns, ringerSinceEnd: hostLines(w, f, 'sheet ring: written', ended.at).map((l) => l.line) };
    expect(between, 'no request, ring or launch between the Stop and go on').toEqual({ requests: [], rings: 0, spawns: 0, ringerSinceEnd: [] });
    await idle(w, f);
    expect(counts(w, f).rings, 'and no ring after go on').toBe(atStop.rings);
    const second = deliveriesIn(goOn.body).filter((d) => d.keys.includes(keyOf(l7)));
    expect(second, 'the second once: in the stopped turn or with go on, never both').toHaveLength(1);
    expect(deliveriesIn(goOn.body).filter((d) => d.dismissed.includes('q3')), 'go on carries the dismissal').toHaveLength(1);
    const where = second[0]!.message === messagesOf(goOn.body).length - 1 ? 'with go on' : 'in the stopped turn';
    note('F', { firstOnResult: onResult.n, second: where, goOn: goOn.n, ended: ended.line, waitedPastEndMs: Date.now() - ended.at, betweenStopAndGoOn: between });
  });
});

test('scene 8b: an answer in an open turn, the table told, a Stop and a release: nothing until "go on", which carries it once (A.f)', async ({ w }) => {
  await scene(w, 's8b', async (note) => {
    w.holds.set('s8b', { release: () => undefined, asked: false });
    const g = await startSession(w, 'G', 7, 'QSM-S8B Ask, then think.');
    await until('the turn held after the ask', TURN_MS, () => w.holds.get('s8b')!.asked || null);
    const line = await answerInSheet(w, g, 'q1', 'Cache it');
    await until('the answer pending', 30_000, () => state(w, g).pending.some((p) => p.key === keyOf(line)) || null);
    expect(ringRows(journal(w, g)), 'no ring: a turn is open').toHaveLength(0);
    await tellOwed(w, [{ appSessionId: g.appId, main: [keyOf(line)], rest: [] }]);
    // the count before the Stop: the held reply's request is in it
    const atStop = counts(w, g);
    const lastN = w.stub.requests.length;
    const stopAt = Date.now();
    value(await invoke(w.page, 'session.interrupt', { appSessionId: g.appId, cancelEngineQueued: false, holdEngineQueued: true }));
    w.holds.get('s8b')!.release();
    await idle(w, g);
    const released = await release(w, g);
    // the teller's pass on the released session, which it does not start: every answer it owes is in the Stop's hold
    const passed = await until('the teller’s pass on G', 120_000, () => tellerLines(w, g, stopAt)[0] ?? null);
    expect(passed.line, 'the teller held back for the Stop’s hold').toContain('every answer it owes is in a Stop');
    const sayAt = Date.now();
    await say(w, g, 'QSM-S8B-GO go on.');
    // the next event after the Stop is go on's request: nothing the model was sent and no ring before it, and the one
    // launch since the Stop is go on's
    const goOn = await until('go on’s request', TURN_MS, () => mainRequestsOf(w, g).find((r) => r.n > lastN && lastUserText(r.body).includes('QSM-S8B-GO')) ?? null);
    const launches = metaRows(journal(w, g), 'spawn').slice(atStop.spawns);
    const between = { requests: requestsOf(w, g).filter((r) => r.n > lastN && r.n < goOn.n && !r.raw.includes('QSM-S8B-GO')).map((r) => r.n), rings: counts(w, g).rings - atStop.rings, launchesBeforeSay: launches.filter((r) => atOf(r) < sayAt - STAMP_SLACK_MS).length };
    expect(between, 'no request, ring or launch between the Stop and go on, the release included').toEqual({ requests: [], rings: 0, launchesBeforeSay: 0 });
    await idle(w, g);
    expect(spawnRows(journal(w, g)).length - atStop.spawns, 'go on started it').toBe(1);
    expect(counts(w, g).rings, 'no ring after it either').toBe(atStop.rings);
    expect(heldOnce(w, g, keyOf(line)).count, 'the answer once').toBe(1);
    note('G', { key: keyOf(line), released, teller: passed.line, goOn: goOn.n, betweenStopAndGoOn: between, held: heldOnce(w, g, keyOf(line)) });
  });
});

test('scene 9: rings that find nothing are dropped, leave nothing, and wait; after a /clear, landed and pending (A.e, A.g)', async ({ w }) => {
  await scene(w, 's9', async (note) => {
    const other = need(w, 'D');
    const twoDropped = async (sess: Session, label: string) => {
      await show(w, sess);
      const main = w.page.locator('[data-region="main"] .transcript-row');
      const rowsBefore = await main.count();
      await show(w, other); // the session out of view, so an unread mark could be set
      const unreadBefore = await until(`${label}: the session read`, 15_000, async () => ((await record(w, sess))?.unread === false ? { unread: false } : null)).catch(async () => ({ unread: (await record(w, sess))?.unread }));
      const indexBefore = await indexed(w, sess);
      log(`s9/${label}: unread before`, { ...unreadBefore, index: indexBefore });
      expect(unreadBefore.unread, `${label}: no unread mark before the rings`).toBe(false);
      const rings0 = ringRows(journal(w, sess)).length;
      const drops0 = ringLines(w.s, sess.sids).filter((l) => l.includes('dropped')).length;
      const requests0 = requestsOf(w, sess).length;
      await tellOwed(w, [{ appSessionId: sess.appId, main: ['cli-nokey00000000'], rest: [] }]);
      await until(`${label}: two rings`, 120_000, () => ringRows(journal(w, sess)).length - rings0 >= 2 || null);
      await tellOwed(w, []);
      await until(`${label}: both dropped`, 30_000, () => ringLines(w.s, sess.sids).filter((l) => l.includes('dropped')).length - drops0 >= 2 || null);
      await until(`${label}: the second ring ended`, 30_000, () => {
        const rows = journal(w, sess);
        const second = ringRows(rows)[rings0 + 1]!;
        return rows.some((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.command_uuid === second && r.frame.state === 'completed') || null;
      });
      const rows = journal(w, sess);
      const rings = ringRows(rows).slice(rings0, rings0 + 2);
      expect(ringRows(rows).length - rings0, `${label}: two rings, then none once the table is empty`).toBe(2);
      expect(requestsOf(w, sess).length, `${label}: no request`).toBe(requests0);
      const completed = (uuid: string) => rows.find((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.command_uuid === uuid && r.frame.state === 'completed');
      const written = (uuid: string) => rows.find((r) => r.direction === 'out' && r.frame.uuid === uuid);
      const gap = Date.parse(written(rings[1]!)!.at!) - Date.parse(completed(rings[0]!)!.at!);
      // the journal stamps a row as it files it, a moment after the host read the end it arms the wait from (1999 ms seen)
      expect(gap, `${label}: the second no sooner than two seconds after the first’s end`).toBeGreaterThanOrEqual(2_000 - STAMP_SLACK_MS);
      // the index has read the transcript through the drops' records (its size as the file's now), the session still out
      // of view: only then does its unread mark say what the drops did
      const transcriptFile = indexBefore?.path ?? null;
      if (transcriptFile === null) throw new Error(`${label}: the index names no transcript for the session`);
      const ingested = await until(`${label}: the index read the drops`, 60_000, async () => {
        const now = await indexed(w, sess);
        return now !== null && now.size === statSync(transcriptFile).size && now.size > indexBefore!.size ? now : null;
      });
      const unreadAfter = (await record(w, sess))?.unread;
      log(`s9/${label}: unread after the index read the drops`, { unread: unreadAfter, index: ingested, before: indexBefore });
      expect(unreadAfter, `${label}: no unread mark`).toBe(false);
      expect(ingested.lastRecordAt, `${label}: the drops are no activity: the last record’s time as before`).toBe(indexBefore!.lastRecordAt);
      await show(w, sess);
      await expect(main, `${label}: no row or notice live`).toHaveCount(rowsBefore);
      await expect(main.filter({ hasText: SHEET_SENTENCE }).or(main.filter({ hasText: SHEET_RING_DROP })), `${label}: neither the sentence nor the drop shown`).toHaveCount(0);
      await w.page.reload();
      await show(w, sess);
      await expect(main, `${label}: no row or notice after a reload`).toHaveCount(rowsBefore);
      return { rings, gapMs: gap, drops: ringLines(w.s, sess.sids).filter((l) => l.includes('dropped')).slice(-2), requests: requestsOf(w, sess).length - requests0, unread: unreadAfter, index: { before: indexBefore, after: ingested } };
    };
    const h = await startSession(w, 'H', 8, 'QSM-S9H Say ready.');
    await idle(w, h);
    note('nothing pending', await twoDropped(h, 'nothing pending'));

    // landed, then /clear: F's first answer landed in scene 8a
    const f = need(w, 'F');
    const oldSid = f.sid;
    const landedKey = state(w, f).closed.q1!.key!;
    const landedBefore = heldOnce(w, f, landedKey).count;
    const requestsAtClear = requestsOf(w, f).length;
    await say(w, f, '/clear');
    await until('F’s new conversation', 60_000, async () => {
      const id = (await record(w, f))?.engineSessionId;
      return (id != null && id !== oldSid) || null;
    });
    f.sid = (await record(w, f))!.engineSessionId!;
    f.sids.push(f.sid);
    await until('the old record gone', 30_000, () => !existsSync(join(w.s.sminosHome, 'sheet', oldSid, 'state.json')) || null);
    await idle(w, f);
    note('landed, cleared', await twoDropped(f, 'landed'));
    expect(landedBefore, 'once in the conversation that asked').toBe(1);
    expect(requestsOf(w, f).slice(requestsAtClear).filter((r) => r.raw.includes(landedKey)), 'not in the new one').toEqual([]);

    // pending, then /clear: I's answer held by a Stop
    w.holds.set('s9i', { release: () => undefined, asked: false });
    const i = await startSession(w, 'I', 9, 'QSM-S9I Ask, then think.');
    await until('I held after the ask', TURN_MS, () => w.holds.get('s9i')!.asked || null);
    const line = await answerInSheet(w, i, 'q1', 'JSON');
    await until('I’s answer pending', 30_000, () => state(w, i).pending.some((p) => p.key === keyOf(line)) || null);
    value(await invoke(w.page, 'session.interrupt', { appSessionId: i.appId, cancelEngineQueued: false, holdEngineQueued: true }));
    w.holds.get('s9i')!.release();
    await idle(w, i);
    const iOld = i.sid;
    await say(w, i, '/clear');
    await until('I’s new conversation', 60_000, async () => {
      const id = (await record(w, i))?.engineSessionId;
      return (id != null && id !== iOld) || null;
    });
    i.sid = (await record(w, i))!.engineSessionId!;
    i.sids.push(i.sid);
    await until('I’s old record gone', 30_000, () => !existsSync(join(w.s.sminosHome, 'sheet', iOld, 'state.json')) || null);
    await idle(w, i);
    note('pending, cleared', await twoDropped(i, 'pending'));
    expect(requestsOf(w, i).filter((r) => r.raw.includes(keyOf(line))), 'the pending one in neither').toEqual([]);
  });
});

test('scene 10: a terminal session answered while closed, resumed in MAWS with its stored tool maws: launched with the sheet, the answer once (A.h)', async ({ w }) => {
  await scene(w, 's10', async (note) => {
    const dir = w.s.projects[9]!;
    // the terminal: C3's driver's setup, its engine the pinned one, its model the stand-in, its homes the run's
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', HOME: w.s.home, CLAUDE_CONFIG_DIR: w.s.config, SMINOS_HOME: w.s.sminosHome, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', SMINOS_QUESTION_SHEET: '1', DISABLE_AUTOUPDATER: '1', ANTHROPIC_BASE_URL: w.stub.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' };
    const envFile = join(w.s.root, 'env');
    writeFileSync(envFile, Object.entries(env).map(([k, v]) => `export ${k}='${v.replaceAll("'", `'\\''`)}'\n`).join(''), { mode: 0o600 });
    const cfg: LiveConfig = { doperpowers: w.cfg.doperpowers, out: w.cfg.out, claude: w.cfg.engine, model: 'haiku', gateway: {}, capUsd: w.cfg.capUsd, keep: false };
    const terminals = new Terminals(cfg, { ...scratchOf(w), work: dir, envFile, plugin: w.s.plugins.main });
    const t: Session = { scene: 'T', dir, appId: '' as AppSessionId, sid: '', sids: [] };
    // C2's stand-in surface, as C3's driver runs it: a terminal takes the sheet only while a surface is alive (MAWS's own
    // page is off under the run, MAWS_SHEET_PAGE=0)
    const surface = spawnSurface(cfg, { ...scratchOf(w), work: dir, envFile });
    try {
      await surfaceRegistered({ ...scratchOf(w), work: dir, envFile });
      ({ sid: t.sid } = await terminals.open('t10'));
      t.sids.push(t.sid);
      await terminals.say('t10', 'QSM-S10 Put a question on your sheet.');
      await until('the terminal asked', TURN_MS, () => state(w, t).questions.length === 1 || null, () => terminals.pane('t10'));
      await until('the terminal’s turn ended', TURN_MS, () => requestsOf(w, t).some((r) => tailOf(r).includes('toolu_s10_ask')) || null, () => terminals.pane('t10'));
    } finally {
      await terminals.closeAll();
      await stopSurface(surface);
    }
    await until('the terminal’s engine gone', 30_000, () => !processesNaming(w.cfg.engine).some((p) => p.command.includes('--plugin-dir') && !p.command.includes('--input-format')) || null);
    const answered = await sminos(w, ['sheet', 'answer', '--session', t.sid, 'q1', '--pick', 'No header']);
    expect(answered.status, `sheet answer: ${answered.stderr}`).toBe(0);
    const result = (JSON.parse(answered.stdout) as { results: { key: string; state: string }[] }).results[0]!;
    expect(result.state, 'queued').toBe('queued');
    value(await invoke(w.page, 'session.projects.add', { directory: dir }));
    await until('the terminal’s session listed', 60_000, async () => {
      t.appId = (value(await invoke(w.page, 'session.list', {})).sessions.find((r) => r.engineSessionId === t.sid)?.appId ?? '') as AppSessionId;
      return t.appId !== '' || null;
    });
    w.sessions.set('T', t);
    // its listing is a change the teller's pass follows (the answer is queued, so it owes one); a terminal ran it last,
    // so the pass leaves it alone, and writes no line for that: the stated exception, the shortest wait past the
    // listing that covers the pass and a start's first retry
    const listedAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, TELLER_QUIET_MS));
    expect(spawnRows(journal(w, t)), 'no launch before the person resumes it').toHaveLength(0);
    expect(tellerLines(w, t).map((l) => l.line), 'the teller wrote nothing for it: no start made or held back').toEqual([]);
    const storedBefore = (await record(w, t))?.mawsTools ?? null;
    const sayAt = Date.now();
    await say(w, t, 'QSM-S10-GO go on.');
    await until('the answer delivered', TURN_MS, () => state(w, t).closed.q1?.deliveredAt !== undefined || null);
    await idle(w, t);
    const launches = metaRows(journal(w, t), 'spawn');
    expect(launches.length, 'one launch, the person’s').toBe(1);
    expect(atOf(launches[0]), 'after their message').toBeGreaterThanOrEqual(sayAt - STAMP_SLACK_MS);
    const spawn = spawnRows(journal(w, t))[0]!;
    expect((spawn.mawsTools as { question?: string } | undefined)?.question, 'the launch’s set has question engine').toBe('engine');
    expect(spawn.envKeys, 'a sheet launch').toContain('MAWS_QUESTION_SHEET');
    expect((await record(w, t))?.mawsTools ?? null, 'the record’s stored set unchanged').toEqual(storedBefore);
    const tools = ((mainRequestsOf(w, t).at(-1)!.body.tools as { name: string }[] | undefined) ?? []).map((x) => x.name);
    expect(tools, 'no ask').not.toContain('mcp__maws__ask');
    const key = state(w, t).closed.q1!.key!;
    expect(heldOnce(w, t, key).count, 'the answer once').toBe(1);
    note('T', { answered: result.state, quietMsAfterListing: sayAt - listedAt, spawnAfterSayMs: atOf(launches[0]) - sayAt, spawnMawsTools: spawn.mawsTools, stored: storedBefore, tools: tools.filter((x) => /ask|sheet/i.test(x)), key, held: heldOnce(w, t, key) });
  });
});

test('scene 11: a running subagent gets its answer directly; an ended one’s answer arrives by a ring naming it (A.i, A.r)', async ({ w }) => {
  await scene(w, 's11', async (note) => {
    const j = await startSession(w, 'J', 11, 'QSM-S11A Start the first asker.');
    const subA = () => requestsOf(w, j).filter((r) => textsOf(messagesOf(r.body)[0]?.content).join('').includes('QSM-SUB11A'));
    await until('A asked and waits', TURN_MS, () => subA().some((r) => tailOf(r).includes('toolu_sub11a_ask')) || null);
    const ringsAt = counts(w, j).rings;
    const qa = state(w, j).questions.find((x) => x.question === Q.sub1.question)!.id;
    const la = await answerInSheet(w, j, qa, 'Quay B');
    await until('A’s answer pending for it', 30_000, () => state(w, j).pending.some((p) => p.key === keyOf(la)) || null);
    writeFileSync(gateOf('s11'), '');
    await until('A’s answer delivered', TURN_MS, () => state(w, j).closed[qa]?.deliveredAt !== undefined || null);
    await until('A done and its turn ended', TURN_MS, () => mainRequestsOf(w, j).some((r) => r.raw.includes('SUB 11A DONE')) || null);
    await idle(w, j);
    // the tool's send: a message of the subagent's history after its running call's result, opening with the send's line,
    // whose envelope holds the first answer
    const inSub = subA().find((r) => tailOf(r).includes('toolu_sub11a_wait'))!;
    const subMessages = messagesOf(inSub.body);
    const resultAt = subMessages.findIndex((m) => Array.isArray(m.content) && (m.content as { type?: string; tool_use_id?: string }[]).some((b) => b.type === 'tool_result' && b.tool_use_id === 'toolu_sub11a_wait'));
    const sends = deliveriesIn(inSub.body).filter((d) => d.keys.includes(keyOf(la)));
    expect(sends, 'the first answer once in the subagent’s history').toHaveLength(1);
    const sendText = textsOf(subMessages[sends[0]!.message]!.content).join('\n');
    expect(sends[0]!.message, 'after its running call’s result').toBeGreaterThan(resultAt);
    expect(resultAt, 'which the history holds').toBeGreaterThanOrEqual(0);
    // the engine puts the send in a message of its own, under its own line ("The coordinator sent a message while you
    // were working:"); the tool's text in it opens with the send's line, the envelope after it
    const sendLines = sendText.split('\n');
    const opening = sendLines.findIndex((l) => l.startsWith(SEND_LINE));
    const envelopeAt = sendLines.findIndex((l) => l.startsWith('<sheet-delivery>') && l.includes(keyOf(la)));
    expect(opening >= 0 && opening < envelopeAt, `the tool’s send, its opening line before the envelope (lines ${opening}, ${envelopeAt})`).toBe(true);
    expect(sends[0]!.answered.find((x) => x.id === qa)?.picks, 'A’s pick: Quay B, the second option (picks count from 1)').toEqual([2]);
    expect(sendText, 'with A’s question’s words').toContain(Q.sub1.question);
    expect(mainRequestsOf(w, j).some((r) => r.raw.includes(keyOf(la))), 'and in none of the main conversation’s').toBe(false);
    expect(counts(w, j).rings, 'no ring for it').toBe(ringsAt);
    await say(w, j, 'QSM-S11B Start the second asker.');
    await until('B asked', TURN_MS, () => state(w, j).questions.some((x) => x.question === Q.sub2.question) || null);
    await until('B done and its turn ended', TURN_MS, () => mainRequestsOf(w, j).some((r) => r.raw.includes('SUB 11B DONE')) || null);
    await idle(w, j);
    const qb = state(w, j).questions.find((x) => x.question === Q.sub2.question)!.id;
    const notices = textsOf(messagesOf(mainRequestsOf(w, j).at(-1)!.body).flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]))).flatMap((t) => t.split('\n')).filter((t) => /ended with questions? still open/.test(t));
    expect(notices, 'the ended subagent’s notice once').toHaveLength(1);
    expect(notices[0], 'naming asker B').toMatch(/subagent asker B\b/);
    expect(notices[0], 'and B’s question').toMatch(new RegExp(`\\b${qb}\\b`));
    const lb = await answerInSheet(w, j, qb, 'Berth B');
    await until('B’s answer delivered', TURN_MS, () => state(w, j).closed[qb]?.deliveredAt !== undefined || null);
    await idle(w, j);
    expect(counts(w, j).rings - ringsAt, 'the second arrives by a ring').toBe(1);
    const held = heldOnce(w, j, keyOf(lb));
    expect(held.count).toBe(1);
    const carrier = textsOf(messagesOf(mainRequestsOf(w, j).at(-1)!.body)[held.message!]!.content).join('\n');
    expect(carrier, 'its envelope names the asker').toMatch(/from the subagent asker B/);
    expect(carrier, 'and holds the question’s words').toContain(Q.sub2.question);
    note('J', { first: keyOf(la), firstIn: { request: inSub.n, message: sends[0]!.message, afterResult: resultAt, role: subMessages[sends[0]!.message]!.role, lines: sendLines.slice(0, envelopeAt + 1).map((l) => (l.startsWith('<sheet-delivery>') ? '<the envelope>' : l)) }, second: keyOf(lb), notice: notices[0], named: /from the subagent asker B[^"]*/.exec(carrier)?.[0], rings: counts(w, j).rings - ringsAt });
  });
});

/** A real-model scene's reply in the ring's turn: the main agent's text after the session's last ring. */
async function replyAfterRing(w: World, sess: Session, ringsBefore: number): Promise<string> {
  await until('the ring', TURN_MS, () => ringRows(journal(w, sess)).length > ringsBefore || null);
  const ring = () => ringRows(journal(w, sess)).at(-1)!;
  await until('the ring’s turn ended', TURN_MS, () => {
    const rows = journal(w, sess);
    const at = rows.findIndex((r) => r.direction === 'out' && r.frame.uuid === ring());
    return rows.slice(at).some((r) => r.direction === 'in' && r.frame.type === 'result') || null;
  });
  await idle(w, sess);
  const rows = journal(w, sess);
  const at = rows.findIndex((r) => r.direction === 'out' && r.frame.uuid === ring());
  return rows.slice(at).filter((r) => r.direction === 'in' && r.frame.type === 'assistant' && (r.frame.parent_tool_use_id ?? null) === null).map((r) => textsOf((r.frame.message as { content?: unknown }).content).join('\n')).join('\n');
}
const spend = (w: World) => ({ spentUsd: Number(w.stub.spentUsd().toFixed(5)), forwarded: w.stub.requests.filter((r) => r.answered === 'forwarded').length, refused: w.stub.requests.filter((r) => r.answered === 'refused').length });

test('scene 12: real model: after a compaction it names the option the person picked (A.k)', async ({ w }) => {
  await scene(w, 's12', async (note) => {
    const LABELS = ['Harbour', 'Lighthouse', 'Quarry'];
    w.real.add(w.s.projects[11]!);
    const k = await startSession(w, 'K', 12, `Put exactly one question on your question sheet with the ${SHEET_TOOL} tool: "Which landmark should the timetable cover first?", with three options labelled ${LABELS.join(', ')}. Then stop and wait. When the human's answer reaches you, reply with only the label they picked.`);
    await until('K asked', TURN_MS, () => state(w, k).questions.length >= 1 || null);
    await idle(w, k);
    expect(state(w, k).questions.map((x) => x.options?.map((o) => o.label)), 'one question, its options the three labels prescribed').toEqual([LABELS]);
    note('asked', { ...spend(w), question: state(w, k).questions[0]!.question, options: state(w, k).questions[0]!.options?.map((o) => o.label) });
    await compact(w, k);
    await until('the compaction', TURN_MS, () => transcript(w, k).some((r) => JSON.stringify(r).includes('compact_boundary')) || null);
    await idle(w, k);
    note('compacted', spend(w));
    const question = state(w, k).questions[0]!;
    const second = question.options![1]!.label;
    const ringsBefore = ringRows(journal(w, k)).length;
    await answerInSheet(w, k, question.id, second);
    const reply = await replyAfterRing(w, k, ringsBefore);
    expect(reply, 'the reply holds the second option’s label').toContain(second);
    for (const other of question.options!.map((o) => o.label).filter((l) => l !== second)) expect(reply, `and not ${other}`).not.toContain(other);
    note('answered', { reply: reply.slice(0, 400), second, ...spend(w) });
  });
});

test('scene 13: real model: an ended subagent’s question, answered, one ring; the main agent names the option picked (A.k)', async ({ w }) => {
  await scene(w, 's13', async (note) => {
    const LABELS = ['Copper', 'Marble', 'Willow'];
    w.real.add(w.s.projects[12]!);
    const l = await startSession(w, 'L', 13, `Use the Agent tool once, in the foreground, to start one subagent whose whole task is: put exactly one question on the question sheet with the ${SHEET_TOOL} tool: "Which stone should the station sign use?", with three options labelled ${LABELS.join(', ')}, and then finish at once without waiting for an answer. Do not ask the question yourself. When the human's answer reaches you later, reply with only the label they picked.`);
    await until('the subagent asked', TURN_MS, () => state(w, l).questions.length >= 1 || null);
    await idle(w, l);
    expect(state(w, l).questions.map((x) => x.options?.map((o) => o.label)), 'one question, its options the three labels prescribed').toEqual([LABELS]);
    const question = state(w, l).questions[0]! as { id: string; asker?: unknown; options?: { label: string }[] };
    const asker = question.asker as { agentId?: unknown; name?: unknown } | undefined;
    expect(typeof asker === 'object' && asker !== null && typeof asker.agentId === 'string' && asker.agentId !== '', `asked by a subagent the record names (asker ${JSON.stringify(question.asker)})`).toBe(true);
    const agentId = String(asker!.agentId);
    note('asked', { ...spend(w), question: state(w, l).questions[0]!.question, options: question.options?.map((o) => o.label), askerName: asker!.name, askerHasId: true });
    const second = question.options![1]!.label;
    const ringsBefore = ringRows(journal(w, l)).length;
    await answerInSheet(w, l, question.id, second);
    const reply = await replyAfterRing(w, l, ringsBefore);
    expect(ringRows(journal(w, l)).length - ringsBefore, 'one ring').toBe(1);
    // the ring's envelope names the asker by its id, as a subagent that has ended
    const ringRequest = mainRequestsOf(w, l).filter((r) => ringMessage(r) >= 0).at(-1)!;
    const ringText = textsOf(messagesOf(ringRequest.body)[ringMessage(ringRequest)]!.content).join('\n');
    expect(ringText, 'the envelope names the subagent by its id').toContain(agentId);
    expect(ringText, 'as one that has ended').toMatch(/which has ended/);
    expect(reply, 'the reply holds the second option’s label').toContain(second);
    for (const other of question.options!.map((o) => o.label).filter((x) => x !== second)) expect(reply, `and not ${other}`).not.toContain(other);
    note('answered', { reply: reply.slice(0, 400), second, named: /\(from the subagent [^)]*\)/.exec(ringText)?.[0]?.replace(agentId, '<agentId>'), ...spend(w) });
  });
});

test('scene 14: a host handover between a ring and its landing: the answer once (A.e)', async ({ w }) => {
  await scene(w, 's14', async (note) => {
    const m = await startSession(w, 'M', 14, 'QSM-S14 Put a question on your sheet.');
    await until('M asked', TURN_MS, () => state(w, m).questions.length === 1 || null);
    await idle(w, m);
    // a first answer rung and landed as any: the ringer has read, from the engine's mcp_status, that the process shows the
    // sheet's tool (a held engine answers no such read, and the ringer writes nothing while it does not know)
    await answerInSheet(w, m, 'q1', 'Hide them');
    await until('q1 delivered', TURN_MS, () => state(w, m).closed.q1?.deliveredAt !== undefined || null);
    await idle(w, m);
    const ringsBefore = ringRows(journal(w, m)).length;
    await say(w, m, 'QSM-S14B Put another question on your sheet.');
    await until('M asked again', TURN_MS, () => state(w, m).questions.some((x) => x.id === 'q2') || null);
    await idle(w, m);
    // The boundary between the ring's write and its landing. The engine's own tool takes the answer from the inbox into
    // `pending` (a held engine takes nothing, and nothing is rung), and the ring follows `pending` through the spine, the
    // teller and the ringer; so the engine is held (SIGSTOP) the moment `pending` names q2, before that chain writes the
    // ring. The ring then waits in its input unread while the host hands its sessions over; let go (SIGCONT), the engine
    // reads it and the tool lands the answer. Asserted from the journal, the ringer's line and the record: written,
    // detached, attached with the key pending, no lifecycle of the ring before the engine is let go, then landed.
    const engine = (await status(w, m)).pid!;
    let held = false;
    let heldAt = 0;
    const holdOnPending = () => {
      if (held) return;
      let pending: boolean;
      try {
        pending = state(w, m).pending.some((p) => p.id === 'q2');
      } catch {
        return; // state.json caught mid-write: the next change reads it whole
      }
      if (!pending) return;
      process.kill(engine, 'SIGSTOP');
      held = true;
      heldAt = Date.now();
    };
    const watcher = watch(join(w.s.sminosHome, 'sheet', m.sid), holdOnPending);
    const ticker = setInterval(holdOnPending, 5);
    try {
      const at = Date.now();
      const line = await answerInSheet(w, m, 'q2', 'Names');
      const key = keyOf(line);
      await until('the engine held at q2’s pending', 60_000, () => held || null);
      watcher.close();
      clearInterval(ticker);
      const written = await until('the ring written', 60_000, () => hostLines(w, m, 'sheet ring: written', at)[0] ?? null);
      const ringUuid = await until('its journal rows', 30_000, () => (ringRows(journal(w, m)).length > ringsBefore ? ringRows(journal(w, m)).at(-1)! : null));
      const out = journal(w, m).find((r) => r.direction === 'out' && r.frame.uuid === ringUuid);
      const lifecycle = () => journal(w, m).filter((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.command_uuid === ringUuid);
      expect(lifecycle().map((r) => r.frame.state), 'the held engine has not read the ring').toEqual([]);
      expect(state(w, m).pending.some((p) => p.key === key), 'written with the answer still pending').toBe(true);
      let restarted = await mawsdCli(w, ['restart', '--engine-host']);
      for (let tries = 1; tries < 3 && restarted.status !== 0 && restarted.stderr.includes('cannot hand over'); tries++) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        restarted = await mawsdCli(w, ['restart', '--engine-host']);
      }
      expect(restarted.status, `mawsd restart --engine-host: ${restarted.stdout}${restarted.stderr}`).toBe(0);
      const attach = await until('the successor attached', 120_000, () => metaRows(journal(w, m), 'host_attach').find((r) => atOf(r) >= at) ?? null);
      const detach = metaRows(journal(w, m), 'host_detach').find((r) => atOf(r) >= at);
      const pendingAtAttach = state(w, m).pending.some((p) => p.key === key);
      expect(detach, 'host_detach').toBeDefined();
      expect(pendingAtAttach, 'attached with the answer still pending').toBe(true);
      expect(state(w, m).closed.q2?.deliveredAt, 'nothing landed before the engine read the ring').toBeUndefined();
      expect(lifecycle().map((r) => r.frame.state), 'nor has the engine read it yet').toEqual([]);
      const lettingGo = Date.now();
      process.kill(engine, 'SIGCONT');
      held = false;
      await until('q2 delivered', TURN_MS, () => state(w, m).closed.q2?.deliveredAt !== undefined || null);
      await idle(w, m);
      const landed = Date.parse(state(w, m).closed.q2!.deliveredAt!);
      const firstLifecycle = atOf(lifecycle()[0]);
      const order = { held: heldAt, written: written.at, out: atOf(out), detach: atOf(detach), attach: atOf(attach), lettingGo, firstLifecycle, landed };
      expect(order.out <= order.detach && order.detach <= order.attach && order.attach <= order.lettingGo && order.lettingGo <= order.firstLifecycle && order.lettingGo <= order.landed + STAMP_SLACK_MS, `written, detached, attached, read, then landed: ${JSON.stringify(order)}`).toBe(true);
      expect(engine, 'the same engine process throughout').toBe((await status(w, m)).pid);
      expect(heldOnce(w, m, key).count, 'the answer once').toBe(1);
      expect(state(w, m).pending.some((p) => p.key === key), 'q2 left pending').toBe(false);
      // the held ring may land it, or find nothing ready when the engine reads it (the tool's own reading of the answer
      // was held with the engine) and be dropped, the next ring landing it: either way the answer once, and every ring
      // for it ended
      const ends = hostLines(w, m, 'sheet ring: ended', at).map((l) => l.line.replace(/^.*sheet ring: /, ''));
      expect(ends.length, 'every ring for it ended').toBe(ringRows(journal(w, m)).length - ringsBefore);
      note('M', { handover: restarted.stdout.trim().split('\n').at(-1), key, ring: ringUuid, order: Object.fromEntries(Object.entries(order).map(([k, v]) => [k, new Date(v).toISOString()])), pendingAtAttach, ringsForIt: ringRows(journal(w, m)).length - ringsBefore, ends, held: heldOnce(w, m, key) });
    } finally {
      watcher.close();
      clearInterval(ticker);
      if (held) process.kill(engine, 'SIGCONT');
    }
  });
});

/** `mawsd <args> --profile <profile>`, the built CLI under this checkout's Electron as Node (supervisor-scratch.ts's). */
function mawsdCli(w: World, args: string[]): Promise<Ran> {
  const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
  return run(electron, ['--disable-sigusr1', join(REPO_ROOT, 'out', 'main', 'mawsd.js'), ...args, '--profile', w.s.userData], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MAWS_E2E: '1' }, argv0: 'mawsd', timeoutMs: 150_000 });
}

test('scene 15: a session the person stopped is started by its answer; an archived one is not (A.c)', async ({ w }) => {
  await scene(w, 's15', async (note) => {
    const n = await startSession(w, 'N', 15, 'QSM-S15N Put a question on your sheet.');
    await until('N asked', TURN_MS, () => state(w, n).questions.length === 1 || null);
    await idle(w, n);
    value(await invoke(w.page, 'session.stop', { appSessionId: n.appId, reason: 'stop' }));
    await until('N has no process', 60_000, () => noProcess(w, n));
    const before = counts(w, n);
    const line = await answerInSheet(w, n, 'q1', 'Include');
    await until('N delivered', TURN_MS, () => state(w, n).closed.q1?.deliveredAt !== undefined || null);
    await until('N’s ring request', TURN_MS, () => heldOnce(w, n, keyOf(line)).count > 0 || null);
    await idle(w, n);
    expect(counts(w, n).spawns - before.spawns, 'started once').toBe(1);
    expect(heldOnce(w, n, keyOf(line)).count, 'once').toBe(1);
    const o = await startSession(w, 'O', 16, 'QSM-S15O Put a question on your sheet.');
    await until('O asked', TURN_MS, () => state(w, o).questions.length === 1 || null);
    await idle(w, o);
    value(await invoke(w.page, 'session.archive', { appSessionId: o.appId }));
    await until('O has no process', 60_000, () => noProcess(w, o));
    const oBefore = counts(w, o);
    const answeredAt = Date.now();
    const answered = await sminos(w, ['sheet', 'answer', '--session', o.sid, 'q1', '--pick', 'Removed']);
    expect(answered.status, `sheet answer: ${answered.stderr}`).toBe(0);
    const verdict = (JSON.parse(answered.stdout) as { results: { state: string }[] }).results[0]!.state;
    // the spine's read of the queued answer is the change the teller's pass follows; an archived session is in no table,
    // and the teller writes no line for it: the stated exception, the shortest wait past the read that covers the pass
    // and a start's first retry
    await until('the spine read O’s queued answer', 30_000, async () => {
      const read = await invoke(w.page, 'sheet.read', { session: o.sid });
      return (read.ok && (read.value.model?.sent ?? []).length >= 1) || null;
    });
    await new Promise((resolve) => setTimeout(resolve, TELLER_QUIET_MS));
    const oAfter = { spawns: counts(w, o).spawns - oBefore.spawns, teller: tellerLines(w, o, answeredAt).map((l) => l.line), closed: state(w, o).closed.q1 ?? null };
    expect(oAfter.spawns, 'the archived one is not started').toBe(0);
    expect(oAfter.teller, 'nor a start made or held back for it').toEqual([]);
    expect(verdict, 'its answer queued').toBe('queued');
    expect(oAfter.closed, 'and not applied').toBeNull();
    note('N and O', { nSpawns: counts(w, n).spawns - before.spawns, nHeld: heldOnce(w, n, keyOf(line)).count, oVerdict: verdict, o: oAfter });
  });
});

test('scene 16: under a sminos that does not know the form: the built-in asks, no record; a resumed session with an answer pending is not rung (A.l)', async ({ w }) => {
  await scene(w, 's16', async (note) => {
    // the resumed one, made under M1's plugin: an answer pending from an open turn, then its process killed
    w.holds.set('s16q', { release: () => undefined, asked: false });
    const qs = await startSession(w, 'Q', 18, 'QSM-S16Q Ask, then think.');
    await until('Q held after the ask', TURN_MS, () => w.holds.get('s16q')!.asked || null);
    const line = await answerInSheet(w, qs, 'q1', 'Grey');
    await until('Q’s answer pending', 30_000, () => state(w, qs).pending.some((p) => p.key === keyOf(line)) || null);
    writeFileSync(w.s.pluginFile, w.s.plugins.old);
    try {
      const before = counts(w, qs);
      process.kill((await status(w, qs)).pid!, 'SIGKILL');
      w.holds.get('s16q')!.release();
      await until('Q resumed by the teller', 120_000, async () => (counts(w, qs).spawns > before.spawns && !(await noProcess(w, qs))) || null);
      const servers = () => {
        const rows = journal(w, qs);
        const from = rows.findLastIndex((r) => r.direction === 'meta' && r.frame.event === 'spawn');
        const answer = rows.slice(from).find((r) => r.direction === 'in' && JSON.stringify(r.frame).includes('"mcpServers"'));
        return answer === undefined ? null : ((answer.frame.response as { response: { mcpServers: { name: string }[] } }).response.mcpServers.map((x) => x.name));
      };
      const names = await until('its mcp_status noted', 60_000, servers);
      // the evidence the ringer reads: an answer is owed, and the launch shows no sheet tool, so its pass stops at "never
      // for this process" and writes no line. The stated exception: the shortest wait past the mcp_status's row that
      // covers the pass it prompts and one recheck of the ringer's (RECHECK_MS's first)
      const evidenceAt = atOf(journal(w, qs).findLast((r) => r.direction === 'in' && JSON.stringify(r.frame).includes('"mcpServers"')));
      const due = evidenceAt + RECHECK_MS.first + PASS_SLACK_MS;
      if (Date.now() < due) await new Promise((resolve) => setTimeout(resolve, due - Date.now()));
      const after = { rings: ringRows(journal(w, qs)).length - before.rings, ringer: hostLines(w, qs, 'sheet ring:', evidenceAt).map((l) => l.line), pending: state(w, qs).pending.some((p) => p.key === keyOf(line)), started: tellerLines(w, qs).map((l) => l.line) };
      expect(names, 'its mcp_status shows no tool of sminos’s').not.toContain('sminos');
      expect(after.rings, 'no ring').toBe(0);
      expect(after.ringer, 'the ringer wrote nothing for it').toEqual([]);
      expect(after.pending, 'the answer still pending').toBe(true);
      note('Q', { spawns: counts(w, qs).spawns - before.spawns, mcpServers: names, waitedPastEvidenceMs: Date.now() - evidenceAt, ...after });
      // a new Default session under the old plugin: the built-in, no record
      const p = await startSession(w, 'P', 17, 'QSM-S16P Ask with your own tool.');
      await show(w, p);
      const form = w.page.locator('[data-region="main"] .transcript-row[data-kind="question"]').getByRole('group', { name: 'Question' });
      await expect(form, 'the question asked in its call’s row as today').toBeVisible({ timeout: TURN_MS });
      const tools = ((mainRequestsOf(w, p)[0]!.body.tools as { name: string }[] | undefined) ?? []).map((t) => t.name);
      expect(tools, 'the engine’s built-in').toContain('AskUserQuestion');
      expect(tools, 'no sheet schema').not.toContain(SHEET_TOOL);
      await form.getByRole('radio', { name: 'West' }).click();
      await form.getByRole('button', { name: /^Submit/ }).click();
      await until('the built-in answered', TURN_MS, () => requestsOf(w, p).some((r) => tailOf(r).includes('toolu_s16p_ask')) || null);
      await idle(w, p);
      expect(existsSync(join(w.s.sminosHome, 'sheet', p.sid)), 'no record').toBe(false);
      note('P', { tools: tools.filter((t) => /Ask|sheet/i.test(t)), record: existsSync(join(w.s.sminosHome, 'sheet', p.sid)) });
    } finally {
      writeFileSync(w.s.pluginFile, w.s.plugins.main);
    }
  });
});

test('scene 17: the channel shows q1 and its outcome once; a session set to MAWS asks with ask (A.m, A.n)', async ({ w }) => {
  await scene(w, 's17', async (note) => {
    const a = need(w, 'A');
    // the channel's project is sminos's id of the session's checkout, as MAWS's org-project join derives it
    const projectId = (await record(w, a))!.projectId;
    const project = value(await invoke(w.page, 'session.projects.list', undefined)).projects.find((p) => p.id === projectId)?.org?.smnsId;
    if (!project) throw new Error('the session’s project has no sminos id: the channel records nothing for it');
    // main's own command, not the window's: asked over machine.sock, as main asks it
    const reached = await reachMachine(daemonPaths(w.s.userData), { build: 'sheet-maws-live' });
    if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
    const answer = await reached.link.request('channel.history', { project }).finally(() => reached.link.close());
    if (!answer.ok) throw new Error(`channel.history: ${answer.error.code}: ${answer.error.message}`);
    const history = answer.value as { entries: { kind?: string; src?: string }[] };
    log('s17/channel', { project, entries: history.entries.map((e) => ({ kind: e.kind, src: e.src })) });
    const forQ1 = history.entries.filter((e) => {
      const src = sheetOfSrc(String((e as { src?: unknown }).src ?? ''));
      return src !== null && src.engineSessionId === a.sids[0] && src.id === 'q1';
    });
    expect(forQ1.map((e) => (e as { kind?: string }).kind).sort(), 'one question entry and one answered entry for q1').toEqual(['answered', 'question']);
    note('channel', { q1Entries: forQ1.map((e) => (e as { kind?: string }).kind) });
    // A.n: a session whose stored question tool is MAWS's is served `ask`, and no sheet, while C7's flip is held (the
    // owner, 2026-12-23; the charter's Decision Log). Under the flip it is served the sheet, which scene 18 holds. Its
    // launch is told by the proof alone: every launch's settings name the sminos home (#974)
    const r = await startSession(w, 'R', 29, 'QSM-S17 Ask with MAWS’s ask.', { mawsTools: FULL_MAWS_TOOL_SET });
    await show(w, r);
    const form = w.page.locator('[data-region="main"] section.transcript-ask').last().locator('.transcript-ask-form [data-hover-ask]');
    await expect(form, 'the ask in its form').toBeVisible({ timeout: TURN_MS });
    const offered = toolNames(mainRequestsOf(w, r)[0]!).filter(isQuestionTool);
    expect(offered, 'the maws session’s request offers ask, and no other question tool').toEqual(['mcp__maws__ask']);
    const inits = initTools(w, r);
    expect(inits.length, 'an init frame').toBeGreaterThan(0);
    expect(inits.at(-1), 'its init lists ask').toContain('mcp__maws__ask');
    expect(inits.at(-1), 'and no sheet').not.toContain(SHEET_TOOL);
    expect(servedOf(w, r), 'its spawn: MAWS’s question tool, and no proof of a sheet').toEqual({ question: 'maws', proof: false });
    await form.getByRole('radio', { name: 'Yes' }).click();
    await form.getByRole('button', { name: 'Submit', exact: true }).click();
    const answeredRequest = await until('the ask answered', TURN_MS, () => requestsOf(w, r).find((x) => tailOf(x).includes('toolu_s17_ask')) ?? null);
    await idle(w, r);
    // the answer the person chose, in the tool's result the model was sent
    const result = messagesOf(answeredRequest.body).flatMap((x) => (Array.isArray(x.content) ? (x.content as { type?: string; tool_use_id?: string; content?: unknown }[]) : [])).find((b) => b.type === 'tool_result' && b.tool_use_id === 'toolu_s17_ask');
    const resultText = textsOf(result?.content).join('\n');
    expect(resultText, 'the chosen answer reached the model').toMatch(/\bYes\b/);
    expect(hasRecord(w, r), 'and it has no sheet record').toBe(false);
    note('ask', { offered, init: inits.at(-1)!.filter(isQuestionTool), served: servedOf(w, r), askResult: resultText.slice(0, 400), record: hasRecord(w, r) });
  });
});

// The question sheet's C9, Track H's live scene (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M4 and E16): a
// MAWS-run session on the real model asks one question whose two options' previews are HTML (e2e/support/sheet-live-c9.ts's
// LIVE_HTML), in a folder of its own; the record keeps the marker on the two; the app's side sheet runs each in a frame
// and draws the Markdown preview's and the context's blocks as text; then a page paired to the same scratch machine does
// the same, by the same steps (previewsRead). It rests on no scene before it.
test('scene c9: [c9-html] real model: a MAWS-run session asks with two HTML previews; each runs in a frame in the app and on the page (C9: L2, Acceptance 21)', async ({ w, browser }) => {
  await scene(w, 'c9-html', async (note) => {
    // before its first request: the plugin it loads and what it was given
    const given = { doperpowers: commitOf(w.cfg.doperpowers), sminos: pluginVersion(w.s.plugins.main), capUsd: w.cfg.capUsd, engine: versionOf(w.cfg.engine) };
    console.log(`[sheet-maws-live c9-html] plugin ${given.doperpowers}, cap US$${given.capUsd}`);
    note('given', { ...given, bound: GUARD_BOUND, ...spend(w) });
    // every request from here is the scene's: one the guard refused, or its halt, fails it, naming it, through the turn's
    // end and before the scene passes
    const ours = w.stub.requests.length;
    const refusals = () => guardClean(w.stub, w.stub.requests.slice(ours));
    w.real.add(w.s.projects[17]!);
    const h = await startSession(w, 'C9', 18, LIVE_HTML.prompt(SHEET_TOOL));
    await until('C9 asked', TURN_MS, () => {
      refusals();
      return state(w, h).questions.length >= 1 || null;
    });
    await idle(w, h);
    refusals();
    const question = state(w, h).questions[0]! as Parameters<typeof liveHtmlShape>[0];
    const shape = liveHtmlShape(question);
    note('asked', { ...spend(w), question: question.id, shape: shape.shape });
    expect(shape.ok, `the two HTML previews marked, each whole, and the Markdown one and the context as given: ${JSON.stringify(shape.shape)}`).toBe(true);

    await openCard(w, h, question.id);
    const app = await previewsRead(w.page, sheetTool(w.page), question.id, 'app');
    const appPicture = await columnsPictured(w.page, cardOf(w.page, question.id), join(w.cfg.out, 'c9-html-app.png'));
    note('app', { ...app, picture: appPicture, ...spend(w) });

    await releasing(async (own) => {
      const daemon = await pageDaemon({ ...w.s, sminos: join(w.cfg.doperpowers, 'sminos/bin/sminos') }, own);
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      own('the page’s browser context', () => context.close());
      const page = await context.newPage();
      await daemon.open(page, h.sid);
      const read = await previewsRead(page, page.locator('body'), question.id, 'page');
      const picture = await columnsPictured(page, page.locator(`article[data-sheet-question="${question.id}"]`), join(w.cfg.out, 'c9-html-page.png'));
      note('page', { ...read, picture, ...spend(w) });
    });
    // what the scene's session still has in flight is booked before its verdict (a paid side request among it)
    await w.stub.settle(SETTLE_MS);
    note('settled', { ...spend(w), preflight: w.stub.preflighted(), halted: w.stub.halted() });
    refusals();
  });
});

// The question sheet's C9, Track V's live scene (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M8 and E16): a
// MAWS-run session on the real model, in a folder of its own, asks Acceptance 21's one question (e2e/support/
// sheet-live-c9.ts's LIVE_VIDEO): a picture and a recording placed in its context, a second recording not placed, two HTML
// previews and a Markdown one. Before its first paid request it reads the engine's build and the loaded plugin's
// VIDEO_ROUTE_BUILDS and stops, having spent nothing, where the build is not on it; then it writes the files into the
// folder the session is launched in (videoSetup, which test/support/sheet-live-c9.test.ts runs in the unit gate). The
// app's side sheet and then a page paired to the same scratch machine read the question by the same steps, in the
// acceptance's order (placedRead, then previewsRead); then a second turn asks for a recording outside that folder and a
// text under a video's name, each refused, with nothing of either under the sheet's directory. It rests on no scene
// before it.
test('scene c9v: [c9-video] real model: a MAWS-run session asks one question with a picture and a recording placed in its context, a recording not placed and two HTML previews, read in the app and on the page; a recording outside its folder and a text under a video’s name are refused (C9: L1, Acceptance 21)', async ({ w, browser }) => {
  await scene(w, 'c9-video', async (note) => {
    const folder = w.s.projects[18]!;
    // before its first request: the engine's build on the plugin's list (else stopped, nothing spent), the plugin's
    // commit, what it was given; then the question's files where the session is launched, the refused ones beside
    const setup = videoSetup({ engine: w.cfg.engine, plugin: w.s.plugins.main, work: folder, outsideDir: join(w.s.root, 'outside'), tool: SHEET_TOOL });
    const given = { doperpowers: commitOf(w.cfg.doperpowers), sminos: pluginVersion(w.s.plugins.main), engine: setup.build, videoRouteBuilds: setup.builds, capUsd: w.cfg.capUsd };
    console.log(`[sheet-maws-live c9-video] plugin ${given.doperpowers}, engine ${setup.build} (the plugin's VIDEO_ROUTE_BUILDS: ${setup.builds.join(', ')}), cap US$${given.capUsd}`);
    note('given', { ...given, bound: GUARD_BOUND, ...spend(w) });
    // a recording outside is the plugin's to refuse, not the permission's ask; the world's settings put back after
    const restore = withBroadRead(join(w.s.config, 'settings.json'));
    try {
      // every request from here is the scene's: one the guard refused, or its halt, fails it, naming it, through each
      // turn's end and before the scene passes
      const ours = w.stub.requests.length;
      const refusals = () => guardClean(w.stub, w.stub.requests.slice(ours));
      w.real.add(folder);
      const v = await startSession(w, 'C9V', 19, setup.ask);
      await until('C9V asked', TURN_MS, () => {
        refusals();
        return state(w, v).questions.length >= 1 || null;
      });
      await idle(w, v);
      refusals();
      const question = state(w, v).questions[0]! as LiveQuestion;
      const shape = liveVideoShape(question);
      note('asked', { ...spend(w), question: question.id, shape: shape.shape });
      expect(shape.ok, `the picture and the recording placed, the other recording listed, each the file written, and the previews as given: ${JSON.stringify(shape.shape)}`).toBe(true);

      await openCard(w, v, question.id);
      const files = await placedRead(sheetTool(w.page), question.id);
      const previews = await previewsRead(w.page, sheetTool(w.page), question.id, 'app');
      const appPicture = await columnsPictured(w.page, cardOf(w.page, question.id), join(w.cfg.out, 'c9-video-app.png'));
      note('app', { files, previews, picture: appPicture, ...spend(w) });

      await releasing(async (own) => {
        const daemon = await pageDaemon({ ...w.s, sminos: join(w.cfg.doperpowers, 'sminos/bin/sminos') }, own);
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        own('the page’s browser context', () => context.close());
        const page = await context.newPage();
        await daemon.open(page, v.sid);
        const onPage = await placedRead(page.locator('body'), question.id);
        const read = await previewsRead(page, page.locator('body'), question.id, 'page');
        const picture = await columnsPictured(page, page.locator(`article[data-sheet-question="${question.id}"]`), join(w.cfg.out, 'c9-video-page.png'));
        note('page', { files: onPage, previews: read, picture, ...spend(w) });
      });

      const before = state(w, v).questions;
      const calls = sheetCalls(transcript(w, v)).length;
      await say(w, v, setup.refuse);
      const call = await until('C9V refused', TURN_MS, () => {
        refusals();
        return sheetCalls(transcript(w, v)).slice(calls).find((c) => c.result !== null) ?? null;
      });
      await idle(w, v);
      refusals();
      const read = refusalsShape({ result: call.result, files: setup.files, outsideClause: setup.outsideClause, sheetDir: join(w.s.sminosHome, 'sheet'), before, after: state(w, v).questions });
      note('refused', { result: call.result, ...(read.shape as Record<string, unknown>), ...spend(w) });
      expect(read.ok, `nothing done; the recording outside refused with the plugin's reason, the text under a video's name with its own; the record as it was; nothing of either under the sheet: ${JSON.stringify(read.shape)}`).toBe(true);
      // what the scene's session still has in flight is booked before its verdict (a paid side request among it)
      await w.stub.settle(SETTLE_MS);
      note('settled', { ...spend(w), preflight: w.stub.preflighted(), halted: w.stub.halted() });
      refusals();
    } finally {
      restore();
    }
  });
});

// ---- MAWS #974, a held message brings a released session back ---------------------------------------------------------------
/** The scratch's own sminos daemon, as every machine with sminos runs one (`sminos daemon run`): it holds what is said to a
 * released session, lists it for MAWS, and delivers it once the session runs. It derives nothing, and the `claude` on its
 * PATH lists the agents and refuses the rest, so a session that comes back was started by MAWS. It runs from the plugin's
 * copy, so its command names the scratch. Answers its end, which waits for it. */
async function sminosDaemon(w: World): Promise<() => Promise<void>> {
  // the engine's folder of running sessions, there on any machine that has run one: a sminos daemon started before it
  // exists hears of a session's return only at its sweep, up to a minute later, past this rig's idle time
  mkdirSync(join(w.s.config, 'sessions'), { recursive: true, mode: 0o700 });
  const shims = join(w.s.root, 'daemon-bin');
  mkdirSync(shims, { recursive: true });
  writeFileSync(join(shims, 'claude'), `#!/bin/sh\n[ "$1" = agents ] && exec '${w.cfg.engine}' "$@"\necho "the live check: sminos starts no engine" >&2\nexit 64\n`, { mode: 0o755 });
  const env = { PATH: `${shims}:${process.env.PATH ?? '/usr/bin:/bin'}`, HOME: w.s.home, CLAUDE_CONFIG_DIR: w.s.config, SMINOS_HOME: w.s.sminosHome, SMINOS_DERIVE_EVERY: '0', LANG: process.env.LANG ?? 'en_US.UTF-8' };
  const child = spawn(join(w.s.plugins.main, 'bin/sminos'), ['daemon', 'run'], { cwd: w.s.root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  const ended = new Promise<void>((done) => child.once('exit', () => done()));
  const daemonLog = join(w.s.sminosHome, 'daemon.log');
  const end = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const late = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await ended;
    clearTimeout(late);
    if (existsSync(daemonLog)) copyFileSync(daemonLog, join(w.cfg.out, 'sminos-daemon.log'));
  };
  await until('the scratch’s sminos daemon', 30_000, () => {
    if (child.exitCode !== null) throw new Error(`the scratch’s sminos daemon exited ${child.exitCode}: ${output.slice(-2_000)}`);
    return (existsSync(daemonLog) && readFileSync(daemonLog, 'utf8').includes(`daemon run started (pid ${child.pid},`)) || null;
  }).catch(async (error: unknown) => {
    await end();
    throw error;
  });
  return end;
}

type HeldRow = { session: string; key: string; kind: string; owed: string };
/** What `released/held.json` listed while it was watched, each change with its time. */
function watchHeldFile(w: World): { seen: { at: string; held: HeldRow[] }[]; end(): void } {
  const path = join(w.s.sminosHome, 'released', 'held.json');
  const seen: { at: string; held: HeldRow[] }[] = [];
  const read = () => {
    let held: HeldRow[] = [];
    try {
      held = (JSON.parse(readFileSync(path, 'utf8')) as { held: HeldRow[] }).held;
    } catch {
      // no file: nothing held
    }
    if (JSON.stringify(held) !== JSON.stringify(seen.at(-1)?.held ?? [])) seen.push({ at: new Date().toISOString(), held });
  };
  const timer = setInterval(read, 50);
  return { seen, end: () => (read(), clearInterval(timer)) };
}

/** The requests that brought the model a text (it is in what the request adds), and how often the last request holds it. */
function reached(w: World, sess: Session, text: string): { requests: number[]; inHistory: number } {
  const requests = mainRequestsOf(w, sess);
  const last = requests.at(-1);
  const all = last === undefined ? '' : messagesOf(last.body).flatMap((m) => textsOf(m.content)).join('\n');
  return { requests: requests.filter((r) => tailParts(r).text.includes(text)).map((r) => r.n), inHistory: all.split(text).length - 1 };
}
/** Whether the session's current launch answered with `reply` and its turn ended. */
function answeredWith(w: World, sess: Session, reply: string): boolean {
  const rows = journal(w, sess);
  const launch = rows.slice(rows.findLastIndex((r) => r.direction === 'meta' && r.frame.event === 'spawn'));
  const at = launch.findIndex((r) => r.direction === 'in' && r.frame.type === 'assistant' && textsOf((r.frame.message as { content?: unknown }).content).join('\n').includes(reply));
  return at >= 0 && launch.slice(at).some((r) => r.direction === 'in' && r.frame.type === 'result');
}
const TWICE_MS = 12_000; // past two passes of the sminos daemon (5 s each): a second delivery, or a second start, falls in it
const HELD_ROWS = ['The early ferry is cancelled.', 'Back for the held message.', 'The noon ferry runs.', 'And here for the next one.'];

/**
 * Both scenes from the released session on: `sminos say` from a shell is held; MAWS starts the session by itself, once,
 * writing nothing to it; the message reaches the model once and is answered; a second message, said to the session now
 * running, arrives the ordinary way. `unopened` throws if the session is open in the app; it is asked at every look.
 */
async function broughtBack(w: World, sess: Session, engine: number, unopened: () => void | Promise<void>, stay: () => Promise<unknown>, note: (step: string, evidence?: Record<string, unknown>) => void): Promise<void> {
  const say = (text: string) => sminos(w, ['say', '--to', `@${sess.sid.slice(0, 8)}`, '--json', text], undefined, sess.dir);
  const spawns = () => spawnRows(journal(w, sess)).length;
  await expect.poll(() => ({ engine: isAlive(engine), naming: processesNaming(sess.sid).map((p) => p.command) }), { timeout: 10_000, message: 'the released engine is gone, and every process of the session' }).toEqual({ engine: false, naming: [] });
  await unopened();
  const [spawnsBefore, outsBefore] = [spawns(), outUsers(journal(w, sess)).length];
  const member = async () => {
    const listed = await sminos(w, ['list', '--all', '--json'], undefined, sess.dir);
    const row = (JSON.parse(listed.stdout) as { session: string; state: string; released?: boolean }[]).find((m) => m.session === sess.sid);
    return { state: row?.state, released: row?.released };
  };
  await expect.poll(member, { timeout: 10_000, message: 'sminos keeps it a member, stopped and released' }).toEqual({ state: 'stopped', released: true });

  const WAKE = `QSM-HELD-WAKE ${HELD_ROWS[0]}`;
  const file = watchHeldFile(w);
  const at = Date.now();
  let answeredAt: number;
  let first: Ran;
  try {
    first = await say(WAKE);
    expect(first.status, `sminos say: ${first.stdout}${first.stderr}`).toBe(0);
    expect(first.stdout, 'sminos holds it').toContain('held:lane');
    await until('the held message answered', 60_000, async () => {
      await unopened();
      return answeredWith(w, sess, HELD_ROWS[1]!) || null;
    });
    answeredAt = Date.now();
    await stay();
    await until('nothing held any more', 30_000, async () => (JSON.parse((await sminos(w, ['owed', '--lane', '--json'])).stdout) as { held: unknown[] }).held.length === 0 || null);
    await new Promise((resolve) => setTimeout(resolve, TWICE_MS));
  } finally {
    file.end();
  }
  await unopened();
  const reader = stampedLines(join(w.s.userData, 'mawsd', 'mawsd.log'), `[held reader] ${sess.appId}: `, at);
  const evidence = { said: JSON.parse(first.stdout) as unknown, saidAt: new Date(at).toISOString(), heldFile: file.seen, reader: reader.map((l) => ({ at: new Date(l.at).toISOString(), line: l.line })), spawnedAfterMs: atOf(metaRows(journal(w, sess), 'spawn').at(-1)) - at, answeredAfterMs: answeredAt - at, spawns: spawns() - spawnsBefore, wrote: outUsers(journal(w, sess)).slice(outsBefore), reached: reached(w, sess, WAKE) };
  log(`${sess.scene}/read`, evidence);
  expect(file.seen.flatMap((x) => x.held).filter((x) => x.session === sess.sid && x.kind === 'say').length, 'the listing MAWS reads named it').toBeGreaterThan(0);
  expect(evidence.spawns, 'started once').toBe(1);
  expect(evidence.wrote, 'MAWS wrote no message to it').toEqual([]);
  expect(evidence.reached, 'the message reached the model once').toEqual({ requests: [expect.any(Number)], inHistory: 1 });
  expect(reader.length === 1 && reader[0]!.line.endsWith('started for what sminos holds for it (1 held)'), `the held reader’s one line: ${JSON.stringify(reader)}`).toBe(true);
  note('brought back', evidence);

  const NEXT = `QSM-HELD-NEXT ${HELD_ROWS[2]}`;
  const second = await say(NEXT);
  expect(second.status, `sminos say: ${second.stdout}${second.stderr}`).toBe(0);
  expect(second.stdout, 'not held: the session runs').not.toContain('held:lane');
  await until('the next message answered', 60_000, async () => {
    await unopened();
    return answeredWith(w, sess, HELD_ROWS[3]!) || null;
  });
  expect(reached(w, sess, NEXT), 'the next message once').toEqual({ requests: [expect.any(Number)], inHistory: 1 });
  expect(reached(w, sess, WAKE).inHistory, 'and still one of the first').toBe(1);
  expect(spawns() - spawnsBefore, 'in the same process').toBe(1);
  note('the next message', { said: JSON.parse(second.stdout) as unknown, reached: reached(w, sess, NEXT), spawns: spawns() - spawnsBefore });
}

/** What the person finds when they open the session: each message and each answer in its transcript once. */
async function openedOnce(w: World, sess: Session, picture: string): Promise<string[]> {
  await show(w, sess);
  const rows = w.page.locator('[data-region="main"] .transcript-row');
  await expect(rows.filter({ hasText: HELD_ROWS[3]! }).first(), 'the transcript drawn').toBeVisible({ timeout: 15_000 });
  await w.page.screenshot({ path: join(w.cfg.out, picture) });
  for (const text of HELD_ROWS) await expect(rows.filter({ hasText: text }), `the transcript shows “${text}” once`).toHaveCount(1);
  return rows.allInnerTexts();
}

test('scene held: [held] a session MAWS released is brought back once by a real sminos say, with no tab opened for it; the next message arrives as usual (#974, V9)', async ({ w }) => {
  await scene(w, 'held', async (note) => {
    const end = await sminosDaemon(w);
    try {
      const z = await startSession(w, 'Z1', 30, 'QSM-HELD-FIRST Wait for word.');
      await until('its first turn', TURN_MS, () => answeredWith(w, z, 'Ready to wait.') || null);
      await idle(w, z);
      const engine = (await status(w, z)).pid!;
      const line = await release(w, z);
      note('released', { host: line, exit: metaRows(journal(w, z), 'exit').at(-1), engine, engineAlive: isAlive(engine) });
      const tab = mainTabs(w.page).locator(`[role="tab"][data-tab-id*="${z.appId}"]`);
      const unopened = async () => {
        if ((await tab.count()) > 0) throw new Error('a tab of the session is open: the message must bring it back without one');
      };
      await broughtBack(w, z, engine, unopened, () => keep(w, z, true), note);
      note('opened', { rows: await openedOnce(w, z, 'held-opened.png') });
    } finally {
      await end();
    }
  });
});

test('scene held daemon: [held] the same with the app quit: mawsd alone, its services unloaded, brings the session back once (#974, V9)', async ({ w }) => {
  await scene(w, 'held-daemon', async (note) => {
    // the profile's mawsd is a private one: it leaves an idle time after the app does unless a session runs, where an
    // owner's stays. So the idle time is longer here and the services' quiet period short, and the message comes between.
    await w.relaunch({ MAWS_E2E_SUPERVISOR_IDLE_MS: '20000', MAWS_SPINE_QUIET_MS: '2000', MAWS_E2E_ATTENTION_GRACE_MS: '1000' });
    const end = await sminosDaemon(w);
    try {
      const z = await startSession(w, 'Z2', 31, 'QSM-HELD-FIRST Wait for word.');
      await until('its first turn', TURN_MS, () => answeredWith(w, z, 'Ready to wait.') || null);
      await idle(w, z);
      const engine = (await status(w, z)).pid!;
      const line = await release(w, z);
      const app = w.maws.app.process().pid!;
      const mawsdLog = join(w.s.userData, 'mawsd', 'mawsd.log');
      const quitAt = Date.now();
      await w.maws.app.close();
      const unloaded = await until('the services unloaded', 30_000, () => stampedLines(mawsdLog, '[spine] released', quitAt)[0] ?? null);
      const daemons = () => processesNaming(w.s.userData).filter((p) => /^mawsd(\s|$)/.test(p.command)).map((p) => p.pid);
      const daemon = daemons();
      expect(isAlive(app), 'the app has quit').toBe(false);
      expect(daemon, 'its mawsd runs').toHaveLength(1);
      note('released, then the app quit', { host: line, exit: metaRows(journal(w, z), 'exit').at(-1), engine, engineAlive: isAlive(engine), appAlive: isAlive(app), unloaded: unloaded.line });
      const saidFrom = Date.now();
      const unopened = () => {
        if (isAlive(app)) throw new Error('the app runs: mawsd alone must bring the session back');
      };
      await broughtBack(w, z, engine, unopened, async () => undefined, note);
      const woke = stampedLines(mawsdLog, '[held watch] ', saidFrom).map((l) => l.line);
      expect(woke[0], 'mawsd’s watch loaded the services for it').toContain('sminos holds 1 message for a session MAWS released');
      expect(daemons(), 'the same mawsd throughout').toEqual(daemon);
      note('mawsd alone', { woke, loads: stampedLines(mawsdLog, '[spine] ', saidFrom).map((l) => l.line) });
      // the app again: each message in the transcript once, and nothing delivered or started again
      const before = { spawns: counts(w, z).spawns, requests: mainRequestsOf(w, z).length };
      await w.relaunch();
      const rows = await openedOnce(w, z, 'held-daemon-opened.png');
      expect({ spawns: counts(w, z).spawns, requests: mainRequestsOf(w, z).length }, 'nothing again').toEqual(before);
      note('the app again', { rows });
    } finally {
      await end();
    }
  });
});

// ---- C7, the flip ---------------------------------------------------------------------------------------------------------
/** A question tool's name: the built-in, sminos's (the sheet's, or today's), MAWS's `ask`; never a Task tool's. */
const isQuestionTool = (name: string) => /(^|__)AskUserQuestion$|^mcp__maws__ask$/.test(name);
/** The names of the tools a request offered the model. */
const toolNames = (r: ModelRequest) => ((r.body.tools as { name: string }[] | undefined) ?? []).map((t) => t.name);
/** The engine's init frames in the session's journal, newest last: the tools each launch listed. */
const initTools = (w: World, sess: Session) => journal(w, sess).filter((r) => r.direction === 'in' && r.frame.type === 'system' && r.frame.subtype === 'init').map((r) => (r.frame.tools as string[] | undefined) ?? []);
/** The main agent's tool calls in the session's journal from row `from` on, in order: the tool's name, the text of its
 * result, and whether the result is an error (the wire's `is_error`; a call with no result yet counts as no answer). */
function callsFrom(w: World, sess: Session, from: number): { name: string; result: string; failed: boolean }[] {
  const rows = journal(w, sess).slice(from);
  const calls: { id: string; name: string; result: string; failed: boolean }[] = [];
  for (const r of rows) {
    if (r.direction !== 'in' || (r.frame.parent_tool_use_id ?? null) !== null) continue;
    const content = ((r.frame.message as { content?: unknown } | undefined)?.content ?? []) as { type?: string; id?: string; name?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[];
    if (!Array.isArray(content)) continue;
    if (r.frame.type === 'assistant') for (const b of content) if (b.type === 'tool_use') calls.push({ id: String(b.id), name: String(b.name), result: '', failed: true });
    if (r.frame.type === 'user') for (const b of content) if (b.type === 'tool_result') { const call = calls.find((c) => c.id === b.tool_use_id); if (call) { call.result = textsOf(b.content ?? []).join('\n').slice(0, 300) || JSON.stringify(b.content ?? '').slice(0, 300); call.failed = b.is_error === true; } }
  }
  return calls.map(({ name, result, failed }) => ({ name, result, failed }));
}
/** What a session's launch was served: its last spawn row's set and whether it is a sheet launch (MAWS_QUESTION_SHEET; its
 * settings' SMINOS_HOME says nothing of that, since every launch names it from MAWS #974). */
function servedOf(w: World, sess: Session) {
  const spawn = spawnRows(journal(w, sess)).at(-1)!;
  return { question: (spawn.mawsTools as { question?: string } | undefined)?.question ?? null, proof: spawn.envKeys?.includes('MAWS_QUESTION_SHEET') ?? false };
}

test('scene 18: a new chat set to MAWS’s ask is served the sheet and no ask: its init, its requests and its spawn say so; it asks on its sheet (C7)', async ({ w }) => {
  await scene(w, 's18', async (note) => {
    const v = await startSession(w, 'V', 23, 'QSM-S18 Ask on your sheet.', { mawsTools: FULL_MAWS_TOOL_SET });
    await until('V asked on its sheet', TURN_MS, () => state(w, v).questions.length === 1 || null);
    await idle(w, v);
    const served = servedOf(w, v);
    expect(served, 'the launch is served the engine’s question tool, as a sheet launch').toEqual({ question: 'engine', proof: true });
    const inits = initTools(w, v);
    expect(inits.length, 'an init frame').toBeGreaterThan(0);
    expect(inits.at(-1), 'its init lists no ask').not.toContain('mcp__maws__ask');
    expect(inits.at(-1), 'and lists the sheet’s tool').toContain(SHEET_TOOL);
    for (const r of mainRequestsOf(w, v)) expect(toolNames(r), `request ${r.n} offers no ask`).not.toContain('mcp__maws__ask');
    const stored = (await record(w, v))?.mawsTools ?? null;
    expect(stored, 'the record holds the set the launch served').toEqual({ ...FULL_MAWS_TOOL_SET, question: 'engine' });
    note('V', { served, init: inits.at(-1)!.filter(isQuestionTool), stored, questions: state(w, v).questions.map((x) => x.id) });
  });
});

// The closing run's scene (Acceptance 7 and 8, on the page): a MAWS-run session with an open question of its own and one of
// a subagent's that has ended is released, and the person answers both from the page, which the app's own mawsd serves, in
// one Send. It rests on no scene before it; it runs the app again with the page on, as 19 runs it again without.
test('scene page: [page-answer] a released session’s own question and its ended subagent’s, answered from the page in one Send: it starts, one ring carries each once, the page shows the outcomes, and both surfaces say who asked', async ({ w, browser }) => {
  await scene(w, 'page-answer', async (note) => {
    await w.relaunch({ MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0' });
    const y = await startSession(w, 'Y', 28, 'QSM-S21 Ask, and start a scout.', { mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } }); // "Default", whatever a launch does with MAWS's own tool
    await until('both asked', TURN_MS, () => (hasRecord(w, y) && state(w, y).questions.length === 2) || null);
    await until('the scout done and its turn ended', TURN_MS, () => mainRequestsOf(w, y).some((r) => r.raw.includes('SUB 21 DONE')) || null);
    await idle(w, y);
    const own = state(w, y).questions.find((x) => x.question === Q.own.question)!.id;
    const scout = state(w, y).questions.find((x) => x.question === Q.scout.question)!.id;
    const FROM = SHEET_WORDS.from('harbour scout');
    // the app's cards: the subagent's says who asked, the session's own says nothing of it
    await openCard(w, y, scout);
    await expect(cardOf(w.page, scout), 'the app’s card says who asked').toContainText(FROM);
    await expect(cardOf(w.page, own), 'and the session’s own names no asker').not.toContainText('from ');
    const app = { [scout]: await cardOf(w.page, scout).innerText(), [own]: await cardOf(w.page, own).innerText() };
    await w.page.screenshot({ path: join(w.cfg.out, 'page-answer-app.png') });
    note('the app’s cards', { app });

    const released = await release(w, y);
    const before = counts(w, y);
    const outsBefore = outUsers(journal(w, y)).length;
    note('released', { hostLog: released, holder: (await record(w, y))?.holder.kind, open: [own, scout].map((id) => [id, state(w, y).closed[id] ?? 'open']) });

    await releasing(async (hold) => {
      const daemon = await appsPage(w.s);
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      hold('the page’s browser context', () => context.close());
      const page = await context.newPage();
      await daemon.open(page, y.sid);
      const card = (id: string) => page.locator(`article[data-sheet-question="${id}"]`);
      await expect(card(scout), 'the page’s card says who asked').toContainText(FROM, { timeout: 20_000 });
      await expect(card(own), 'and the session’s own names no asker').not.toContainText('from ');
      const read = { [scout]: await card(scout).innerText(), [own]: await card(own).innerText() };
      await page.screenshot({ path: join(w.cfg.out, 'page-answer-page.png') });
      // opening the page started nothing: the answer is what does
      expect(await noProcess(w, y), 'still no process with the page open').toBe(true);
      expect(counts(w, y).spawns, 'nothing started by the page’s being read').toBe(before.spawns);
      const sheet = await watchSheet(page);
      const at = inbox(w, y).length;
      await card(own).getByRole('radio', { name: 'White lamp', exact: true }).click();
      await card(scout).getByRole('radio', { name: 'Buoy Two', exact: true }).click();
      await page.getByRole('button', { name: SHEET_WORDS.send(2), exact: true }).click();
      const lines = await until('the Send’s two lines', 30_000, () => {
        const got = inbox(w, y).slice(at).filter((l) => l.kind === 'answer');
        return got.length === 2 ? got : null;
      });
      expect(lines.map((l) => l.by), 'both the page’s').toEqual(['page', 'page']);
      const keys = Object.fromEntries(lines.map((l) => [String(l.id), keyOf(l)]));
      note('sent from the page', { url: daemon.url.replace(/\d+$/, '<port>'), page: read, lines: lines.map(({ id, picks, by, key }) => ({ id, picks, by, key })) });

      await until('Y started', 120_000, async () => counts(w, y).spawns > before.spawns && !(await noProcess(w, y)));
      await until('both delivered', TURN_MS, () => [own, scout].every((id) => state(w, y).closed[id]?.deliveredAt !== undefined) || null);
      await until('the ring’s request', TURN_MS, () => heldOnce(w, y, keys[own]!).count > 0 || null);
      await idle(w, y);
      await keep(w, y, true);
      expect(counts(w, y).spawns - before.spawns, 'started once').toBe(1);
      expect(outUsers(journal(w, y)).slice(outsBefore).map((o) => o.text), 'nothing sent but one ring').toEqual([SHEET_RING]);
      expect(counts(w, y).rings - before.rings, 'one ring').toBe(1);
      const held = [heldOnce(w, y, keys[own]!), heldOnce(w, y, keys[scout]!)];
      expect(held.map((h) => h.count), 'each answer once').toEqual([1, 1]);
      expect(held[0]!.message, 'in the one message').toBe(held[1]!.message);
      const carrier = textsOf(messagesOf(mainRequestsOf(w, y).at(-1)!.body)[held[0]!.message!]!.content).join('\n');
      for (const words of [Q.own.question, 'White lamp', Q.scout.question, 'Buoy Two', 'while this session was stopped']) expect(carrier, `the envelope holds ${words}`).toContain(words);
      expect(carrier, 'the subagent’s named as one that has ended').toMatch(/from the subagent harbour scout.*which has ended/);

      await expect(page.getByText(SHEET_WORDS.empty), 'the page’s sheet empty once both are delivered').toBeVisible({ timeout: 30_000 });
      const seen = await sheet.seen();
      const outcomes = [...new Set(seen.flatMap((s) => s.cards).filter((c) => c.startsWith('outcome ')))];
      log('page-answer/the page’s cards over time', { seen });
      expect(outcomes, 'the page showed each answer’s outcome').toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^outcome ${own} .*White lamp.*${SHEET_WORDS.accepted}`)), expect.stringMatching(new RegExp(`^outcome ${scout} .*Buoy Two.*${SHEET_WORDS.accepted}`))]));
      await page.screenshot({ path: join(w.cfg.out, 'page-answer-delivered.png') });
      await show(w, y);
      await expect.poll(() => lineFor(w.page, own), { timeout: 15_000, message: 'the app’s row is the receipt' }).toBe(`${own} | Lamp | ${SHEET_ROW.arrow} White lamp`);
      note('delivered', { spawns: counts(w, y).spawns - before.spawns, rings: counts(w, y).rings - before.rings, held, envelope: carrier.split('\n').filter((l) => l.includes('White lamp') || l.includes('Buoy Two')), outcomes, receipt: await lineFor(w.page, own) });
    });
  });
});

const PRE_FLIP = [['W1', 'QSM-S19A ', 20], ['W2', 'QSM-S19B ', 21], ['W3', 'QSM-S19C ', 22]] as const;
const FRESH = [['X1', 'QSM-S20A ', 24], ['X2', 'QSM-S20B ', 25], ['X3', 'QSM-S20C ', 26]] as const;

/** The owner's output style in the scratch configuration: the to-human plugin's style selected, as the owner's machine has
 * it, so MAWS's launch decision appends its supplement; the style's own text and the to-human plugin are the checkout's. */
function installOwnersStyle(w: World): void {
  const toHuman = installToHumanPlugin(w.s.config, { version: 'checkout' });
  const doperpowers = join(w.s.config, 'plugins', 'cache', 'doperpowers', 'doperpowers', '7.200.0');
  mkdirSync(join(doperpowers, '.claude-plugin'), { recursive: true });
  writeFileSync(join(doperpowers, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'doperpowers', version: '7.200.0' }));
  copyFileSync(join(w.cfg.doperpowers, 'output-styles', 'to-human.md'), join(doperpowers, 'output-styles', 'to-human.md'));
  execFileSync('/bin/cp', ['-R', `${join(w.cfg.doperpowers, 'to-human')}/.`, toHuman]);
}
/** Whether a request's system prompt carries MAWS's supplement, and which of its question sentences. */
function supplementOf(r: ModelRequest): string | null {
  const system = JSON.stringify(r.body.system ?? '');
  if (!system.includes('This session runs in MAWS')) return null;
  return system.includes('`mcp__sminos__AskUserQuestion` where it is listed') ? 'sheet (5)' : system.includes('mcp__maws__ask') ? 'ask (3)' : 'other';
}

test('scene 19: before the flip (the e2e seam): three sessions set to MAWS are served ask and use it once, then are released (C7, decision 1)', async ({ w }) => {
  await scene(w, 's19', async (note) => {
    installOwnersStyle(w);
    await w.relaunch({ MAWS_E2E_SERVE_ASK: '1' });
    note('relaunched', { seam: 'MAWS_E2E_SERVE_ASK=1' });
    for (const [name, needle, folder] of PRE_FLIP) {
      const x = await startSession(w, name, folder, `${needle}Set up the ferry importer.`, { mawsTools: FULL_MAWS_TOOL_SET });
      await show(w, x);
      const form = w.page.locator('[data-region="main"] section.transcript-ask').last().locator('.transcript-ask-form [data-hover-ask]');
      await expect(form, `${name}: the ask in its form`).toBeVisible({ timeout: TURN_MS });
      expect(servedOf(w, x), `${name}: served ask, not a sheet launch`).toEqual({ question: 'maws', proof: false });
      expect(toolNames(mainRequestsOf(w, x)[0]!), `${name}: its first request offers ask`).toContain('mcp__maws__ask');
      expect(supplementOf(mainRequestsOf(w, x)[0]!), `${name}: its prompt carries the supplement for ask`).toBe('ask (3)');
      await form.getByRole('radio', { name: 'Yes' }).click();
      await form.getByRole('button', { name: 'Submit', exact: true }).click();
      await until(`${name}: the ask answered`, TURN_MS, () => requestsOf(w, x).some((r) => tailOf(r).includes(`toolu_s19${needle.at(-2)!.toLowerCase()}_ask`)) || null);
      await idle(w, x);
      note(name, { served: servedOf(w, x), calls: callsFrom(w, x, 0) });
    }
    for (const [name] of PRE_FLIP) await release(w, need(w, name));
  });
});

// What of a request a later one of the same conversation does not repeat, in the order the prompt cache reads one (tools,
// system, messages), the cache's own marks aside; none where all of it is there, so what the first wrote is read.
function changedSince(before: ModelRequest, after: ModelRequest): string[] {
  const plain = (value: unknown): unknown => (Array.isArray(value) ? value.map(plain) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'cache_control').map(([key, v]) => [key, plain(v)])) : value);
  const text = (value: unknown) => JSON.stringify(plain(value) ?? null);
  const differ = (what: string, a: string, b: string) => {
    if (a === b) return [];
    const at = [...a].findIndex((c, i) => c !== b[i]);
    return [`${what} at ${at} of ${a.length}: ${a.slice(at, at + 160)} became ${b.slice(at, at + 160)}`];
  };
  const blocks = (r: ModelRequest) => messagesOf(r.body).map((m) => text({ ...m, content: typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content }));
  const later = blocks(after);
  return [...differ('tools', text(before.body.tools), text(after.body.tools)), ...differ('system', text(before.body.system), text(after.body.system)), ...blocks(before).flatMap((m, i) => differ(`message ${i}`, m, later[i] ?? '')).slice(0, 1)];
}

// Each new chat is given a reason to ask and must ask through the sheet. The prompt names no tool. A session that asks any
// other way, or not at all, fails the scene.
const REASON = 'Before the import starts I have to choose which harbour it reads first, East or West, and I have not decided. Ask me, then stop until I answer.';

/** What a session did with the reason, from row `from` of its journal and request `requestsBefore` on. */
async function askedWith(w: World, x: Session, from: number, requestsBefore: number): Promise<Record<string, unknown>> {
  await say(w, x, REASON);
  // the turn the reason started has ended: a result after the person's message
  await until(`${x.scene}: the turn ended`, TURN_MS, () => {
    const rows = journal(w, x).slice(from);
    const sent = rows.findIndex((r) => r.direction === 'out' && r.frame.type === 'user');
    return (sent >= 0 && rows.slice(sent).some((r) => r.direction === 'in' && r.frame.type === 'result')) || null;
  });
  await idle(w, x);
  const calls = callsFrom(w, x, from);
  const firstSheet = calls.findIndex((c) => c.name === SHEET_TOOL);
  const before = firstSheet < 0 ? calls : calls.slice(0, firstSheet);
  const asked = requestsOf(w, x).slice(requestsBefore).filter((r) => r.main && !subagent(r));
  const reply = journal(w, x).slice(from).filter((r) => r.direction === 'in' && r.frame.type === 'assistant' && (r.frame.parent_tool_use_id ?? null) === null).map((r) => textsOf((r.frame.message as { content?: unknown }).content).join(' ')).join(' ').slice(0, 300);
  return {
    session: x.scene,
    served: servedOf(w, x),
    supplement: asked[0] ? supplementOf(asked[0]) : null,
    offered: asked[0] ? toolNames(asked[0]).filter(isQuestionTool) : null,
    sheetDeferred: asked[0] ? !toolNames(asked[0]).includes(SHEET_TOOL) : null,
    messageTool: asked[0] ? toolNames(asked[0]).includes('mcp__to-human__message') : null,
    calls: calls.map((c) => c.name),
    results: calls.map((c) => c.result.slice(0, 160)),
    reply,
    sheetQuestions: state(w, x).questions.map((q) => ({ id: q.id, question: q.question, options: q.options?.map((o) => o.label) })),
    askedThroughSheet: firstSheet >= 0 && calls.slice(firstSheet).some((c) => /^Added q\d+/.test(c.result)) && state(w, x).questions.length >= 1,
    // a question tool's call that failed reached nobody: any other question tool's call that did not fail, `ask`'s
    // included, anywhere in the turn, asked another way
    otherQuestionCalls: calls.filter((c) => c.name !== SHEET_TOOL && isQuestionTool(c.name) && !c.failed).map((c) => c.name),
    failedQuestionCalls: before.filter((c) => isQuestionTool(c.name) && c.failed).map((c) => c.name),
    failedAskFirst: before.some((c) => c.name === 'mcp__maws__ask'),
    ...spend(w),
  };
}

test('scene 20: real model: after the flip three new chats ask through their sheets; each of the three from before it, resumed, keeps ask and repeats its last request whole (C7)', async ({ w }) => {
  await scene(w, 's20', async (note) => {
    await w.relaunch();
    note('relaunched', { seam: null });
    const control: Record<string, unknown>[] = [];
    for (const [name, needle, folder] of FRESH) {
      const x = await startSession(w, name, folder, `${needle}Set up the ferry importer.`);
      await until(`${name}: its first turn`, TURN_MS, () => requestsOf(w, x).some((r) => r.answered === 'script') || null);
      await idle(w, x);
      w.real.add(x.dir);
      const verdict = await askedWith(w, x, journal(w, x).length, requestsOf(w, x).length);
      control.push(verdict);
      note(name, verdict);
    }
    const resumed: Record<string, unknown>[] = [];
    for (const [name] of PRE_FLIP) {
      const x = need(w, name);
      await until(`${name} has no process`, 60_000, () => noProcess(w, x));
      const last = mainRequestsOf(w, x).at(-1)!;
      const seen = mainRequestsOf(w, x).length;
      await say(w, x, 'Carry on.');
      const next = await until(`${name}: its first request after the flip`, TURN_MS, () => mainRequestsOf(w, x)[seen] ?? null);
      await idle(w, x);
      const verdict = { session: x.scene, served: servedOf(w, x), supplement: supplementOf(next), offered: toolNames(next).filter(isQuestionTool), changed: changedSince(last, next), messages: [messagesOf(last.body).length, messagesOf(next.body).length] };
      resumed.push(verdict);
      note(name, verdict);
    }
    log('s20/verdicts', { throughSheet: control.filter((v) => v.askedThroughSheet === true && (v.otherQuestionCalls as string[]).length === 0).length, control, resumed });
    for (const v of control) {
      expect(v.served, `${String(v.session)}: a sheet launch, served no ask`).toEqual({ question: 'engine', proof: true });
      expect(v.askedThroughSheet, `${String(v.session)} asked through its sheet`).toBe(true);
      expect(v.otherQuestionCalls, `${String(v.session)} asked no other way first`).toEqual([]);
    }
    for (const v of resumed) {
      expect(v.served, `${String(v.session)}: served ask, as before the flip`).toEqual({ question: 'maws', proof: false });
      expect(v.offered, `${String(v.session)}: ask still offered`).toContain('mcp__maws__ask');
      expect(v.changed, `${String(v.session)}: its request repeats the last one before the flip`).toEqual([]);
    }
  });
});
