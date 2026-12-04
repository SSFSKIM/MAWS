// Which drawn answer carries Copy, "Fork from here" and its time, what its Fork passes, and what its Copy takes (UX wave
// U3b, M3; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 12 to 14, Interfaces §C,
// Acceptance 7; ruled R17 and the pre-flight's point (a)). Placement is read from hand-made drawn lists; Copy from the
// store's turn, whatever is drawn.
import { liveEventIdOf } from '@shared/graph/event-id';
import type { MessageUuid } from '@shared/graph/ids';
import { describe, expect, it } from 'vitest';
import { loadJournal } from '../../../../../test/support/fixtures';
import { journalToEvents } from '../dev/journal';
import { aboveLastCompaction, answerActionsOf, answerMarkdownOf, compactionLaunchesOf, compactionsCrossed, discardedBranchOf, editCrossing } from './answer-actions';
import { rowsOf } from './derive';
import { rowId as rowIdOf, turnId as turnIdOf } from './keys';
import { applyEvents, createState, withUi } from './reduce';
import type { Row, RowId, TurnId } from './rows';
import { builder, uuid } from './test-events';
import { commandLineOf } from './user-text';

const AT = '2026-11-15T10:00:00.000Z';
const turn = (name: string | null) => (name === null ? null : (`turn:${name}` as TurnId));
const base = (id: string, of: string | null) => ({ id: id as RowId, turnId: turn(of), at: AT });

/** The owner's prompt opening turn `of`, its message id `m:<of>` unless given. */
const prompt = (of: string, extra: Partial<Extract<Row, { kind: 'user' }>> = {}): Row => ({
  ...base(`user:${of}`, of), kind: 'user', messageUuid: uuid(`m:${of}`), text: `Look at part ${of}.`, attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false, ...extra,
});
const command = (of: string, line: string): Row => prompt(of, { text: line });
const answer = (id: string, of: string | null, extra: Partial<Extract<Row, { kind: 'assistant_text' }>> = {}): Row => ({
  ...base(id, of), kind: 'assistant_text', messageUuid: uuid(`a:${id}`), blockIndex: 0, markdown: `The answer ${id}.`, live: false, phase: 'answer', model: null, ...extra,
});
const commentary = (id: string, of: string): Row => answer(id, of, { phase: 'commentary' });
const output = (id: string, of: string | null): Row => ({ ...base(id, of), kind: 'local_command', messageUuid: uuid(`o:${id}`), text: 'Total cost: $0.01', ...(of === null && { lone: true as const }) });
const divider = (of: string, state: 'working' | 'completed' = 'completed', origin: 'human' | 'engine' = 'human'): Row =>
  ({ ...base(`divider:${of}`, of), kind: 'divider', state, origin, startedAt: AT, endedAt: state === 'working' ? null : AT, toolCalls: 1, denied: 0, autoDenied: 0, firstDeniedCell: null, expanded: false, summary: {}, caption: '', parts: [], counts: { added: 0, removed: 0 } }) as unknown as Row;
const thinking = (of: string): Row => ({ ...base(`thinking:${of}`, of), kind: 'thinking', messageUuid: null, text: 'Weighing it.', live: true, durationMs: null, recordedMs: null });
const compaction = (of: string | null): Row => ({ ...base(`boundary:${of ?? 'loose'}`, of), kind: 'boundary', boundaryKind: 'compaction', text: 'Conversation compacted', detail: null, hiddenRows: 0, revealed: false });
// U1c's approval row drawn beside a message (in flight, read at its head; not imported): no message id of its own, the
// person's consent, and the message it stands beside
const besideRow = (of: string, n: number, message: string): Row => ({ ...prompt(of, { messageUuid: null, editable: false, consent: { kind: 'call', subject: 'rm -rf build' } }), id: `grant:${message}:${n}` as RowId, beside: uuid(message) }) as unknown as Row;

/** Each entry as `[answer id, rewindTo, fork]`, in the list's order. */
const entries = (rows: Row[]) => [...answerActionsOf(rows)].map(([id, entry]) => [id, entry.rewindTo, entry.fork]);

