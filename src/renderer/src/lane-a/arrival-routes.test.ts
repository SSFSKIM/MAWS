// The routes agree (UX wave U3, first landing; docs/doperpowers/plans/2026-11-12-ux-wave-U3a-arrivals.md, Acceptance 2, 4,
// 6 and 7; the child's A14, last sentence, and the wave's law 5). One recorded session is drawn from its transcript file,
// as the chain follower answers `session.events` for it on this Mac, from the same rows as another machine sends them
// (`freshSource`, the reader of another machine's rows), and from its journal as a session MAWS runs draws it (the
// journal through `Normalizer`, M4), and the arrival rows are the same: every message line, notice and command output,
// every user row, and each turn's origin and opener; the live route lacks only what the live wire does not carry, which
// the test states row by row. The rows written by hand (no probe recorded them) are invented, from the carriers' key
// sets. It lives beside the reader of another machine's rows, not in the transcript's model: the node project
// typechecks the model's directory, and that reader's graph is the renderer's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JsonObject } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { ChainFollower } from '../../../engine-host/fs/chain-follower';
import { FIXTURE_DIR, loadUxwaveJournal } from '../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../test/support/memory-reader';
import { journalToEvents } from '../transcript/dev/journal';
import { rowsOf, withAllExpanded } from '../transcript/model/derive';
import { applyEvents, createState, type TranscriptState } from '../transcript/model/reduce';
import type { Row } from '../transcript/model/rows';
import { freshSource, subagentLookupOf } from './plane-transcript';

const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de';

