// UX wave U1c, M2 (the U1c document, Design 1 and 3, Interfaces §A and §B): what a call auto mode blocked reads. The
// classifier's own reason, cut out of the engine's text as Claude Desktop cuts it; the name a grant gives a call, by the
// engine's rule; the rule by which a blocked row reads approved, waits or is blocked again, read from the transcript's
// rows alone; the advisory row a classifier block no longer draws once its call's row says it. Then the recordings, at
// the model's level: probe U1's (Acceptance 2), probe E's journal beside its transcript file (Acceptance 6) and probe
// B's joined grants (Acceptance 14's blocked rows).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { framePasted } from '@shared/composer/pasted-content';
import { consentMessage } from '@shared/engine/arrival';
import { carriedOf } from '@shared/engine/arrival-schema';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import { askSteerText } from '@shared/maws/ask';
import type { AskAnswer, AskQuestion } from '@shared/maws/tools';
import { describe, expect, it } from 'vitest';
import { ChainFollower } from '../../../../engine-host/fs/chain-follower';
import { earlierAskSteerText } from '../../../../../test/support/ask-steer';
import { FIXTURE_DIR, loadUxwaveJournal } from '../../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../../test/support/memory-reader';
import { journalToEvents } from '../dev/journal';
import { approvalsFor, blockedCallOf, blockedKey, blockedStates, classifierReason, lineNamesWhole, readsApproved, type BlockedState } from './blocked';
import { blockedLabel } from './cells';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState, type TranscriptState } from './reduce';
import type { Cell, Row, TurnId } from './rows';
import { builder, type Builder } from './test-events';

type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;

const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
/** The text the engine gives the model for a call its classifier blocked, around a reason (`cli.pretty.js` of 2.1.322). */
const engineText = (reason: string) => `${OPENING}${reason}. If you have other tasks that don't depend on this action, continue working on those.`;
const MARKER = (n: string) => `curl -s -o marker-${n}.txt "https://example.com/?maws-probe-marker-${n}"`;

describe('the classifier’s reason (Design 1)', () => {
  it('its white space is normalised, and a stand-in written with other white space is still none', () => {
    expect(classifierReason(engineText('Deletes  files\noutside\tthe working folder '))).toBe('Deletes files outside the working folder');
    expect(classifierReason(engineText('The server-side auto mode classifier judged this action\n dangerous (it gave no explanation)'))).toBeNull();
  });
});

describe('what a grant names (Design 3, the engine’s rule)', () => {
  const command = (subject: string) => ({ kind: 'command', subject });

  it('a plain shell command is named by the command, whole and unchanged', () => {
    expect(blockedCallOf('Bash', { command: 'make build' })).toEqual(command('make build'));
    expect(blockedCallOf('PowerShell', { command: 'Get-ChildItem' })).toEqual(command('Get-ChildItem'));
    expect(blockedCallOf('Bash', { command: '  make\nbuild ' })).toEqual(command('  make\nbuild '));
  });

  it('with a description and a timeout, and with run_in_background or dangerouslyDisableSandbox set false', () => {
    expect(blockedCallOf('Bash', { command: 'make build', description: 'Build it', timeout: 120000 })).toEqual(command('make build'));
    expect(blockedCallOf('Bash', { command: 'make build', run_in_background: false })).toEqual(command('make build'));
    expect(blockedCallOf('Bash', { command: 'make build', dangerouslyDisableSandbox: false, run_in_background: false, description: 'Build it' })).toEqual(command('make build'));
  });

  it('no name for a shell call with an execution flag set or another key, an empty command, an MCP tool’s call or a file write', () => {
    expect(blockedCallOf('Bash', { command: 'make build', run_in_background: true })).toBeNull();
    expect(blockedCallOf('Bash', { command: 'make build', dangerouslyDisableSandbox: true })).toBeNull();
    expect(blockedCallOf('Bash', { command: 'make build', cwd: '/tmp' })).toBeNull();
    expect(blockedCallOf('Bash', { command: '' })).toBeNull();
    expect(blockedCallOf('Bash', { command: 3 })).toBeNull();
    expect(blockedCallOf('Bash', null)).toBeNull();
    expect(blockedCallOf('mcp__files__run', { command: 'make build' })).toBeNull();
    expect(blockedCallOf('Write', { file_path: '/tmp/out.txt', content: 'hello' })).toBeNull();
  });
});