describe('which answer carries the action row', () => {
  it('is the last drawn answer before each turn-opening prompt, and the list’s last answer, which forks the whole conversation', () => {
    const rows = [prompt('1'), divider('1'), commentary('c1', '1'), answer('a1', '1'), answer('b1', '1'), prompt('2'), answer('a2', '2')];
    expect(entries(rows)).toEqual([['b1', 'm:2', true], ['a2', null, true]]);
    expect(answerActionsOf(rows).get('b1' as RowId)?.turnId).toBe('turn:1');
  });

  it('is on no commentary, no live text and no cut reply; a cut reply leaves it on the answer before it', () => {
    expect(entries([prompt('1'), commentary('c1', '1'), prompt('2')])).toEqual([]);
    expect(entries([prompt('1'), answer('a1', '1', { live: true })])).toEqual([]);
    expect(entries([prompt('1'), answer('a1', '1'), answer('x1', '1', { cut: true }), prompt('2')])).toEqual([['a1', 'm:2', true]]);
  });

  it('is on none while a turn between the answer and the next prompt runs, the answer’s own turn included', () => {
    expect(entries([prompt('1'), answer('a1', '1'), divider('e2', 'working', 'engine'), thinking('e2')])).toEqual([]); // an engine’s turn runs below it
    expect(entries([prompt('1'), divider('1', 'working'), answer('a1', '1')])).toEqual([]); // its own turn still works
    expect(entries([prompt('1'), answer('a1', '1'), prompt('2'), divider('2', 'working'), thinking('2')])).toEqual([['a1', 'm:2', true]]); // the running turn is the next prompt’s
  });

  it('moves to an engine’s turn’s answer between two prompts', () => {
    const rows = [prompt('1'), answer('a1', '1'), divider('e2', 'completed', 'engine'), answer('ae', 'e2'), prompt('3')];
    expect(entries(rows)).toEqual([['ae', 'm:3', true]]);
    expect(answerActionsOf(rows).get('ae' as RowId)?.turnId).toBe('turn:e2');
  });

  it('counts the consent line as a prompt, and no steer, waiting, unread or dropped message', () => {
    expect(entries([prompt('1'), answer('a1', '1'), prompt('2', { consent: { kind: 'command', subject: 'pnpm test' } })])).toEqual([['a1', 'm:2', true]]);
    expect(entries([prompt('1'), prompt('1s', { steer: true, turnId: turn('1') }), answer('a1', '1'), prompt('2')])).toEqual([['a1', 'm:2', true]]);
    expect(entries([prompt('1'), answer('a1', '1'), prompt('2', { dropped: true }), prompt('3', { unread: true }), prompt('4', { pending: 'next' }), prompt('h', { pending: 'held', turnId: null })])).toEqual([['a1', null, true]]);
  });

  it('draws no Fork where the next prompt has no message id', () => {
    expect(entries([prompt('1'), answer('a1', '1'), prompt('2', { messageUuid: null })])).toEqual([['a1', null, false]]);
  });
});

// Ruled R17: a typed command's bubble opens a turn and Fork passes its id; a command's output never does, told by the row
// and not by its place (on the live route an output can be drawn above its command's replay, and on the file’s routes
// it is a loose row after its command's turn).
describe('a typed command after the answer (R17)', () => {
  const table: { name: string; rows: Row[]; want: unknown[] }[] = [
    { name: 'answer, command bubble, output, prompt', rows: [prompt('1'), answer('a1', '1'), command('2', '/rename notes'), output('o2', '2'), prompt('3')], want: [['a1', 'm:2', true]] },
    { name: 'answer, output, command bubble, prompt', rows: [prompt('1'), answer('a1', '1'), output('o2', '2'), command('2', '/rename notes'), prompt('3')], want: [['a1', 'm:2', true]] },
    { name: 'answer, its command’s loose output after the turn, prompt', rows: [prompt('1'), answer('a1', '1'), command('2', '/cost'), output('o2', null), prompt('3'), answer('a3', '3')], want: [['a1', 'm:2', true], ['a3', null, true]] },
    { name: 'answer, an output alone, prompt', rows: [prompt('1'), answer('a1', '1'), output('o0', null), prompt('3')], want: [['a1', 'm:3', true]] },
    { name: 'answer, two commands in a row, prompt', rows: [prompt('1'), answer('a1', '1'), command('2', '/rename notes'), output('o2', '2'), command('3', '/cost'), output('o3', '3'), prompt('4'), answer('a4', '4')], want: [['a1', 'm:2', true], ['a4', null, true]] },
  ];
  for (const { name, rows, want } of table) it(name, () => expect(entries(rows)).toEqual(want));

  it('never passes a command’s output as the message to fork from, over the whole table', () => {
    for (const { rows } of table) {
      const outputs = new Set(rows.flatMap((row) => (row.kind === 'local_command' ? [row.messageUuid] : [])));
      for (const entry of answerActionsOf(rows).values()) expect(outputs.has(entry.rewindTo), String(entry.rewindTo)).toBe(false);
    }
  });
});