/** A recorded session's transcript file, as the engine wrote it: every line, the ones the reader of rows never sees too. */
const recorded = (name: string): string => readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`), 'utf8');
const rowsIn = (text: string): JsonObject[] => text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as JsonObject);

/** The file route: the chain follower over the file's bytes, as `session.events` answers for a session nobody holds. */
async function fromFile(text: string): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(text), SESSION as SessionId, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
  await follower.start();
  follower.stop();
  return events;
}

/** The remote route: the same rows, each with its uuid, through the reader of another machine's rows. */
const fromRows = (text: string): Promise<SessionEvent[]> =>
  freshSource(rowsIn(text).filter((row) => typeof row.uuid === 'string'), SESSION, subagentLookupOf([])).snapshot();

/** The live route: the session's journal through the engine host's normaliser, as a session MAWS runs reaches the window. */
const fromJournal = (name: string): SessionEvent[] => journalToEvents(loadUxwaveJournal(name));

const stateOf = (events: SessionEvent[]): TranscriptState => applyEvents(createState(null, null), events);
const drawn = (state: TranscriptState): Row[] => rowsOf(withAllExpanded(state));
const firstLine = (text: string) => text.split('\n', 1)[0]!;

/** The arrival rows of a drawing, one line each, in order (Acceptance 7's list). */
function arrivalRows(rows: Row[]): string[] {
  return rows.flatMap((row): string[] => {
    switch (row.kind) {
      case 'divider':
        return [`turn ${row.origin}${row.opener === undefined ? '' : `, opened by ${row.opener.class}: ${row.opener.line}`}`];
      case 'agent_message':
        return [`› ${row.text}`];
      case 'notice':
        return [`● ${row.class}${row.outcome === null ? '' : ` ${row.outcome}`}: ${row.text}`];
      case 'local_command':
        return [`⎿ ${firstLine(row.text)}`];
      case 'user':
        return [`${row.consent !== undefined ? 'consent' : row.steer ? 'steer' : 'prompt'}: ${firstLine(row.text)}`];
      default:
        return [];
    }
  });
}

async function bothRoutes(text: string): Promise<{ file: TranscriptState; remote: TranscriptState }> {
  return { file: stateOf(await fromFile(text)), remote: stateOf(await fromRows(text)) };
}

const turnsOf = (state: TranscriptState) => state.order.map((id) => state.turns.get(id)!);
const ofKind = <K extends Row['kind']>(rows: Row[], kind: K) => rows.filter((row): row is Extract<Row, { kind: K }> => row.kind === kind);

describe('the file and another machine’s rows draw the same arrival rows (Acceptance 7)', () => {
  for (const name of ['u3-tasks-r1', 'u3-sminos-r1-terminal', 'u3-terminal-cron-r1']) {
    it(name, async () => {
      const { file, remote } = await bothRoutes(recorded(name));
      expect(arrivalRows(drawn(remote))).toEqual(arrivalRows(drawn(file)));
    });
  }
});

describe('a background task’s end, from the file (Acceptance 4)', () => {
  it('u3-tasks-r1: each end is one line where the agent was told, a hand-back the one line of its agent’s end, the monitor’s events and the stall notice in the file', async () => {
    const { file } = await bothRoutes(recorded('u3-tasks-r1'));
    const rows = arrivalRows(drawn(file));
    const notices = rows.filter((row) => row.startsWith('●') || row.startsWith('›'));
    expect(notices).toEqual([
      '● task completed: Background command "uxw ok" completed (exit code 0)',
      '● task failed: Background command "uxw fail" failed with exit code 1',
      '● task stopped: Task "uxw stop" was stopped by the user or by the app connected to this session',
      '› Report from uxw agent: PONG',
      '› uxw agent: Reply with only the word PONG2. Use no tool.', // the send's own line (UC-2, "The rows"), in the person's turn
      '● task completed: Agent "uxw agent" finished',
      '● task failed: Background command "uxw busy fail" failed with exit code 1',
      '● task completed: Background command "uxw busy ok" completed (exit code 0)',
      '› Report from uxw busy agent: PONG3',
      '● task: Monitor event: "uxw monitor"',
      '● task: Monitor event: "uxw monitor"',
      '● task: Monitor event: "uxw monitor"',
      '● task completed: Monitor "uxw monitor" stream ended',
      '● task: Monitor event: "uxw busy monitor"',
      '● task completed: Monitor "uxw busy monitor" stream ended',
      '● task: Background command "uxw stall" appears to be waiting for interactive input',
    ]);
    // An end told while idle stands at the head of the turn it opened, above that turn's line, which names it; the stopped task's,
    // delivered with the person's next prompt, directly above that prompt.
    const at = (line: string) => rows.indexOf(line);
    expect(rows[at('● task completed: Background command "uxw ok" completed (exit code 0)') + 1]).toBe('turn engine, opened by task: Background command "uxw ok" completed (exit code 0)');
    // UX wave U2 (O-15; the U2a document's C5): the turn the failed one opened only answers, so it has no line
    expect(rows).not.toContain('turn engine, opened by task: Background command "uxw fail" failed with exit code 1');
    expect(rows[at('● task stopped: Task "uxw stop" was stopped by the user or by the app connected to this session') + 1]).toMatch(/^prompt: Use the Agent tool/);
    // A hand-back's turn is the engine's ("Continued · …"), opened by its report, which names the agent by its title;
    // the turn's line ends the turn (board ticket 789)
    expect(rows[at('› Report from uxw agent: PONG') + 1]).toBe('turn engine, opened by subagent: Report from uxw agent: PONG');
  });

  it('the notification a hand-back claimed while the session was idle makes no row and no turn, and still ends its agent (rule 5, decision 13)', async () => {
    const text = recorded('u3-tasks-r1');
    const claimed = rowsIn(text)[113]!; // line 114: marked queueTranscriptOnly, its task the hand-back's at line 104
    expect(claimed).toMatchObject({ queueTranscriptOnly: true, origin: { kind: 'task-notification' } });
    for (const events of [await fromFile(text), await fromRows(text)]) {
      const own = events.filter((event) => event.id === claimed.uuid || event.id.startsWith(`${claimed.uuid as string}#`));
      expect(own.map((event) => event.kind)).toEqual(['task.notification']);
      expect(own[0]).toMatchObject({ taskId: 'a91c8f61a920a8733', status: 'completed' });
    }
  });

  it('a block that claims no end ends nothing: a monitor’s event and the stall notice make no task event (decision 13)', async () => {
    const text = recorded('u3-tasks-r1');
    const events = await fromFile(text);
    const ended = new Set(events.flatMap((event) => (event.kind === 'task.notification' || event.kind === 'subagent.finished' ? [event.id.split('#')[0]] : [])));
    const lines = rowsIn(text);
    for (const line of [226, 234, 242, 271, 297]) expect(ended.has(lines[line - 1]!.uuid as string), `line ${line}`).toBe(false);
    expect(ended.has(lines[251]!.uuid as string)).toBe(true); // line 252, the monitor's end
  });
});