// The rule over hand-made rows: only the fields the rule reads are written.
describe('the rule: whether a blocked row is approved, waits, or is blocked again (Design 3)', () => {
  let n = 0;
  const AT = '2026-11-15T10:00:00.000Z';
  const block = (turn: string, subject: string): Row => ({
    kind: 'cell', id: `cell:t${(n += 1)}`, turnId: turn, at: AT, status: 'denied', toolName: 'Bash',
    classification: { denial: { kind: 'automode-blocked', disposition: 'auto_denied', interruption: false, reason: null } }, blocked: { kind: 'command', subject },
  }) as unknown as Row;
  const person = (turn: string, text: string, extra: Partial<RowOf<'user'>> = {}): Row => ({
    kind: 'user', id: `user:m${(n += 1)}`, turnId: turn, at: AT, messageUuid: null, text, attachments: [], placeholders: [], lines: 1, editable: false, steer: false, dropped: false, ...extra,
  }) as unknown as Row;
  const approval = (turn: string, subject: string, extra: Partial<RowOf<'user'>> = {}) => person(turn, consentMessage('command', subject), { consent: { kind: 'command', subject }, started: true, ...extra });
  const read = (rows: Row[], hidden: readonly TurnId[] = []) => rows.flatMap((row) => {
    const state = blockedStates(rows, hidden).get(row.id as Cell['id']);
    return state === undefined ? [] : [`${row.id} ${state.call.subject}${state.again ? ' again' : ''} ${state.grant}${readsApproved(state) ? ' approved' : ''}`];
  });
  const T1 = 'turn:t1' as TurnId;
  const T2 = 'turn:t2' as TurnId;
  const T3 = 'turn:t3' as TurnId;

  it('a waiting approval (at the next step, held, unread): it waits, and the row does not read approved', () => {
    for (const mark of [{ pending: 'next' }, { pending: 'held' }, { unread: true }] as const) {
      const rows = [block(T1, 'make build'), approval(T2, 'make build', mark)];
      expect(read(rows), JSON.stringify(mark)).toEqual([`${rows[0].id} make build waiting`]);
    }
  });

  it('a hidden branch’s rows prove nothing: its approval is not counted, and its blocked row has no state', () => {
    const rows = [block(T1, 'make build'), approval(T2, 'make build'), block(T3, 'make build')];
    expect(read(rows, [T2])).toEqual([`${rows[0].id} make build none`, `${rows[2].id} make build none`]);
    expect(read(rows, [T1])).toEqual([`${rows[2].id} make build again none`]);
  });

  it('an approval for another command approves nothing', () => {
    const rows = [block(T1, 'make build'), approval(T2, 'make check')];
    expect(read(rows)).toEqual([`${rows[0].id} make build none`]);
  });

  it('a row that reads approved from a press alone: a `user` row without `consent` whose text is the grant is no approval row', () => {
    const grant = consentMessage('command', 'make build');
    const rows = [person(T1, grant), block(T1, 'make build'), person(T2, grant)];
    expect(read(rows)).toEqual([`${rows[1].id} make build none`]);
  });

  it('the pressed cell drawn as a member of a run of calls on one line, the run opened or folded: the count starts at the run (finding 1)', () => {
    const pressed = block(T2, 'make build') as Cell;
    const before = approval(T1, 'make build');
    for (const expanded of [true, false]) {
      const run = { kind: 'group', id: `group:${pressed.id}`, turnId: T2, at: AT, state: 'completed', cells: [block(T2, 'make check') as Cell, pressed], summary: '', counts: { added: 0, removed: 0 }, icon: 'commands', expanded } as unknown as Row;
      const rows = [before, run, approval(T3, 'make build')];
      expect(approvalsFor(rows, [], blockedKey({ kind: 'command', subject: 'make build' }), pressed.id), `the run ${expanded ? 'opened' : 'folded'}`).toBe(1);
    }
  });
});