describe('rows beside a message (the pre-flight’s point (a))', () => {
  it('a row beside its message opens no turn, wherever it is drawn', () => {
    expect(entries([prompt('1'), answer('a1', '1'), besideRow('2', 0, 'm:2'), prompt('2'), answer('a2', '2')])).toEqual([['a1', 'm:2', true], ['a2', null, true]]);
    expect(entries([prompt('1'), answer('a1', '1'), prompt('2'), besideRow('2', 0, 'm:2'), besideRow('2', 1, 'm:2'), answer('a2', '2')])).toEqual([['a1', 'm:2', true], ['a2', null, true]]);
  });
});

// Engine facts, 20 (ruled R17): the engine refuses a rewind to anything before a compaction, and accepts the first row
// after it (a typed /compact's own command row, or the next prompt). The prompt that set off an automatic compaction is
// written before it (ruled, M3-4).
describe('above the list’s last compaction boundary', () => {
  it('two answers above a boundary and one below: no Fork for the upper one, the one directly above forks against the first prompt after the boundary, the one below is unchanged', () => {
    const rows = [prompt('1'), answer('u', '1'), prompt('2'), answer('d', '2'), compaction(null), prompt('3'), answer('l', '3')];
    expect(entries(rows)).toEqual([['u', 'm:2', false], ['d', 'm:3', true], ['l', null, true]]);
  });

  it('a typed /compact after an answer: the answer above it forks against the /compact bubble, an answer above that has no Fork', () => {
    const live = [prompt('0'), answer('u', '0'), prompt('1'), answer('a1', '1'), command('2', '/compact'), compaction('2'), output('o2', '2'), prompt('3'), answer('a3', '3')];
    expect(entries(live)).toEqual([['u', 'm:1', false], ['a1', 'm:2', true], ['a3', null, true]]);
    // the file’s routes draw the boundary first, then the command's rows
    const file = [prompt('0'), answer('u', '0'), prompt('1'), answer('a1', '1'), compaction(null), command('2', '/compact'), output('o2', null), prompt('3'), answer('a3', '3')];
    expect(entries(file)).toEqual([['u', 'm:1', false], ['a1', 'm:2', true], ['a3', null, true]]);
  });

  it('an automatic compaction inside the next prompt’s turn: the answer before the prompt that set it off draws no Fork (ruled, M3-4)', () => {
    const rows = [prompt('1'), answer('a1', '1'), prompt('2'), divider('2'), compaction('2'), answer('a2', '2'), prompt('3'), answer('a3', '3')];
    expect(entries(rows)).toEqual([['a1', 'm:2', false], ['a2', 'm:3', true], ['a3', null, true]]);
  });

  it('only the list’s last boundary counts', () => {
    const rows = [prompt('1'), answer('a1', '1'), compaction(null), prompt('2'), answer('a2', '2'), compaction(null), prompt('3'), answer('a3', '3')];
    expect(entries(rows)).toEqual([['a1', 'm:2', false], ['a2', 'm:3', true], ['a3', null, true]]);
  });
});