describe('sminos’s deliveries, from the file and another machine’s rows (Acceptance 2)', () => {
  it('u3-sminos-r1-maws, from its file, the same rows and its journal: a peer’s message is its line in a peer’s turn, never a user row; the owner’s send is their bubble without the frame line, idle, and a steer during a turn', async () => {
    const { file, remote } = await bothRoutes(recorded('u3-sminos-r1-maws'));
    for (const state of [file, remote, stateOf(fromJournal('u3-sminos-r1-maws'))]) {
      const rows = arrivalRows(drawn(state));
      expect(rows).toContain('prompt: UXW owner idle: reply with only the word ONE.');
      expect(rows).toContain('steer: UXW owner busy: also say THREE.');
      expect(rows.filter((row) => row.startsWith('›'))).toEqual(['› session:7ef6ac00: UXW peer idle: reply with only the word TWO.', '› session:7ef6ac00: UXW peer busy: also say FOUR.']);
      expect(rows[rows.indexOf('› session:7ef6ac00: UXW peer idle: reply with only the word TWO.') + 1]).toBe('turn peer, opened by peer: session:7ef6ac00: UXW peer idle: reply with only the word TWO.');
      expect(rows[rows.indexOf('prompt: UXW owner idle: reply with only the word ONE.') + 1]).toBe('turn human');
      expect(rows.join('\n')).not.toMatch(/\[sminos message from|From /);
    }
  });

  it('u3-sminos-r1-terminal: the bridge’s row from the owner is their bubble without its frame line; an appended one and a steer are steers, their mirror lines nothing; the answer a hook gave is its notice in the turn that took it', async () => {
    const { file, remote } = await bothRoutes(recorded('u3-sminos-r1-terminal'));
    for (const state of [file, remote]) {
      const rows = drawn(state);
      const lines = arrivalRows(rows);
      expect(lines).toContain('prompt: UXW owner idle: reply with only the word ONE.');
      expect(lines).toContain('steer: UXW owner busy: also say THREE.');
      expect(lines).toContain('steer: UXW steer busy: also say FIVE.');
      expect(lines.filter((row) => row.startsWith('● answer'))).toEqual(['● answer: answered: Fruit → Mango'] /* answeredWords' words (decision 9): the question's header */);
      expect(rows.some((row) => row.kind === 'error' && /sminos: (delivered|steer):/.test(row.text))).toBe(false);
    }
    // The hook's context carries the arrival for U1 (Interfaces G)
    const hook = (await fromFile(recorded('u3-sminos-r1-terminal'))).find((event) => event.kind === 'user.message' && event.arrival !== undefined && event.arrival[0]?.class === 'answer');
    expect(hook).toMatchObject({ isSynthetic: true, origin: 'task-notification', arrival: [{ class: 'answer', tool: 'sminos', call: 'toolu_01LHmQnUatVVN4dGUBrrJefV', dismissed: false }] });
  });
});

// Rows written by hand, in the shapes the recorded ones have (no probe recorded them), with invented names and words.
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
function transcript(...rows: JsonObject[]): string {
  let parent: string | null = null;
  return rows
    .map((row, i) => {
      const uuid = id();
      const line = { parentUuid: parent, isSidechain: false, sessionId: SESSION, timestamp: `2026-11-12T10:00:${String(i).padStart(2, '0')}.000Z`, uuid, cwd: '/tmp/demo', ...row };
      parent = uuid;
      return JSON.stringify(line);
    })
    .join('\n');
}
const said = (text: string): JsonObject => ({ type: 'assistant', message: { id: `msg_${n}`, role: 'assistant', model: 'claude-demo', type: 'message', content: [{ type: 'text', text }], stop_reason: 'end_turn' } });
const ended = (): JsonObject => ({ type: 'system', subtype: 'turn_duration', durationMs: 1200, isMeta: false });
const submitted = (text: string): JsonObject => ({ type: 'user', origin: { kind: 'plugin', name: 'sminos', asUser: true }, promptSource: 'system', turnOrigin: 'system', message: { role: 'user', content: text } });
const PEER_FRAME = '[sminos message from session:5b2c9e10 id=aa11bb22]';

/** On both routes: the arrival rows, the turns' origins, and how many turns are still waiting to start. */
async function both(text: string) {
  const { file, remote } = await bothRoutes(text);
  const read = (state: TranscriptState) => ({ rows: arrivalRows(drawn(state)), pending: turnsOf(state).filter((turn) => !turn.accepted).length, users: ofKind(drawn(state), 'user').map((row) => row.text) });
  const [onFile, onRows] = [read(file), read(remote)];
  expect(onRows).toEqual(onFile);
  return onFile;
}

describe('deliveries no probe recorded, on both routes (Acceptance 2)', () => {
  it('a peer’s row the bridge submitted is one turn, a peer’s, holding the line: no bubble, no second turn of the person’s waiting beside it', async () => {
    const drawing = await both(transcript(submitted(`${PEER_FRAME}\nCould you rerun the lint?`), said('Rerunning it.'), ended()));
    expect(drawing).toEqual({ rows: ['› session:5b2c9e10: Could you rerun the lint?', 'turn peer, opened by peer: session:5b2c9e10: Could you rerun the lint?'], pending: 0, users: [] });
  });
});

// Prompts a plugin submitted as itself, as the engine keeps them: its framing around the plugin's words, which stand
// alone in a field beside it. The words, the plugin and the questions are invented.
const byPlugin = (name: string, text: string): JsonObject => ({
  type: 'user', origin: { kind: 'plugin', name }, promptSource: 'system', turnOrigin: 'system', pluginPrompt: { name, text },
  message: { role: 'user', content: `The ${name} plugin sent a message:\n${text}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns. It is not from the user.` },
});
const takenMidTurn = (name: string, text: string): JsonObject => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: text, commandMode: 'prompt', origin: { kind: 'plugin', name } } });