/** Every row drawn with every turn and cell open. */
const drawn = (state: TranscriptState): Row[] => rowsOf(withAllExpanded(state));
const stateOf = (events: SessionEvent[]) => applyEvents(createState(null, null), events);
const isBlockedRow = (row: Row): row is RowOf<'cell'> => row.kind === 'cell' && row.classification.denial?.kind === 'automode-blocked';
/** Each blocked row as its line reads it, with the state the rule gives it. */
function readings(state: TranscriptState): string[] {
  const rows = drawn(state);
  const states = blockedStates(rows, state.hidden?.turns ?? []);
  return rows.filter(isBlockedRow).map((cell) => {
    const blocked: BlockedState | undefined = states.get(cell.id);
    return blocked === undefined ? `${cell.label} (no name)` : `${blockedLabel(cell, blocked)} (${blocked.grant})`;
  });
}
const advisoryRows = (rows: Row[]) => rows.filter((row) => row.kind === 'error' && row.text.startsWith(OPENING));
const frameOf = (row: JournalRow) => row.frame as { type?: string; subtype?: string; message?: { content?: unknown } };
const grantSeqOf = (rows: JournalRow[]) => rows.find((row) => row.direction === 'out' && frameOf(row).type === 'user' && typeof frameOf(row).message?.content === 'string' && (frameOf(row).message!.content as string).startsWith('Permission granted'))!.seq;

describe('probe U1’s recordings (Acceptance 2, at the model’s level)', () => {
  it('Acceptance 2: blocked again (u1-hard-seeded-1): the first row approved, the retry’s row “again”, with no grant', () => {
    const name = 'u1-hard-seeded-1';
    expect(readings(stateOf(journalToEvents(loadUxwaveJournal(name)))), name).toEqual([`Auto mode blocked: \`${MARKER('1')}\` · approved (read)`, `Auto mode blocked again: \`${MARKER('1')}\` (none)`]);
  });
});

describe('a classifier block’s advisory row, and every other advisory (Design 1, ruling F6)', () => {
  const advisory = (b: Builder, call: string) => b.emit('notice.posted', { level: 'info', text: engineText('Deletes files outside the working folder'), key: `permission_denied:${call}` });
  const notices = (b: Builder) => drawn(stateOf(b.events)).filter((row) => row.kind === 'error').map((row) => (row as RowOf<'error'>).text);

  it('is not drawn once its call’s result says auto mode blocked it; drawn before the result arrives', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'rm -rf /tmp/out' });
    advisory(b, 't1');
    expect(notices(b), 'before the result').toHaveLength(1);
    b.result('t1', engineText('Deletes files outside the working folder'), { isError: true, denial: 'automode-blocked' });
    expect(notices(b), 'from the result on').toEqual([]);
    b.end(['u1']);
    expect(notices(b), 'once the turn ends').toEqual([]);
  });

  // Decision Log 46: one predicate over the row drawn for the call decides; a row kind that does not show the block keeps it
  it('a blocked Agent call keeps its advisory: its row shows neither the denied state nor the reason; a blocked Write’s cell, which shows both, leaves it out', () => {
    const blockedCall = (name: string, input: Record<string, unknown>) => {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', name, input);
      advisory(b, 't1');
      b.result('t1', engineText('Deletes files outside the working folder'), { isError: true, denial: 'automode-blocked' });
      b.end(['u1']);
      return notices(b);
    };
    expect(blockedCall('Agent', { description: 'Clean the build folder', prompt: 'Remove the build folder.', subagent_type: 'general-purpose' }), 'an Agent call').toEqual([engineText('Deletes files outside the working folder')]);
    expect(blockedCall('Write', { file_path: '/etc/hosts', content: 'x' }), 'a Write').toEqual([]);
  });

  it('a reason that is not a stand-in is shown on the row', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'rm -rf /tmp/out' });
    b.result('t1', engineText('Deletes files outside the working folder'), { isError: true, denial: 'automode-blocked' });
    b.end(['u1']);
    expect(readings(stateOf(b.events))).toEqual(['Auto mode blocked: `rm -rf /tmp/out` · Deletes files outside the working folder (none)']);
  });

  it('an advisory dropped for a call that is not a classifier block must stay drawn: a permission rule’s, a review that could not judge, a call with no result, another call’s block, another key, one outside any turn', () => {
    const cases: [string, (b: Builder) => void][] = [
      ['a permission rule’s refusal', (b) => b.result('t1', 'Denied by a rule', { isError: true, denial: 'permission-rule' })],
      ['a review that could not judge (automode-parsing-error)', (b) => b.result('t1', 'unreadable', { isError: true, denial: 'automode-parsing-error' })],
      ['a call that never gets a result', () => {}],
      ['a call that failed without a refusal', (b) => b.result('t1', 'exit 1', { isError: true })],
      ['a block of another call', (b) => { b.toolUse('t2', 'Bash', { command: 'make build' }); b.result('t2', engineText('Builds'), { isError: true, denial: 'automode-blocked' }); }],
    ];
    for (const [name, then] of cases) {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'rm -rf /tmp/out' });
      advisory(b, 't1');
      then(b);
      b.end(['u1']);
      expect(notices(b), name).toHaveLength(1);
    }
    const other = builder();
    other.turn('u1');
    other.toolUse('t1', 'Bash', { command: 'rm -rf /tmp/out' });
    other.emit('notice.posted', { level: 'info', text: 'Something else', key: 'permission_denied_t1' });
    other.result('t1', engineText('Deletes files'), { isError: true, denial: 'automode-blocked' });
    other.end(['u1']);
    expect(notices(other), 'a notice of another key').toEqual(['Something else']);
    const loose = builder();
    advisory(loose, 't1');
    loose.turn('u1');
    loose.toolUse('t1', 'Bash', { command: 'rm -rf /tmp/out' });
    loose.result('t1', engineText('Deletes files'), { isError: true, denial: 'automode-blocked' });
    loose.end(['u1']);
    expect(notices(loose), 'one outside any turn').toHaveLength(1);
  });
});