describe('aboveLastCompaction', () => {
  it('holds for each row drawn above the list’s last compaction boundary, and for none at or below it or with no boundary', () => {
    const rows = [prompt('1'), answer('a1', '1'), compaction(null), prompt('2'), compaction(null), prompt('3')];
    expect(rows.map((_, i) => aboveLastCompaction(rows, i))).toEqual([true, true, true, true, false, false]);
    const none = [prompt('1'), answer('a1', '1')];
    expect(none.map((_, i) => aboveLastCompaction(none, i))).toEqual([false, false]);
  });

  it('leaves out the /compact bubble whose own turn drew the boundary, which the engine writes after it, and no other prompt', () => {
    const rows = [command('1', '/compact'), prompt('2'), command('3', '/compact'), compaction('3'), output('o3', '3')];
    expect(rows.map((_, i) => aboveLastCompaction(rows, i))).toEqual([true, true, false, false, false]);
    const auto = [prompt('1'), prompt('2'), divider('2'), compaction('2')]; // an automatic compaction: its turn’s prompt was written before it
    expect(auto.map((_, i) => aboveLastCompaction(auto, i))).toEqual([true, true, true, false]);
  });
});

// The branch panel's finding 1 (ruled 2026-11-15 (UTC)): a row on a rewound (discarded) branch gets no action row, and
// every target an action names is resolved on the live branch only, the discarded rows skipped as if absent, whether
// the rewind is revealed or not. pass2/rewind, recorded: APPLE answered OK, BANANA answered OK, a rewind to BANANA's
// prompt, then a new prompt answered APPLE.
describe('a rewound branch (the branch panel’s finding 1)', () => {
  function recordedRewind() {
    const state = applyEvents(createState(null, null), journalToEvents(loadJournal('pass2', 'rewind')));
    const rewind = rowsOf(state).find((row) => row.kind === 'boundary' && row.boundaryKind === 'rewind')!;
    const revealed = withUi(state, { ...state.ui, revealedBoundaries: new Set([rewind.id]), version: state.ui.version + 1, global: state.ui.global + 1 });
    return { state, hidden: rowsOf(state), revealed: rowsOf(revealed), discarded: state.hidden?.turns ?? [] };
  }
  /** Each entry as `[the prompt its answer replies to, rewindTo's prompt, fork]`, prompts named by their words. */
  const named = (rows: Row[], discarded: readonly TurnId[]) => {
    const words = new Map(rows.flatMap((row) => (row.kind === 'user' && row.messageUuid !== null ? [[row.messageUuid as string, row.text.split(' ').slice(0, 3).join(' ')]] : [])));
    const opener = new Map(rows.flatMap((row) => (row.kind === 'user' && row.turnId !== null ? [[row.turnId, words.get(row.messageUuid as string)]] : [])));
    return [...answerActionsOf(rows, discarded).values()].map((entry) => [opener.get(entry.turnId), entry.rewindTo === null ? null : words.get(entry.rewindTo), entry.fork]);
  };

  it('the recording holds the discarded turn, drawn only when the rewind is revealed', () => {
    const { hidden, revealed, discarded } = recordedRewind();
    expect(discarded).toHaveLength(1);
    expect(hidden.some((row) => row.turnId === discarded[0])).toBe(false);
    expect(revealed.filter((row) => row.turnId === discarded[0]).map((row) => row.kind)).toEqual(expect.arrayContaining(['user', 'assistant_text']));
  });

  it('read with the rewind hidden and revealed, the live rows get the same targets, and the discarded answer gets none', () => {
    const { hidden, revealed, discarded } = recordedRewind();
    const live = [['Remember the word', 'List every word', true], ['List every word', null, true]];
    expect(named(hidden, discarded)).toEqual(live);
    expect(named(revealed, discarded)).toEqual(live);
    const discardedAnswers = revealed.filter((row) => row.kind === 'assistant_text' && row.turnId === discarded[0]);
    expect(discardedAnswers).toHaveLength(1);
    expect(answerActionsOf(revealed, discarded).has(discardedAnswers[0]!.id)).toBe(false);
  });

  it('never names a discarded prompt as the message to fork from', () => {
    const { revealed, discarded } = recordedRewind();
    const gone = new Set(revealed.flatMap((row) => (row.kind === 'user' && row.turnId !== null && discarded.includes(row.turnId) ? [row.messageUuid] : [])));
    expect(gone.size).toBe(1);
    for (const entry of answerActionsOf(revealed, discarded).values()) expect(gone.has(entry.rewindTo)).toBe(false);
  });
});