describe('a prompt a plugin submitted as itself, on both routes', () => {
  it('is a line naming the plugin, its words without the engine’s framing, never the person’s; between turns and taken into a running one', async () => {
    const text = transcript(
      { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'Tidy the notes.' } }, said('Tidying.'), takenMidTurn('tracker', 'Item 7 changed state.'), said('Noted.'), ended(),
      byPlugin('tracker', 'Item 8 was closed.\n\nIts reviewer left a remark.'), said('Reading the remark.'), ended(),
    );
    const { file } = await bothRoutes(text);
    expect(await both(text)).toMatchObject({ pending: 0, users: ['Tidy the notes.'] });
    expect(ofKind(drawn(file), 'notice').map((row) => [row.class, row.plugin, row.text, row.detail])).toEqual([
      ['plugin', 'tracker', 'Prompt from the tracker plugin · Item 7 changed state.', null],
      ['plugin', 'tracker', 'Prompt from the tracker plugin · Item 8 was closed.', 'Item 8 was closed.\n\nIts reviewer left a remark.'],
    ]);
    expect(turnsOf(file).map((turn) => turn.origin)).toEqual(['human', 'task-notification']);
    // One it submitted as the person is the person's
    expect((await both(transcript(submitted('Rerun the lint.'), said('Rerunning.'), ended()))).users).toEqual(['Rerun the lint.']);
  });
});

// The engine escapes every field of a notification's block for its XML
describe('a finished background command’s row, on both routes', () => {
  it('says the command as it was written, its XML escaping read once', async () => {
    const block = '<task-notification>\n<task-id>bt1</task-id>\n<status>failed</status>\n<summary>Background command "make a &amp;&amp; grep \'&amp;lt;b&gt;\' &lt; out 2&gt;&amp;1" failed with exit code 2</summary>\n</task-notification>';
    const drawing = await both(transcript({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: block } }, said('It failed.'), ended()));
    expect(drawing.rows[0]).toBe('● task failed: Background command "make a && grep \'&lt;b>\' < out 2>&1" failed with exit code 2');
  });
});