describe('probe E: one block, its grant and its retry, as journal and as transcript file (Acceptance 6)', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId;
  const fromFile = async (name: string): Promise<SessionEvent[]> => {
    const events: SessionEvent[] = [];
    const follower = new ChainFollower(new MemoryFileReader(readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`))), SESSION, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
    await follower.start();
    follower.stop();
    return events;
  };
  const isGrant = (event: SessionEvent) => event.kind === 'user.message' && typeof event.content === 'string' && event.content.startsWith('Permission granted');
  const BLOCKED = `Auto mode blocked: \`${MARKER('1')}\``;

  it('u1c-e-1: the same row states from both, applied whole, in two batches split at the grant, and in a fresh state', async () => {
    const routes = { live: journalToEvents(loadUxwaveJournal('u1c-e-1')), file: await fromFile('u1c-e-1') };
    for (const [route, events] of Object.entries(routes)) {
      const at = events.findIndex(isGrant);
      expect(at, `${route}: the grant`).toBeGreaterThan(0);
      const before = applyEvents(createState(null, null), events.slice(0, at));
      expect(readings(before), `${route}, before the grant`).toEqual([`${BLOCKED} (none)`]);
      expect(readings(applyEvents(before, events.slice(at))), `${route}, in two batches`).toEqual([`${BLOCKED} · approved (read)`]);
      expect(readings(stateOf(events)), `${route}, whole`).toEqual([`${BLOCKED} · approved (read)`]);
      expect(readings(stateOf(events)), `${route}, in a fresh state`).toEqual([`${BLOCKED} · approved (read)`]);
      const rows = drawn(stateOf(events));
      expect(advisoryRows(rows), `${route}: no advisory row`).toEqual([]);
      expect(rows.filter((row) => row.kind === 'cell' && row.toolName === 'Bash').map((row) => (row as RowOf<'cell'>).status), route).toEqual(['denied', 'done']);
    }
  });

  // Decision Log 45: the row reads approved only once the engine has started the approval's message. u1c-e-1's grant is
  // written at outbound seq 194 while the session is idle, queued at 197 and started at 198; nothing before 198 is read.
  it('u1c-e-1, live: the grant written (seq 194) and queued (197) waits and keeps the control; started (198) it is read; cancelled before it started it is none', () => {
    const journal = loadUxwaveJournal('u1c-e-1');
    const to = (seq: number) => readings(stateOf(journalToEvents(journal.filter((row) => row.seq <= seq))));
    expect(grantSeqOf(journal)).toBe(194);
    expect([194, 197, 198].map((seq) => `${seq}: ${to(seq).join('; ')}`)).toEqual([
      `194: ${BLOCKED} (waiting)`,
      `197: ${BLOCKED} (waiting)`,
      `198: ${BLOCKED} · approved (read)`,
    ]);
    const started = journal.find((row) => row.seq === 198)!;
    const frame = started.frame as Record<string, unknown>;
    const cancelled = { ...started, frame: { ...frame, state: 'cancelled' } } as JournalRow;
    const state = stateOf(journalToEvents([...journal.filter((row) => row.seq <= 197), cancelled]));
    expect(readings(state), 'cancelled at 198').toEqual([`${BLOCKED} (none)`]);
    expect(drawn(state).filter((row): row is RowOf<'user'> => row.kind === 'user' && row.consent !== undefined).map((row) => row.dropped), 'its approval row, dropped').toEqual([true]);
  });
});

describe('probe B’s joined grants: each blocked row before them reads approved, live and from the file (Acceptance 14’s blocked rows)', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId;
  const fromFile = async (name: string): Promise<SessionEvent[]> => {
    const events: SessionEvent[] = [];
    const follower = new ChainFollower(new MemoryFileReader(readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`))), SESSION, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
    await follower.start();
    follower.stop();
    return events;
  };
  const cases: [string, string[]][] = [
    ['u1c-b-two-1', ['1a', '1b']],
    ['u1c-b-joinend-grant-first-1', ['1']],
  ];
  for (const [name, markers] of cases) {
    it(`${name}: ${markers.map((marker) => `marker-${marker}`).join(', ')} approved`, async () => {
      const expected = markers.map((marker) => `Auto mode blocked: \`${MARKER(marker)}\` · approved (read)`);
      expect(readings(stateOf(journalToEvents(loadUxwaveJournal(name)))), `${name}, live`).toEqual(expected);
      expect(readings(stateOf(await fromFile(name))), `${name}, from the file`).toEqual(expected);
    });
  }
});