describe('what Copy takes', () => {
  function session() {
    const b = builder();
    b.turn('u1', 'Check the gauges.');
    b.text('m1', 0, 'Looking at the log first.');
    b.toolUse('t1', 'Read', { file_path: '/work/gauges.csv' }, 'm1', 1);
    b.result('t1', 'station,offset');
    b.text('m2', 0, 'All five stations are inside the limit.');
    b.text('m2', 1, 'Old quarry moved the most.');
    b.end(['u1']);
    return applyEvents(createState(null, null), b.events);
  }

  it('is the markdown of every answer block of the turn, joined as a copy joins rows; never its commentary', () => {
    expect(answerMarkdownOf(session(), turnIdOf.ofMessage(uuid('u1')))).toBe('All five stations are inside the limit.\n\nOld quarry moved the most.');
  });

  it('reads the turn whole whether or not it is folded', () => {
    const state = session();
    const folded = { ...state, ui: { ...state.ui, collapsedTurns: new Set([turnIdOf.ofMessage(uuid('u1'))]) } };
    expect(answerMarkdownOf(folded, turnIdOf.ofMessage(uuid('u1')))).toBe('All five stations are inside the limit.\n\nOld quarry moved the most.');
  });

  it('is empty for a turn the store does not hold', () => {
    expect(answerMarkdownOf(session(), turnIdOf.ofMessage('missing' as MessageUuid))).toBe('');
  });
});