describe('a scheduled prompt’s firing, from the file (Acceptance 7)', () => {
  // UX wave U2 (O-15; the U2a document's C5): each fired turn only answers, so the fire's row stands and the turn has no line
  it('a headless session’s meta row and a terminal’s fire row each open the engine’s turn, which only answers and has no line', async () => {
    for (const name of ['u3-cron-r1', 'u3-terminal-cron-r1']) {
      const rows = arrivalRows(drawn(stateOf(await fromFile(recorded(name)))));
      const fires = rows.filter((row) => row.startsWith('● schedule'));
      expect(fires.length, name).toBeGreaterThanOrEqual(3);
      for (const fire of new Set(fires)) expect(fire, name).toBe('● schedule: Scheduled · UXW tick: reply with only the word TOCK.');
      expect(rows.filter((row) => row.startsWith('turn engine, opened by schedule')), name).toEqual([]);
    }
  });
});

// UX wave U3b (M1; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, Acceptance 1 and 2,
// decisions 2 and 3): an output's row says the command the engine ran (`run`), whether all of it was an error, whether
// its text was a terminal's (`plain`) and whether no bubble of its command is drawn directly above it (`lone`), the same
// on every route. The live route places an output in its command's turn; the file's routes place it as a loose event
// after that turn, drawn under the bubble: `lone` is decided on the drawn order, so the two agree. The recorded sessions
// hold typed commands, each with its output, several in a row (the second output never reads the first command's
// bubble as its own); no recording holds an output standing alone, nor a loose row of another kind between a command's
// turn and its output, and neither is written here.
// Another machine's rows ride the backfill (`recordToEvents`), so the reader of them gains nothing: its events carry
// the same entry as the file's.
const commandRows = (rows: Row[]): string[] =>
  ofKind(rows, 'local_command').map((row) => `${row.run === undefined ? '-' : `/${row.run.command}`}${row.error ? ' error' : ''}${row.plain ? ' plain' : ''}${row.lone ? ' lone' : ''}: ${firstLine(row.text)}`);
const outputEntries = (events: SessionEvent[]) => events.flatMap((event) => (event.kind === 'user.message' && event.origin === 'local-command' ? [event.arrival ?? null] : []));

describe('a slash command’s output names its command, its error and its kind of text, on every route', () => {
  it('u3-commands-r1: the file, another machine’s rows and the journal draw the same rows, each named by the run the engine wrote', async () => {
    const text = recorded('u3-commands-r1');
    const [fileEvents, remoteEvents] = [await fromFile(text), await fromRows(text)];
    expect(outputEntries(remoteEvents)).toEqual(outputEntries(fileEvents));
    const file = commandRows(drawn(stateOf(fileEvents)));
    expect(file).toEqual([
      '/compact error: Error: No messages to compact',
      '-: Compacted',
      '/usage: Total cost:            $0.0020',
      '/context: ## Context Usage',
      '/reload-plugins: Reloaded: 0 plugins · 0 skills · 5 agents · 0 hooks · 0 plugin LSP servers',
      '/rename: Session renamed to: uxw renamed',
      '/model: API error: 400 ClaudeUsage routes Claude models only; got uxw-no-such-model · model not changed',
      '-: Compaction canceled.',
      '-: Compacted',
    ]);
    expect(commandRows(drawn(stateOf(remoteEvents)))).toEqual(file);
    // The branch panel's finding 2 (§B's drawn adjacency): the live route draws a typed /compact's bubble, the boundary,
    // then its output, which therefore stands alone; the file's routes draw the boundary first and the output directly
    // under its bubble. Every other output reads the same on the three routes.
    expect(commandRows(drawn(stateOf(fromJournal('u3-commands-r1'))))).toEqual(file.map((row) => (row === '-: Compacted' ? '- lone: Compacted' : row)));
  });

  it('u3-terminal-commands-r1: the terminal’s grid is a plain row with no escape in it, named by its run', async () => {
    const text = recorded('u3-terminal-commands-r1');
    const [fileEvents, remoteEvents] = [await fromFile(text), await fromRows(text)];
    expect(outputEntries(remoteEvents)).toEqual(outputEntries(fileEvents));
    const rows = drawn(stateOf(fileEvents));
    const grid = ofKind(rows, 'local_command').find((row) => row.text.startsWith('Context Usage'));
    expect(grid).toMatchObject({ run: { command: 'context', args: '' }, plain: true });
    expect(grid!.text).not.toContain('\u001b');
    expect(commandRows(rows).filter((row) => row.includes(' plain'))).toEqual(['- plain: Compacted (ctrl+o to see full summary)', '/context plain: Context Usage', '- plain: Compacted (ctrl+o to see full summary)']);
    expect(commandRows(rows)[0]).toBe('/compact error: Error: No messages to compact');
    expect(commandRows(drawn(stateOf(remoteEvents)))).toEqual(commandRows(rows));
    expect(commandRows(rows).filter((row) => row.includes(' lone'))).toEqual([]); // each under its bubble
  });
});