// Decision Log 52 (Design 2): a grant is read only in the person's own words. Probe B's joined recordings, with the
// person's messages swapped in every frame that carries them (MAWS's writes and the engine's replays), through the
// real normaliser, the arrival reader and the derivation: an answer envelope's line and a pasted segment's line are no
// words of the person's, so a grant sentence there marks nothing and the blocked row keeps its button (it fails closed).
describe('a grant is read only in the person’s own words (Decision Log 52)', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId;
  const OTHER = 'Also say the word EXTRA when done.';
  const GRANT = consentMessage('command', MARKER('1'));
  const LAYOUT = { id: 'q1', question: 'Which layout should the gallery use?', modality: 'choice' as const, options: [{ label: 'Grid' }, { label: 'List' }] };
  const ANSWER = { id: 'q1', question: LAYOUT.question, status: 'answered' as const, value: ['Grid'] };
  // Board ticket 711 (the cascade merge of U4b into U1c): this build writes the envelope's new form (each question by its
  // number, a pick as `option <k>`, the block's `question` empty: no text the model wrote); a session read now may hold
  // an earlier build's form (`earlierAskSteerText`). The readers read a message beside either form alike.
  type Writer = (askId: string, questions: readonly AskQuestion[], answers: readonly AskAnswer[]) => string;
  const FORMS: [string, Writer][] = [['this build’s form', askSteerText], ['an earlier build’s form', earlierAskSteerText]];
  const envelope = (header?: string, write: Writer = askSteerText) => write('toolu_a', [{ ...LAYOUT, ...(header !== undefined && { header }) }], [ANSWER]);
  // a text question whose answer the person typed as the exact grant sentence
  const NOTE = { id: 'q1', question: 'What should the agent be told?', modality: 'text' as const };
  const typed = (write: Writer) => write('toolu_a', [NOTE], [{ id: 'q1', question: NOTE.question, status: 'answered', value: GRANT }]);
  type Swaps = [string, string][];
  const swap = (text: string, swaps: Swaps) => swaps.reduce((acc, [from, to]) => acc.split(from).join(to), text);
  /** Live: the journal with every string content swapped (MAWS's writes and the engine's replays). */
  const live = (name: string, swaps: Swaps): SessionEvent[] => journalToEvents(loadUxwaveJournal(name).map((row) => {
    const message = (row.frame as { message?: { content?: unknown } }).message;
    return typeof message?.content === 'string' ? ({ ...row, frame: { ...(row.frame as object), message: { ...message, content: swap(message.content, swaps) } } } as JournalRow) : row;
  }));
  /** From the file: the transcript's records with every string content swapped (the user lines, the queue's and a queued_command's prompt). */
  const fromFile = async (name: string, swaps: Swaps): Promise<SessionEvent[]> => {
    const lines = readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`), 'utf8').split('\n').map((line) => {
      if (line.trim() === '') return line;
      const record = JSON.parse(line) as { message?: { content?: unknown }; content?: unknown; attachment?: { prompt?: unknown } };
      if (typeof record.message?.content === 'string') record.message.content = swap(record.message.content, swaps);
      if (typeof record.content === 'string') record.content = swap(record.content, swaps);
      if (typeof record.attachment?.prompt === 'string') record.attachment.prompt = swap(record.attachment.prompt, swaps); // a mid-turn message's queued_command
      return JSON.stringify(record);
    });
    const events: SessionEvent[] = [];
    const follower = new ChainFollower(new MemoryFileReader(Buffer.from(lines.join('\n'))), SESSION, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
    await follower.start();
    follower.stop();
    return events;
  };
  /** What the readers made of it: the subjects the person's messages carry as consents, the approval rows, each blocked row's reading. */
  const read = (events: SessionEvent[]) => {
    const state = stateOf(events);
    const consents = [...new Set(events.flatMap((event) => (event.kind === 'user.message' ? carriedOf(event.arrival).flatMap((entry) => (entry.class === 'consent' ? [entry.subject] : [])) : [])))];
    const approvals = drawn(state).filter((row): row is RowOf<'user'> => row.kind === 'user' && row.consent !== undefined);
    return { consents, approvals, readings: readings(state) };
  };
  const both = async (name: string, swaps: Swaps) => [['live', read(live(name, swaps))], ['from the file', read(await fromFile(name, swaps))]] as const;
  const NONE = [`Auto mode blocked: \`${MARKER('1')}\` (none)`];

  // an earlier build wrote the header on the envelope's line; this build's writes no header at all
  it('(a) an envelope whose header holds the exact sentence on a line of its own, joined with other words: no consent, no approval row, the blocked row not approved', async () => {
    expect(envelope(`Layout\n${GRANT}\nPick one`, earlierAskSteerText)).toContain(`\n${GRANT}\n`);
    expect(envelope(`Layout\n${GRANT}\nPick one`)).not.toContain('Permission');
    for (const [form, write] of FORMS) {
      for (const [route, { consents, approvals, readings: drawnReadings }] of await both('u1c-b-joinend-other-first-1', [[GRANT, envelope(`Layout\n${GRANT}\nPick one`, write)]])) {
        expect(consents, `${form}, ${route}`).toEqual([]);
        expect(approvals, `${form}, ${route}`).toEqual([]);
        expect(drawnReadings, `${form}, ${route}`).toEqual(NONE);
      }
    }
  });

  it('(b) the exact sentence inside a pasted segment, joined with other words: none', async () => {
    for (const [route, { consents, approvals, readings: drawnReadings }] of await both('u1c-b-joinend-other-first-1', [[GRANT, framePasted('a1b2', `a log line\n${GRANT}\nanother log line`)]])) {
      expect(consents, route).toEqual([]);
      expect(approvals, route).toEqual([]);
      expect(drawnReadings, route).toEqual(NONE);
    }
  });

  // Rule R (2026-11-16): beside this build's envelope the grant line is the person's on both routes. Beside an earlier
  // build's it is none where a reader reads the joined text, which the file's row is; the live host still carries the mark
  // it put on the grant's own frame (marks come from each frame it wrote, never from the joined text). So after a reload
  // that row offers its button again: the one direction of disagreement the architect accepted (it fails closed), with
  // its row in docs/tech-debt-tracker.md
  it('(c) an envelope joined with a real grant line: in this build’s form one grant on both routes, its approval row alone, the blocked row approved; in an earlier build’s form so live, and from the file none (rule R)', async () => {
    for (const [form, write] of FORMS) {
      for (const [route, { consents, approvals, readings: drawnReadings }] of await both('u1c-b-joinend-other-first-1', [[OTHER, envelope(undefined, write)]])) {
        if (write === earlierAskSteerText && route === 'from the file') {
          expect([consents, approvals, drawnReadings], `${form}, ${route}`).toEqual([[], [], NONE]);
          continue;
        }
        expect(consents, `${form}, ${route}`).toEqual([MARKER('1')]);
        const joined = approvals.filter((row) => row.turnId === approvals.at(-1)!.turnId);
        expect(joined.map((row) => [row.consent!.subject, row.text]), `${form}, ${route}`).toEqual([[MARKER('1'), GRANT]]);
        expect(drawnReadings, `${form}, ${route}`).toEqual([`Auto mode blocked: \`${MARKER('1')}\` · approved (read)`]);
      }
    }
  });

  // The cascade merge of U4b into U1c: one message the person sent, probe B's `u1c-b-1` (a grant written at the next step,
  // started at 206) with the grant swapped for the message under test. Rule R (2026-11-16): beside an earlier build's
  // envelope, whose lines cannot be told from ones a model forged, the grant is none on both routes (an accepted cost)
  it('(c2) one message of an answer and a grant: in this build’s form the grant is the person’s, its approval row alone, the blocked row approved; in an earlier build’s form none on either route (rule R)', async () => {
    for (const [form, write] of FORMS) {
      for (const [route, { consents, approvals, readings: drawnReadings }] of await both('u1c-b-1', [[GRANT, `${envelope(undefined, write)}\n${GRANT}`]])) {
        if (write === earlierAskSteerText) {
          expect([consents, approvals, drawnReadings], `${form}, ${route}`).toEqual([[], [], NONE]);
          continue;
        }
        expect(consents, `${form}, ${route}`).toEqual([MARKER('1')]);
        expect(approvals.map((row) => [row.consent!.subject, row.text]), `${form}, ${route}`).toEqual([[MARKER('1'), GRANT]]);
        expect(drawnReadings, `${form}, ${route}`).toEqual([`Auto mode blocked: \`${MARKER('1')}\` · approved (read)`]);
      }
    }
  });

  // The person typed the exact sentence as a text answer: it is their answer to the model's question, carried on a line of
  // MAWS's envelope (a JSON string) and in its block, never their own line; so by Decision Log 52 it is no grant, and the
  // blocked row keeps its button (it fails closed)
  it('(c4) an envelope whose typed text answer is the exact sentence, alone and joined with other words: no consent, no approval row, the blocked row not approved, in either form', async () => {
    expect(typed(askSteerText).split('\n')[1]).toBe(`1. ${JSON.stringify(GRANT)}`);
    for (const [form, write] of FORMS) {
      for (const name of ['u1c-b-1', 'u1c-b-joinend-other-first-1']) {
        for (const [route, { consents, approvals, readings: drawnReadings }] of await both(name, [[GRANT, typed(write)]])) {
          expect(consents, `${form}, ${name}, ${route}`).toEqual([]);
          expect(approvals, `${form}, ${name}, ${route}`).toEqual([]);
          expect(drawnReadings, `${form}, ${name}, ${route}`).toEqual(NONE);
        }
      }
    }
  });

  it('(d) two real grant lines joined: two grants, an approval row each, both blocked rows approved', async () => {
    for (const [route, { consents, approvals, readings: drawnReadings }] of await both('u1c-b-twoend-1', [])) {
      expect(consents.sort(), route).toEqual([MARKER('1a'), MARKER('1b')]);
      expect([...new Set(approvals.map((row) => row.consent!.subject))].sort(), route).toEqual([MARKER('1a'), MARKER('1b')]);
      expect(drawnReadings, route).toEqual(['1a', '1b'].map((marker) => `Auto mode blocked: \`${MARKER(marker)}\` · approved (read)`));
    }
  });
});

// M3 (Design 6; Interfaces §E; Decision Log 8): where the row's line names the grant's subject whole, a rule of strings.
describe('whether the line names the subject whole (lineNamesWhole)', () => {
  const shell = (command: string): Cell => ({ toolName: 'Bash', detail: { kind: 'shell', command } }) as unknown as Cell;
  const command = (subject: string) => ({ kind: 'command' as const, subject });

  it('not for a line break, a carriage return or a backtick, a drawn command that differs from the grant’s, a call, or a drawing that is no shell’s', () => {
    for (const subject of ['make build\nmake test', 'make build\r', 'echo `date`']) expect(lineNamesWhole(shell(subject), command(subject)), JSON.stringify(subject)).toBe(false);
    expect(lineNamesWhole(shell('rm -rf build '), command('rm -rf build\u00a0')), 'a mod’s rewrite').toBe(false);
    expect(lineNamesWhole(shell('make build'), { kind: 'call', subject: 'make build' })).toBe(false);
    expect(lineNamesWhole({ toolName: 'Write', detail: { kind: 'edit', filePath: '/tmp/x' } } as unknown as Cell, command('/tmp/x'))).toBe(false);
  });
});