// UX wave U3b, landing 2 (decision 35, Interfaces §P, Acceptance 28; ticket 698): a rewind in place onto a message above a
// compaction works only in the engine process that made every boundary it crosses (Engine facts, 22 and 23). Which
// boundaries a rewind crosses, which launch made each (read from the boundary's id in the engine host's form), and
// whether Edit may be drawn against the running launch.
describe('Edit above a compaction', () => {
  /** A compaction boundary the engine host's normaliser produced in launch `launch`, as its row id carries it. */
  const madeBy = (of: string | null, launch: string, seq: number): Row => ({ ...compaction(of), id: `boundary:app-1:${launch}:${seq}:0` as RowId }) as Row;
  const ids = (rows: Row[], i: number) => compactionsCrossed(rows, i).map(String);

  it('a rewind crosses every boundary drawn after the row, but a /compact bubble’s own', () => {
    const rows = [prompt('1'), madeBy(null, 'L1', 10), prompt('2'), command('3', '/compact'), madeBy('3', 'L2', 20), output('o3', '3'), prompt('4')];
    expect(rows.map((_, i) => ids(rows, i))).toEqual([
      ['boundary:app-1:L1:10:0', 'boundary:app-1:L2:20:0'],
      ['boundary:app-1:L2:20:0'],
      ['boundary:app-1:L2:20:0'],
      [], // the /compact bubble: its own boundary is written before it
      [],
      [],
      [],
    ]);
    // on the file's routes the boundary is drawn before the command's rows: nothing to drop
    const file = [prompt('1'), compaction(null), command('2', '/compact'), output('o2', null), prompt('3')];
    expect(file.map((_, i) => compactionsCrossed(file, i).length)).toEqual([1, 0, 0, 0, 0]);
  });

  it('is one reading with aboveLastCompaction: it holds exactly where a rewind crosses one', () => {
    for (const rows of [
      [prompt('1'), answer('a1', '1'), compaction(null), prompt('2'), compaction(null), prompt('3')],
      [command('1', '/compact'), prompt('2'), command('3', '/compact'), compaction('3'), output('o3', '3')],
      [prompt('1'), prompt('2'), divider('2'), compaction('2')],
      [prompt('1'), command('2', '/compact'), compaction('2'), output('o2', '2'), prompt('3'), compaction(null), prompt('4')],
    ])
      expect(rows.map((_, i) => aboveLastCompaction(rows, i))).toEqual(rows.map((_, i) => compactionsCrossed(rows, i).length > 0));
  });

  /** Each message's entry as `[its turn, the launches of the boundaries its rewind crosses]`, in the list's order. */
  const launches = (rows: Row[], discarded: readonly TurnId[] = []) => [...compactionLaunchesOf(rows, discarded)].map(([id, made]) => [String(id).replace('user:', ''), made]);

  it('names, for each message above a compaction, the launch that made each boundary it crosses; null where the id is a transcript file’s', () => {
    const rows = [prompt('1'), answer('a1', '1'), madeBy(null, 'L1', 10), prompt('2'), answer('a2', '2'), compaction(null), prompt('3'), answer('a3', '3')];
    expect(launches(rows)).toEqual([['1', ['L1', null]], ['2', [null]]]);
    expect(launches([prompt('1'), answer('a1', '1')])).toEqual([]); // no boundary: no entry
  });

  it('gives a /compact bubble no entry for its own boundary, and an automatic compaction’s prompt one', () => {
    expect(launches([prompt('1'), command('2', '/compact'), madeBy('2', 'L1', 10), output('o2', '2'), prompt('3')])).toEqual([['1', ['L1']]]);
    expect(launches([prompt('1'), prompt('2'), divider('2'), madeBy('2', 'L1', 10), answer('a2', '2')])).toEqual([['1', ['L1']], ['2', ['L1']]]);
  });

  it('reads the live branch only: a boundary of a rewound branch is crossed by no message', () => {
    const rows = [prompt('1'), prompt('2'), madeBy('2', 'L1', 10), prompt('3')];
    expect(launches(rows, [turn('2')!])).toEqual([]);
  });

  it('draws Edit only while the running launch made every boundary the rewind crosses', () => {
    expect(editCrossing(['L1'], 'L1')).toBe(true);
    expect(editCrossing(['L1', 'L1'], 'L1')).toBe(true); // several compactions in one process (probe 7b)
    expect(editCrossing(['L1'], 'L2')).toBe(false); // a later process: the engine refuses (Engine facts, 23)
    expect(editCrossing(['L0', 'L1'], 'L1')).toBe(false); // the running process never held a message above an earlier one's boundary
    expect(editCrossing([null], 'L1')).toBe(false); // a boundary read from the transcript file: the window cannot tell
    expect(editCrossing(['L1'], null)).toBe(false); // no running process, or no status in this window
  });

  it('two boundaries of two launches: Edit between them and not above the first, while the second’s launch runs', () => {
    const rows = [prompt('1'), madeBy(null, 'L0', 10), prompt('2'), madeBy(null, 'L1', 4), prompt('3')];
    const crossed = compactionLaunchesOf(rows);
    expect([...crossed].map(([id, made]) => [String(id), editCrossing(made, 'L1')])).toEqual([['user:1', false], ['user:2', true]]);
    expect(crossed.has('user:3' as RowId)).toBe(false); // below the last boundary: today's Edit
  });
});