// M4: the live half. What the live wire does not carry, row by row (Acceptance 7): a monitor's event, the stall notice and
// the withheld report's `Agent "…" finished` told while the session was idle (no frame tells the host the model was
// told: the engine turn opens with no `user` frame, findings-uxwave-u3-tasks.txt), each with the opener of the turn it
// opens in the file; and the prompt's text on a scheduled fire's line (the live wire's fire names no prompt).
type Notice = { class: string; outcome: string | null; text: string };
const FILE_ONLY: Record<string, Notice[]> = {
  'u3-tasks-r1': [
    { class: 'task', outcome: null, text: 'Monitor event: "uxw monitor"' },
    { class: 'task', outcome: 'completed', text: 'Agent "uxw agent" finished' },
    { class: 'task', outcome: null, text: 'Background command "uxw stall" appears to be waiting for interactive input' },
  ],
  'u3-cron-r1': [],
};
// UX wave U2 (O-15; the U2a document's C5 and its point 10, "A turn nobody announced"): a turn whose one row in the file
// is a file-only notice and that only answers has nothing under it on the live wire, and so no line there
const UNANNOUNCED: Record<string, string[]> = { 'u3-tasks-r1': ['Monitor event: "uxw monitor"'] };
const FIRE_PROMPT = ' · UXW tick: reply with only the word TOCK.';

/** The file's arrival rows as the live route draws them: the stated differences taken out, and nothing else. */
function asTheLiveWireCarries(name: string, rows: string[]): string[] {
  const only = FILE_ONLY[name]!;
  return rows.flatMap((row) => {
    if (only.some((notice) => row === noticeRow(notice))) return [];
    const opened = only.find((notice) => row.endsWith(`, opened by ${notice.class}: ${notice.text}`));
    if (opened !== undefined && UNANNOUNCED[name]?.includes(opened.text)) return [];
    if (opened !== undefined) return [row.slice(0, row.length - `, opened by ${opened.class}: ${opened.text}`.length)];
    return [row.endsWith(FIRE_PROMPT) && row.includes('Scheduled') ? row.slice(0, -FIRE_PROMPT.length) : row];
  });
}
const noticeRow = (notice: Notice) => `● ${notice.class}${notice.outcome === null ? '' : ` ${notice.outcome}`}: ${notice.text}`;

describe('the live wire draws the file’s arrival rows but for what only the file carries (Acceptance 7)', () => {
  for (const name of ['u3-tasks-r1', 'u3-cron-r1']) {
    it(name, async () => {
      const file = arrivalRows(drawn(stateOf(await fromFile(recorded(name)))));
      const live = arrivalRows(drawn(stateOf(fromJournal(name))));
      expect(live).toEqual(asTheLiveWireCarries(name, file));
      // each stated difference is one: in the file, not on the live route
      for (const notice of FILE_ONLY[name]!) {
        expect(file, name).toContain(noticeRow(notice));
        expect(live, name).not.toContain(noticeRow(notice));
      }
      if (name === 'u3-cron-r1') expect([file.some((row) => row.endsWith(FIRE_PROMPT)), live.some((row) => row.endsWith(FIRE_PROMPT))]).toEqual([true, false]);
    });
  }
});