// M7a's review, finding 1: a compaction that landed between two turns of a branch a rewind later hid is a loose event,
// placed after the turn before it, and drawn with no turn of its own when the reader reveals the branch. Revealing it
// moves neither an Edit nor a Fork on the live branch: the engine's conversation after the rewind holds no such boundary.
describe('a compaction between the turns of a rewound branch', () => {
  function rewoundOverCompaction() {
    const b = builder();
    for (const [u, words] of [['u0', 'Count the gauges.'], ['u1', 'Survey the north field.'], ['u2', 'Recheck the low gauges.']] as const) {
      b.turn(u, words);
      b.text(`m-${u}`, 0, `Done with ${u}.`);
      b.end([u]);
    }
    b.emit('boundary.compaction', { trigger: 'manual', preTokens: 18_000, postTokens: 3_000, logicalParentUuid: null, historical: false }, { id: 'app-1:L0:30:0' });
    b.emit('boundary.rewind', { targetMessageUuid: uuid('u2'), precedingAssistantUuid: null, prefillText: 'Recheck the low gauges.' }, { id: 'app-1:L1:4:0' });
    b.turn('u3', 'Order parts for the rest.');
    b.text('m-u3', 0, 'Ordered five.');
    b.end(['u3']);
    const state = applyEvents(createState(null, null), b.events);
    const rewind = rowIdOf.boundary('app-1:L1:4:0' as never);
    const revealed = withUi(state, { ...state.ui, revealedBoundaries: new Set([rewind]), version: state.ui.version + 1, global: state.ui.global + 1 });
    return { state, hidden: rowsOf(state), revealed: rowsOf(revealed) };
  }

  it('the recording’s shape: the boundary is drawn, with no turn, only while the branch is revealed', () => {
    const { state, hidden, revealed } = rewoundOverCompaction();
    const isCompaction = (row: Row) => row.kind === 'boundary' && row.boundaryKind === 'compaction';
    expect(state.hidden?.turns).toEqual([turnIdOf.ofMessage(uuid('u2'))]);
    expect(hidden.some(isCompaction)).toBe(false);
    expect(revealed.find(isCompaction)?.turnId).toBeNull();
    expect(discardedBranchOf(state).boundaries).toEqual(new Set([rowIdOf.boundary('app-1:L0:30:0' as never)]));
  });

  it('gives no live message a crossing, and no live answer another Fork, revealed or not', () => {
    const { state, hidden, revealed } = rewoundOverCompaction();
    const discarded = discardedBranchOf(state);
    expect([...answerActionsOf(revealed, discarded).values()].map((entry) => entry.fork)).toEqual([true, true, true]); // Fork: the same hole, the same reading
    expect([...answerActionsOf(revealed, discarded).values()]).toEqual([...answerActionsOf(hidden, discarded).values()]);
    expect(compactionLaunchesOf(revealed, discarded)).toEqual(compactionLaunchesOf(hidden, discarded));
    expect([...compactionLaunchesOf(revealed, discarded)]).toEqual([]);
  });
});

// The landing 2 panel (scalpel-4#8): Edit's rule ran a scan of every boundary for each prompt on every change of the
// composed rows (15 ms at 2,000 prompts and 30 boundaries, 122 ms at 5,000 and 100). It is one pass over the sorted
// boundaries now, and Fork's check is constant-time again once the list's boundaries are read. The rule as landing 2
// first wrote it is kept here as the reference the new reading must equal, on lists drawn at random.
describe('the crossing rule’s cost (the landing 2 panel)', () => {
  const reference = {
    crossed(rows: readonly Row[], index: number): RowId[] {
      const row = rows[index]!;
      const ownCompact = row.kind === 'user' && row.turnId !== null && commandLineOf(row.text)?.command === 'compact';
      return rows.flatMap((other, at) => (other.kind === 'boundary' && other.boundaryKind === 'compaction' && at > index && !(ownCompact && other.turnId === row.turnId) ? [other.id] : []));
    },
    launches(allRows: readonly Row[], discarded: { turns: readonly TurnId[]; boundaries: ReadonlySet<RowId> }): Map<RowId, readonly (string | null)[]> {
      const gone = new Set(discarded.turns);
      const rows = allRows.filter((row) => (row.turnId === null ? !discarded.boundaries.has(row.id) : !gone.has(row.turnId)));
      const out = new Map<RowId, readonly (string | null)[]>();
      rows.forEach((row, i) => {
        if (row.kind !== 'user') return;
        const crossed = reference.crossed(rows, i);
        if (crossed.length > 0) out.set(row.id, crossed.map((id) => liveEventIdOf(id.slice('boundary:'.length))?.launchId ?? null));
      });
      return out;
    },
  };

  /** A seeded generator, so a failing list can be drawn again. */
  function random(seed: number) {
    let state = seed >>> 0;
    const next = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return { below: (n: number) => Math.floor(next() * n), chance: (p: number) => next() < p };
  }

  /**
   * A drawn list: prompts and typed `/compact` bubbles opening turns, answers and outputs, and compaction boundaries of
   * the turn they land in, of no turn, or (rarely, as no route draws today) of an earlier turn; made by one of three
   * launches or read from a file. Some of its turns, and some turnless boundaries, are a rewound branch.
   */
  function drawn(seed: number, length: number) {
    const r = random(seed);
    const rows: Row[] = [];
    let turns = 0;
    let boundaries = 0;
    for (let i = 0; i < length; i++) {
      const roll = r.below(10);
      const current = turns === 0 ? null : String(r.chance(0.9) ? turns : 1 + r.below(turns));
      if (turns === 0 || roll < 3) rows.push(r.chance(0.3) ? command(String(++turns), r.chance(0.8) ? '/compact' : '/cost') : prompt(String(++turns)));
      else if (roll < 6) rows.push(r.chance(0.5) ? answer(`a${i}`, String(turns)) : output(`o${i}`, r.chance(0.8) ? String(turns) : null));
      else {
        const of = r.chance(0.6) ? current : null;
        const id = r.chance(0.8) ? `boundary:app-1:L${r.below(3)}:${++boundaries}:0` : `boundary:file-${++boundaries}`;
        rows.push({ ...compaction(of), id: id as RowId } as Row);
      }
    }
    const discardedTurns = Array.from({ length: turns }, (_, n) => String(n + 1)).filter(() => r.chance(0.15)).map((name) => turn(name)!);
    const loose = rows.filter((row) => row.kind === 'boundary' && row.turnId === null && r.chance(0.3)).map((row) => row.id);
    return { rows, discarded: { turns: discardedTurns, boundaries: new Set(loose) } };
  }

  it('reads every list as the rule did: which boundaries a rewind crosses, Fork’s check, and each message’s launches', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { rows, discarded } = drawn(seed, 5 + (seed % 60));
      for (let i = 0; i < rows.length; i++) {
        expect(compactionsCrossed(rows, i), `seed ${seed}, row ${i}`).toEqual(reference.crossed(rows, i));
        expect(aboveLastCompaction(rows, i), `seed ${seed}, row ${i}`).toBe(reference.crossed(rows, i).length > 0);
      }
      expect([...compactionLaunchesOf(rows, discarded)], `seed ${seed}`).toEqual([...reference.launches(rows, discarded)]);
      expect([...compactionLaunchesOf(rows)], `seed ${seed}`).toEqual([...reference.launches(rows, { turns: [], boundaries: new Set() })]);
    }
  });

  /** A long session: `prompts` prompts with answers, `boundaries` compactions spread among them, each of its own launch. */
  function session(prompts: number, boundaries: number): Row[] {
    const rows: Row[] = [];
    const every = Math.floor(prompts / boundaries);
    for (let n = 1; n <= prompts; n++) {
      rows.push(prompt(String(n)), answer(`a${n}`, String(n)));
      if (n % every === 0) rows.push({ ...compaction(String(n)), id: `boundary:app-1:L${n}:1:0` as RowId } as Row);
    }
    return rows;
  }
  /** The list behind a proxy that counts each read of a boundary row. */
  function counted(rows: Row[]) {
    let visits = 0;
    const proxy = new Proxy(rows, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        if (typeof key === 'string' && /^\d+$/.test(key) && (value as Row).kind === 'boundary') visits++;
        return value;
      },
    });
    return { rows: proxy, visits: () => visits, reset: () => (visits = 0) };
  }

  it('visits each boundary a bounded number of times for Edit’s rule, however many prompts lie above it', () => {
    const small = counted(session(500, 25));
    compactionLaunchesOf(small.rows);
    const large = counted(session(2_000, 100));
    compactionLaunchesOf(large.rows);
    expect(small.visits()).toBeLessThanOrEqual(3 * 25);
    expect(large.visits()).toBeLessThanOrEqual(3 * 100); // a few reads per boundary at any length: linear
  });

  it('answers Fork’s check for every row without visiting the boundaries again once the list is read', () => {
    const list = counted(session(2_000, 100));
    aboveLastCompaction(list.rows, 0); // reads the list's boundaries once
    list.reset();
    for (let i = 0; i < list.rows.length; i++) aboveLastCompaction(list.rows, i);
    expect(list.visits()).toBeLessThanOrEqual(100); // a row read at most once each, the asked row itself when it is a boundary
  });
});
