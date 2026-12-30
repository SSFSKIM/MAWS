// The light form's proof (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, acceptance 3): the app's own
// readers, given an opening, make of it what they make of the whole launch, at every point and after every later event.
// They are compared whole, state against state, so nothing here says which facts matter: two states may differ only in a
// text that one holds the head of. Over launches made up from a seed: few here, looked at every few rows;
// `LIGHT_LAUNCHES=2000` runs more by hand, and looks after every row.
import { basisOf } from '@shared/graph/opening-basis';
import { serialize } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { ev } from '../../../test/support/events';
import { FIXTURE_PASSES, listJournals, loadJournal } from '../../../test/support/fixtures';
import { acrossTurns, everyKind, launchOf, numbers } from '../../../test/support/launches';
import { contentOf, openingOf } from '../../../test/support/launch-window';
import { EVENT_KINDS, SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import { marksApart, EARLIER_CONTENT_BYTES, FIRST_ANSWER_BYTES, SMALLEST_EVENT_BYTES, smallestOf, isLight, LARGE_HEAD, LIGHT_HEAD, OPENING_MAX_BYTES, spelled, unmarked, type OpeningEvent } from '@shared/graph/light-event';
import { applyTaskEvents, emptyGraph, type TaskGraph } from '../../renderer/src/tools/agents/model/task-graph';
import { artifactTitlesOf } from '../../renderer/src/transcript/model/cells';
import { rowsOf, turnRows, withAllExpanded } from '../../renderer/src/transcript/model/derive';
import type { Row } from '../../renderer/src/transcript/model/rows';
import { applyEvents, createState, replaceEvents, runningTurn, type TranscriptState } from '../../renderer/src/transcript/model/reduce';
import { LaunchPages } from '../../renderer/src/transcript/source/launch';
import { HistoryPager } from '../../renderer/src/transcript/source/older';
import { LaunchThings, thingsOf, type Indexed } from './launch-things';
import { LightLaunch, NEWEST_BYTES, type Opening } from './light-launch';
import { Normalizer } from '../../engine-host/normalizer';

interface Reading { state: TranscriptState; graph: TaskGraph }
const read = (events: readonly OpeningEvent[], before: Reading = { state: createState(null, null), graph: emptyGraph() }): Reading => ({
  state: applyEvents(before.state, events as SessionEvent[]),
  graph: applyTaskEvents(before.graph, events as SessionEvent[]),
});

// A reading as plain values, each event in it by its id: an event's own texts are what an opening leaves out
const isEvent = (value: object): value is SessionEvent => 'kind' in value && 'seq' in value && 'parentToolUseId' in value;
function plain(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (isEvent(value)) return `event ${value.id}`;
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, held], n) => [`${n} ${String(key)}`, plain(held)]));
  if (value instanceof Set) return [...value];
  // the input a call was streamed with is read while it streams; the call says it whole
  if ('blockType' in value && value.blockType === 'tool_use' && 'completed' in value && value.completed === true) return plain({ ...value, buffer: null, blockType: 'finished call' });
  return Array.isArray(value) ? value.map(plain) : Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'version').map(([key, held]) => [key, plain(held)])); // a turn's `version` counts batches
}

// Where the light reading differs, apart from a text it holds the head of: not a path, nor what a task is called
function differences(whole: unknown, light: unknown, at = ''): string[] {
  if (Object.is(whole, light)) return [];
  if (typeof whole === 'string' && typeof light === 'string' && !whole.startsWith('/') && !/^\.graph\.tasks\..*\.description$/.test(at) && light.length < whole.length && light.length >= LIGHT_HEAD / 2 && whole.startsWith(light.trimEnd())) return [];
  if (typeof whole !== 'object' || typeof light !== 'object' || whole === null || light === null) return [`${at}: ${JSON.stringify(whole)?.slice(0, 80)} / ${JSON.stringify(light)?.slice(0, 80)}`];
  const keys = new Set([...Object.keys(whole), ...Object.keys(light)]);
  return [...keys].flatMap((key) => differences((whole as Record<string, unknown>)[key], (light as Record<string, unknown>)[key], `${at}.${key}`));
}

const presentOf = ({ state, graph }: Reading) => {
  const held = Object.fromEntries(Object.entries(state).filter(([key]) => !['memo', 'lineage', 'ui', 'seen', 'cut'].includes(key))); // what the reader keeps for itself
  return plain({ held, running: runningTurn(state), graph: { ...graph } });
};
const sameReading = (whole: Reading, light: Reading, at: string) => {
  const found = differences(presentOf(whole), presentOf(light));
  if (found.length > 0) throw new Error(`${at}:\n${found.slice(0, 12).join('\n')}`);
};

function openings(events: readonly SessionEvent[], { every, follow, newest, compared = every }: { every: number; follow: number; newest: number; compared?: number }, name: string): void {
  const light = new LightLaunch(newest);
  let whole = read([]);
  const rows = rowsApart(events);
  const following: { from: number; reading: Reading }[] = [];
  rows.forEach((row, n) => {
    light.push(row);
    whole = read(row, whole);
    for (const each of following) {
      each.reading = read(row, each.reading);
      if (n % compared === 0 || n === rows.length - 1) sameReading(whole, each.reading, `${name}, opened at row ${each.from}, after row ${n}`);
    }
    if (n % every !== 0 && n !== rows.length - 1) return;
    const opened = read(light.opening().events);
    sameReading(whole, opened, `${name}, opened at row ${n}`);
    if (n % follow === 0) following.push({ from: n, reading: opened });
  });
}
const rowsApart = (events: readonly SessionEvent[]): SessionEvent[][] => {
  const rows: SessionEvent[][] = [];
  for (const event of events) {
    if (rows.at(-1)?.[0]!.seq === event.seq) rows.at(-1)!.push(event);
    else rows.push([event]);
  }
  return rows;
};

// What a row says of the work's standing, apart from its words and what is counted from them. A question's row is made
// of texts that are never cut, so it is compared whole.
const STANDING = ['id', 'turnId', 'kind', 'at', 'state', 'status', 'statuses', 'startedAt', 'endedAt', 'cause', 'origin', 'waiting', 'waits', 'exited', 'pending', 'unread', 'steer', 'dropped', 'answer', 'direction', 'flow', 'class', 'away', 'toolCalls', 'denied', 'autoDenied', 'hiddenRows', 'boundaryKind', 'severity', 'scope', 'from', 'to', 'agents', 'told'] as const;
const whoOf = ({ result, resultText, parties, recipient, sender }: Record<string, unknown>) => ({ result, resultText, parties, recipient, sender });
const standingOf = (state: TranscriptState): unknown[] =>
  rowsOf(withAllExpanded({ ...state, cut: null })) // every row, those a reader does not draw yet too
    .flatMap((row): object[] => (row.kind === 'group' ? row.cells : [row]))
    .map((row) => ('kind' in row && (row.kind === 'question' || row.kind === 'ask' || row.kind === 'sheet') ? row : Object.fromEntries(STANDING.flatMap((key) => (key in row ? [[key, (row as Record<string, unknown>)[key]]] : [])).concat('peer' in row ? [['who', whoOf(row.peer as Record<string, unknown>)]] : []))));

// The rows the reader draws of a launch it holds in part, and those of the whole launch they are to equal: the last ones,
// but for a prompt that waits for its turn and has no text yet, and for the time above the first
function drawnOf(state: TranscriptState, whole: TranscriptState): { rows: Row[]; of: Row[] } {
  const opened = (of: TranscriptState) => {
    const { ui, ...rest } = withAllExpanded(of);
    return rowsOf({ ...rest, ui: { ...ui, revealedBoundaries: new Set(), version: ui.version + 1 } }).filter((row) => row.kind !== 'time'); // a rewound branch as it stands, closed
  };
  const rows = opened(state);
  const drawn = new Set(rows.map((row) => row.id));
  const untold = new Set([...state.turns.values()].filter((turn) => turn.state === 'open' && !turn.accepted && turn.events.some((event) => state.cut?.unread.has(event.id))).flatMap((turn) => turnRows(whole, turn.id)!.map((row) => row.id)));
  const of = opened(whole).filter((row) => drawn.has(row.id) || !untold.has(row.id));
  return { rows, of: of.slice(of.length - rows.length) };
}
// Of a row whose drawn form is marked as part of the whole one, what the part tells of it
const knownOf = (drawn: readonly Row[]) => {
  const large = new Set(drawn.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : [])).flatMap((cell) => (cell.large === undefined ? [] : [cell.toolUseId])));
  const parts = new Map(drawn.flatMap((row) => (row.kind === 'group' && row.partial ? [[row.id, row.cells.length] as const] : [])));
  const ends = new Set(drawn.flatMap((row) => (row.kind === 'divider' && row.partial ? [row.id] : [])));
  const cellOf = (cell: object & { toolUseId: unknown; status: unknown }) => (large.has(cell.toolUseId as never) ? { call: cell.toolUseId, status: cell.status } : cell);
  return (row: Row): unknown => {
    if (row.kind === 'cell') return cellOf(row);
    if (row.kind === 'divider' && ends.has(row.id)) return { id: row.id, state: row.state, startedAt: row.startedAt, endedAt: row.endedAt, usage: row.summary.usage };
    if (row.kind === 'divider') return { ...row, outcome: { ...row.outcome, failed: row.outcome.failed.map((one) => (large.has(one.cell.replace('cell:', '') as never) ? { ...one, reason: null } : one)) } }; // why a large call failed is said once its result is read
    if (row.kind !== 'group') return row;
    const part = parts.get(row.id);
    const cells = row.cells.slice(part === undefined ? 0 : row.cells.length - part).map(cellOf);
    return part === undefined && cells.every((cell) => 'id' in cell) ? { ...row, cells } : { id: row.id, state: row.state, expanded: row.expanded, cells };
  };
};
const BY_HAND = process.env.LIGHT_LAUNCHES;
const LAUNCHES = Number(BY_HAND ?? 12);
const launches = Array.from({ length: LAUNCHES }, (_, n) => ({ name: `seed ${n + 1}`, events: launchOf(n + 1) }));

describe('an opening of a made-up launch', () => {
  it('reads as the whole launch does, at every point and after every later event', () => {
    for (const { name, events } of launches) openings(events, { every: BY_HAND === undefined ? 7 : 4, compared: BY_HAND === undefined ? 7 : 1, follow: 70, newest: 4096 }, name);
  }, 30_000);

  it('draws every row, in the whole launch’s order and standing; a turn with nothing light in it, as the whole launch does; and every row so once its content is held', () => {
    for (const { name, events } of launches) {
      const light = new LightLaunch(4096);
      light.push(events);
      const { events: opened } = light.opening();
      for (const event of opened) expect(() => SessionEventSchema.parse(isLight(event) ? unmarked(event) : event), `${name}: ${event.kind} crosses as an event`).not.toThrow();
      const whole = read(events).state;
      expect(standingOf(read(opened).state), name).toEqual(standingOf(whole));
      const called = (state: TranscriptState) => [...state.turns.values()].map((turn) => [...artifactTitlesOf(turn.events)]); // which a later turn's rows read
      expect(called(read(opened).state), name).toEqual(called(whole));

      const cut = new Set(opened.filter(isLight).map((event) => event.id));
      const held = new Set([...whole.turns].flatMap(([id, turn]) => ([...turn.events, ...[...turn.children.values()].flat()].some((event) => cut.has(event.id)) ? [] : [id])));
      const drawn = (state: TranscriptState) => rowsOf(withAllExpanded(state)).filter((row) => row.turnId !== null && held.has(row.turnId));
      expect(drawn({ ...read(opened).state, cut: null }), name).toEqual(drawn(whole));

      const content = new Map(events.map((event) => [event.id, event]));
      expect(rowsOf(withAllExpanded(read(opened.map((event) => content.get(event.id)!)).state)), name).toEqual(rowsOf(withAllExpanded(whole)));
    }
  });

  it('is refused by its reader past the size an opening may have, which nobody on its way looked at', () => {
    expect(() => spelled({ events: [], light: [], text: `[${' '.repeat(OPENING_MAX_BYTES / 3)}"${'한'.repeat(OPENING_MAX_BYTES / 4)}"]` })).toThrow();
  });

  it('is drawn from its last row still light on, as the whole launch is there, while its content comes in any order between live events; and as the whole launch once it is held', async () => {
    let partial = 0;
    let heads = 0;
    for (const [n, { name, events }] of launches.entries()) {
      const random = numbers(n + 1);
      const rows = rowsApart(events);
      const from = Math.floor(rows.length * (0.3 + 0.6 * random()));
      const pushed: SessionEvent[] = [];
      const push = (row: SessionEvent[]) => void pushed.push(...row);
      rows.slice(0, from).forEach(push);
      const pages = new LaunchPages(new HistoryPager(() => Promise.reject(new Error('no transcript')), (page) => page, () => {}), async (range) => contentOf(rowsApart(pushed), range), 3000);
      const opened = pages.opened({ opening: spelled(openingOf('l', rowsApart(pushed))), rows: [], of: basisOf('app', { launchId: 'l' }), revision: 1 })!;
      let state = applyEvents(createState(null, null), opened);
      pages.onContent((content) => (state = replaceEvents(state, content)));
      const same = (at: string) => {
        const { rows: drawn, of } = drawnOf(state, applyEvents(createState(null, null), pushed));
        partial += drawn.filter((row) => 'partial' in row && row.partial !== undefined).length;
        heads += drawn.filter((row) => row.kind === 'cell' && row.large !== undefined).length;
        expect(drawn.map(knownOf(drawn)), `${name}, ${at}`).toEqual(of.map(knownOf(drawn)));
      };
      same(`opened at row ${from}`);
      const reads: Promise<unknown>[] = [];
      for (let at = from; at < rows.length || pages.state.getState().unread; ) {
        const act = random();
        const { cut, order, turns } = state;
        if (at < rows.length && act < 0.7) {
          push(rows[at]!);
          state = applyEvents(state, rows[at]!);
          at += 1;
        } else if (act < 0.8) reads.push(Promise.resolve(pages.loadOlder()));
        else if (act < 0.87) reads.push(pages.whole((turns.get(order[Math.floor(random() * order.length)]!)?.events ?? []).map((event) => event.id)));
        else if (act < 0.94) pages.ahead(new Set([...(cut?.unread ?? [])].filter(() => random() < 0.3)));
        else await Promise.all(reads.splice(0));
        for (let turn = random() * 6; turn > 0; turn -= 1) await Promise.resolve();
        if (random() < 0.15) same(`with ${at} of ${rows.length} rows`);
      }
      await Promise.all(reads);
      expect(await pages.whole([...(state.cut?.heads ?? [])])).toBe('whole');
      const whole = read(events);
      expect(rowsOf(withAllExpanded(state)), `${name}, all read`).toEqual(rowsOf(withAllExpanded(whole.state)));
      sameReading(whole, { state, graph: whole.graph }, `${name}, all read`);
    }
    expect([partial, heads].every((count) => count > 0), 'some of them were drawn in part, and some by a head').toBe(true);
  }, 60_000);

  it('holds of the kinds of event all that the made-up launches are to have', () => {
    const kinds = new Set(launches.flatMap(({ events }) => events.map((event) => event.kind)));
    for (const kind of ['question.answered', 'maws.ask.answered', 'plan.resolved', 'permission.resolved', 'boundary.rewind', 'boundary.reset', 'boundary.retraction', 'tool.summary', 'plugin.ask', 'task.notification', 'subagent.message', 'peer.message', 'process.exited'] as const) expect(kinds, kind).toContain(kind);
  });
});

describe('the newest part of an opening', () => {
  const HALF = NEWEST_BYTES / 2;
  const text = (length: number) => 'word '.repeat(length / 5);
  const call = (toolUseId: string, command: string) => ev('tool.use', { toolUseId, input: { command } });
  const result = (toolUseId: string, content: string) => ev('tool.result', { toolUseId, content });
  const opened = (events: SessionEvent[]) => {
    const light = new LightLaunch();
    light.push(events);
    return light.opening();
  };
  const wholeOf = ({ events }: Opening) => events.filter((event) => !isLight(event)).map((event) => event.id);

  it('is whole up to its bytes, a call with its result, and tells where content to ask for ends', () => {
    const old = [call('a', text(600)), result('a', text(HALF)), call('b', text(600))];
    const newest = [result('b', text(HALF)), result('c', text(HALF / 2))];
    const opening = opened([...old, ...newest]);
    expect(wholeOf(opening), 'a’s result has no room, and b’s call came with its result').toEqual([old[2]!, ...newest].map((event) => event.id));
    expect(opening.lightThrough).toBe(old[1]!.seq);
    expect(opening.lastSeq).toBe(newest[1]!.seq);
  });

  it('a newest result carried by its large head does not put the first screen behind a content read', () => {
    const light = new LightLaunch();
    const huge = result('huge', text(1_500_000));
    light.push([huge]);
    expect(light.first().events[0]).toMatchObject({ content: (huge as { content: string }).content.slice(0, LARGE_HEAD) });
    expect(light.opening().lightThrough).toBeNull();
    expect(light.first().lightThrough).toBe(light.opening().lightThrough);
  });

  it('carries a result larger than itself by a longer head, and goes on past it; the host keeps none of them whole', () => {
    const before = result('a', text(600));
    const huge = [result('b', '가'.repeat(NEWEST_BYTES)), result('c', '나'.repeat(NEWEST_BYTES)), result('d', text(4 * NEWEST_BYTES))];
    const { events, lightThrough } = opened([before, ...huge]);
    expect(events[0]).toEqual(before);
    expect(events.slice(1).map((event) => (event as { content: string }).content.length)).toEqual([LARGE_HEAD, LARGE_HEAD, LARGE_HEAD]);
    expect(lightThrough, 'the row fetches the rest when it is opened').toBeNull();

    const light = new LightLaunch();
    for (let n = 0; n < 40; n += 1) light.push([call(`unanswered-${n}`, text(NEWEST_BYTES - 1000)), result(`r-${n}`, text(4 * NEWEST_BYTES))]);
    expect(serialize(light).length).toBeLessThan(16 * NEWEST_BYTES);
    const late = [result('unanswered-0', text(600)), result('unanswered-39', text(600))];
    light.push(late);
    expect(light.opening().events.slice(-2).map(isLight), 'the first one’s call is no longer kept, and a result does not go whole without it').toEqual([true, false]);
  });

  it('has before it, for a reader that asks with the opening, the newest whole rows its bytes hold, up to where the content ends', async () => {
    const old = Array.from({ length: 9 }, (_, n) => [call(`o${n}`, text(600)), result(`o${n}`, '글'.repeat(3000 + n))]).flat();
    // its lists are drawn by none, and a read carries them all the same
    old.splice(-1, 0, ev('session.commands', { commands: Array.from({ length: 200 }, (_, n) => ({ name: `command-${n}`, description: text(100), argumentHint: null, builtin: true })) }));
    const light = new LightLaunch();
    light.push([...old, result('n', text(2 * HALF - 1000))]);
    const { lightThrough } = light.opening();
    expect(lightThrough).toBe(old.at(-1)!.seq);
    const bytes = (events: SessionEvent[]) => events.reduce((sum, event) => sum + Buffer.byteLength(JSON.stringify(event)) + 1, 0);
    const room = bytes(old.slice(-3));
    expect(light.recent(room)).toEqual({ after: old.at(-3)!.seq! - 1, through: lightThrough });
    expect(light.recent(room - 1)).toEqual({ after: old.at(-2)!.seq! - 1, through: lightThrough });
    expect(light.recent(1024), 'not even the newest').toBeNull();
    expect(new LightLaunch().recent(room)).toBeNull();

    // a message too large for the newest part has no head a reader could draw: its content is wanted too, where a read can carry it
    const said = new LightLaunch();
    said.push([...old, ev('user.message', { content: text(3 * HALF) }), result('n', text(100))]);
    expect(said.opening().lightThrough, 'the rest is whole').toBeNull();
    const [asked] = said.opening().events.filter((event) => event.kind === 'user.message');
    expect(said.recent(4 * HALF)?.through).toBe(asked!.seq);
    expect(said.recent(2 * HALF)).toBeNull();
  });

  it('is not used up by tens of thousands of requests to the plugin surface, which leave nothing', () => {
    const work = result('a', text(HALF));
    const ask = (n: number) => ({ ...ev('notice.posted'), id: `ask-${n}`, kind: 'plugin.ask', requestId: `r-${n}`, ask: 'prompt_read', plugin: 'a', text: null, mode: null }) as unknown as SessionEvent;
    const asks = Array.from({ length: 40_000 }, (_, n) => ask(n));
    expect(opened([work, ...asks])).toMatchObject({ events: [work], lastSeq: asks.at(-1)!.seq, lightThrough: null });
  });
});

describe('an opening of the engine’s recorded sessions', () => {
  it('reads as the whole session does', () => {
    let interrupted = 0;
    for (const pass of FIXTURE_PASSES) for (const name of listJournals(pass)) {
      const normalizer = new Normalizer({ appSessionId: 'app' as never, launchId: 'launch', sessionId: null });
      const events = loadJournal(pass, name).flatMap((row) => normalizer.push(row));
      openings(events, { every: 400, follow: 100_000, newest: 0 }, `${pass}/${name}`);

      // what an interrupt had of a block is flushed before the interrupt is told, and its pieces are kept all the same
      const light = new LightLaunch(0);
      light.push(events);
      const held = new Set(light.opening().events.map((event) => event.id));
      const flushed = new Set(events.flatMap((event) => (event.kind === 'assistant.block.complete' && event.aborted ? [`${event.apiMessageId} ${event.blockIndex}`] : [])));
      const pieces = events.filter((event) => event.kind === 'assistant.block.delta' && flushed.has(`${event.apiMessageId} ${event.blockIndex}`));
      interrupted += pieces.length;
      expect(pieces.filter((event) => !held.has(event.id)), `${pass}/${name}`).toEqual([]);
    }
    expect(interrupted, 'the recordings hold one').toBeGreaterThan(5);
  });
});

describe('first answer', () => {
  it('marks a whole-field cut of every oversized opaque payload and still resolves an answered form', () => {
    const examples = new Map(everyKind().map((event) => [event.kind, event]));
    const large = Object.fromEntries(Array.from({ length: 12000 }, (_, i) => ['field' + i, 'value']));
    const opaque: Partial<Record<SessionEvent['kind'], string[]>> = {
      'session.init': ['mcpServers'], 'tool.use': ['input'], 'tool.result': ['structured'],
      'hook.callback_requested': ['input'], 'hook.callback_resolved': ['response'],
      'permission.requested': ['input', 'suggestions'], 'permission.resolved': ['updatedInput', 'updatedPermissions'],
      'question.answered': ['answers'], 'plan.requested': ['input'], 'dialog.requested': ['payload'], 'dialog.resolved': ['result'],
      'elicitation.requested': ['payload'], 'elicitation.resolved': ['content'], 'workflow.progress': ['progress'], 'usage.sample': ['modelUsage'],
    };
    for (const [kind, keys] of Object.entries(opaque)) for (const key of keys) {
      const array = ['mcpServers', 'suggestions', 'updatedPermissions'].includes(key);
      const e = SessionEventSchema.parse({ ...examples.get(kind as SessionEvent['kind']), [key]: array ? [large] : large });
      const small = smallestOf(e);
      expect(small, kind + '.' + key).not.toBeNull();
      expect(small).toMatchObject({ kind, [key]: array ? [] : {}, light: expect.arrayContaining([[key, expect.any(Number)]]) });
      expect(Buffer.byteLength(JSON.stringify(marksApart([small!])))).toBeLessThanOrEqual(SMALLEST_EVENT_BYTES);
      SessionEventSchema.parse(marksApart([small!]).events[0]);
      if (kind !== 'elicitation.resolved') continue;
      const launch = new LightLaunch();
      launch.push([ev('turn.started'), examples.get('elicitation.requested')!, e]);
      expect(read(launch.first().events).state.pending.size).toBe(0);
    }
  });

  it('has a valid smallest form for every real kind, including an oversized question, command and pane list', () => {
    const all = everyKind();
    expect(all.map((event) => event.kind).sort()).toEqual([...EVENT_KINDS].sort());
    const huge = '안녕'.repeat(200_000);
    for (const event of [...all, ev('tool.use', { toolName: 'AskUserQuestion', input: { questions: [{ question: huge }] } }),
      ev('question.requested', { questions: [{ question: huge, header: 'Which', options: [], multiSelect: false }] }),
      ev('user.message', { content: huge }), ev('assistant.block.delta', { textDelta: huge }),
      ev('tool.result', { content: Array(1000).fill({ type: 'text', text: 'small' }) })]) {
      const small = smallestOf(event);
      expect(small).not.toBeNull();
      const { events, light } = marksApart([small!]);
      expect(SessionEventSchema.parse(events[0])).toMatchObject({ id: event.id, kind: event.kind, ...('toolUseId' in event && { toolUseId: event.toolUseId }) });
      expect(Buffer.byteLength(JSON.stringify({ events, light }))).toBeLessThanOrEqual(SMALLEST_EVENT_BYTES);
      if (Buffer.byteLength(JSON.stringify(event)) > SMALLEST_EVENT_BYTES) expect(light).toHaveLength(1);
    }
  });

  it('cuts by turn, keeps the open things and pages to the start once, including from a sparse copy', () => {
    const launch = new LightLaunch();
    const events = [ev('session.state'), ev('turn.started', { userMessageUuid: 'old' }), ev('permission.requested'), ev('subagent.started'), ev('turn.ended', { userMessageUuids: ['old'] })];
    for (let i = 0; i < 850; ++i) events.push(ev('turn.started', { userMessageUuid: 'u' + i }), ev('notice.posted', { text: 'n'.repeat(155) }), ev('turn.ended', { userMessageUuids: ['u' + i] }));
    launch.push(events);
    const first = launch.first();
    expect(first.kind).toBe('first');
    expect(first.events.slice(0, 5).map((e) => e.id)).toEqual(events.slice(0, 5).map((e) => e.id));
    expect(first.events.find((e) => e.seq === first.from!.seq)?.kind).toBe('turn.started');
    expect(first.bytes).toBeLessThanOrEqual(FIRST_ANSWER_BYTES);
    expect(first.short).toEqual({});
    const copy = LightLaunch.of({ ...first, ...marksApart(first.events), launchId: 'launch', build: 'b' });
    expect(copy.from).toEqual(first.from);
    expect(copy.first().from).toEqual(first.from);
    expect(copy.first().events).toEqual(first.events);
    const through = launch.place;
    const extra = ev('permission.resolved');
    launch.push([extra]);
    expect(launch.first(through)).toMatchObject({ kind: 'after', after: through, events: [extra] });
    expect(launch.first({ seq: 0, idx: -1 }).kind).toBe('first');
    let from = first.from!;
    const kept = first.events.filter((e) => e.seq! >= from.seq);
    do {
      const page = launch.earlier(from, EARLIER_CONTENT_BYTES)!;
      expect(page.from.seq).toBeLessThan(from.seq);
      from = page.from;
      kept.unshift(...page.events.filter((e) => e.seq! >= from.seq));
      if (page.beginning) break;
    } while (kept.length < events.length);
    expect(kept.map((e) => e.id)).toEqual(events.map((e) => e.id));
  });
});

describe('the witness table', () => {
  it('an older page brings the name an edit uses and the approval before a repeated block', () => {
    for (const [scenario, tool] of [['artifact', 'edit'], ['grant', 'repeat']] as const) {
      const index = new LaunchThings();
      const events = acrossTurns(scenario);
      const places = events.map((event, order) => {
        const p = { order, seq: event.seq, id: event.id, json: JSON.stringify(event) };
        index.add(event, p);
        return p;
      });
      const at = events.findIndex((event) => event.kind === 'tool.use' && event.toolUseId === tool);
      const page = index.witnesses([places[at]!], false, 128 * 1024, (p) => p.json!.length);
      const witnesses = page.events.map((p) => events[p.order]!);
      if (scenario === 'artifact') expect(witnesses).toContainEqual(expect.objectContaining({ kind: 'tool.result', toolUseId: 'read' }));
      else expect(witnesses).toContainEqual(expect.objectContaining({ kind: 'user.message', messageUuid: 'approve' }));
    }
  });

  it('keeps an exited child and its exit together even under witness pressure', () => {
    const index = new LaunchThings();
    const events = [ev('subagent.started'), ev('process.exited'), ev('notice.posted')];
    const places = events.map((event, order) => {
      const p = { order, seq: event.seq, id: event.id, json: JSON.stringify(event) };
      index.add(event, p);
      return p;
    });
    const before = (bytes: number) => index.witnesses(places.slice(-1), true, bytes, () => 200);
    expect(before(450).events).toEqual(places.slice(0, 2));
    const tight = before(300);
    expect(tight.events).not.toContain(places[0]);
    expect(tight.short.work).toBe(1);
  });

  it('counts distinct closed requests whose witnesses a page needed, not open work', () => {
    const index = new LaunchThings();
    const ids = ['a', 'b', 'c'];
    const events = [...ids.map((requestId) => ev('permission.requested', { requestId, toolUseId: requestId })),
      ...ids.map((requestId) => ev('permission.resolved', { requestId, toolUseId: requestId }))];
    const places = events.map((event, order) => {
      const p = { order, seq: event.seq, id: event.id, json: JSON.stringify(event) };
      index.add(event, p);
      return p;
    });
    expect(index.witnesses(places.slice(3), false, 300, () => 200).short).toEqual({ waits: 3 });
    const open = ev('permission.requested', { requestId: 'still open' });
    index.add(open, { id: open.id, seq: open.seq, order: places.length, json: JSON.stringify(open) });
    expect(index.witnesses(places.slice(3), true, 300, () => 200).short).toEqual({ waits: 4 });
  });

  it('a single take-back touches the message and its predecessors, not the launch', () => {
    const touches = (n: number) => {
      const index = new LaunchThings();
      let reads = 0;
      let order = 0;
      const add = (event: SessionEvent) => index.add(event, new Proxy({ id: event.id, order: ++order, seq: event.seq, json: JSON.stringify(event) }, {
        get(target, key, receiver) { reads++; return Reflect.get(target, key, receiver); },
      }));
      for (let i = 0; i < n; ++i) {
        const id = 'm' + i;
        add(ev('user.message', { messageUuid: id }));
        add(ev('turn.started', { userMessageUuid: id }));
        add(ev('assistant.block.complete', { messageUuid: 'a' + i, block: { type: 'text', text: '<message>done</message>' } }));
        add(ev('turn.ended', { userMessageUuids: [id] }));
      }
      reads = 0;
      add(ev('assistant.block.complete', { messageUuid: 'replacement', supersedes: ['a' + (n - 1)] }));
      return reads;
    };
    expect(touches(500)).toBeLessThanOrEqual(touches(10) + 10);
  });

  it('a grant only visits the active blocks of its command and a rewind restores them', () => {
    const index = new LaunchThings();
    let order = 0;
    const add = (event: SessionEvent) => index.add(event, { id: event.id, order: ++order, seq: event.seq, json: JSON.stringify(event) });
    let reads = 0;
    for (let i = 0; i < 100; ++i) {
      const id = 'grant' + i;
      add(ev('turn.started', { userMessageUuid: 'before-' + i }));
      add(ev('tool.use', { toolUseId: id, input: { command: 'echo hi' } }));
      add(ev('tool.result', { toolUseId: id, isError: true, denial: 'automode-blocked' }));
      add(ev('turn.ended', { userMessageUuids: ['before-' + i] }));
      expect(index.tally('L').blocked).toBe(1);
      const grant = ev('user.message', { messageUuid: id, arrival: [{ class: 'consent', kind: 'command', subject: 'echo hi' }] });
      index.add(grant, new Proxy({ id: grant.id, order: ++order, seq: grant.seq, json: JSON.stringify(grant) }, {
        get(target, key, receiver) { reads++; return Reflect.get(target, key, receiver); },
      }));
      reads = 0;
      add(ev('turn.started', { userMessageUuid: id }));
      expect(index.tally('L').blocked).toBe(0);
      expect(reads).toBeLessThan(60);
      add(ev('turn.ended', { userMessageUuids: [id] }));
    }
    add(SessionEventSchema.parse({ ...everyKind().find((e) => e.kind === 'boundary.rewind'), targetMessageUuid: 'grant99' }));
    expect(index.tally('L').blocked).toBe(1);
  });

  it('tallies by identity even on restart, replaces verdicts, and restores the last surviving prompt', () => {
    const launch = new LightLaunch();
    const first = ev('user.message', { messageUuid: 'a', content: 'first' });
    launch.push([first, ev('turn.started', { userMessageUuid: 'a' }), ev('subagent.started'), ev('subagent.finished', { status: 'failed' }), ev('turn.ended', { userMessageUuids: ['a'] })]);
    expect(launch.tally('L')).toMatchObject({ agents: { running: 0, failed: 1 }, prompts: 1 });
    const hidden = ev('user.message', { messageUuid: 'b', content: 'second' });
    launch.push([hidden, ev('turn.started', { userMessageUuid: 'b' }), ev('subagent.started'),
      ev('tool.result', { safeguard: 'flagged' }), ev('tool.result', { safeguard: 'not_flagged' }),
      { ...everyKind().find((e) => e.kind === 'boundary.rewind')!, targetMessageUuid: 'b', seq: hidden.seq! + 6 } as SessionEvent]);
    expect(launch.tally('L')).toMatchObject({ launchId: 'L', agents: { running: 1, failed: 0 }, reviews: { evaluated: 1, flagged: 0 }, prompts: 1 });
    const tail = Array.from({ length: 1550 }, () => ev('notice.posted'));
    launch.push(tail);
    const answer = launch.first();
    expect(answer.events.map((e) => e.id)).toContain(first.id);
    // The agent restarted in the hidden turn. Its history needs that turn, but
    // the rewind must remain with it; a hidden prompt isn't the last one asked.
    const { state } = read(answer.events);
    expect(state.order).toEqual(['turn:a']);
    expect(state.hidden?.turns).toContain('turn:b');
  });
});

it('completed blocks release their deltas from the table too; a long stream reads no more places on open', () => {
  const touched = (count: number) => {
    const launch = new LightLaunch();
    const make = (i: number) => ev('notice.posted', { seq: i, id: 'app:launch:' + i + ':0', text: 'history'.repeat(28) });
    for (let n = 0; n < count; ++n) launch.push([make(n)]);
    const held = launch as unknown as { held: unknown[] };
    let reads = 0;
    held.held = new Proxy(held.held, { get(a, key, r) { if (/^\d+$/.test(String(key))) ++reads; return Reflect.get(a, key, r); } });
    expect(launch.first().kind).toBe('first');
    return reads;
  };
  expect(touched(20_000)).toBeLessThanOrEqual(touched(2_000) + 10);
  const launched = new LightLaunch();
  const delta = () => ev('assistant.block.delta', { blockType: 'text', apiMessageId: 'api', textDelta: 'hi', thinkingDelta: null });
  launched.push(Array.from({ length: 8000 }, delta));
  launched.push([ev('assistant.block.complete', { apiMessageId: 'api' })]);
  expect(launched.first().events).toHaveLength(2);
  expect(serialize(launched).length).toBeLessThan(32 * 1024);
});

it('a relayed message before the sparse part puts the whole session in the message view', () => {
  const launch = new LightLaunch();
  const sub = everyKind().find((e) => e.kind === 'subagent.message')!;
  launch.push([{ ...sub, task: 'reviewer', toolName: 'mcp__to-human__message' } as SessionEvent, ...Array.from({ length: 2000 }, () => ev('notice.posted'))]);
  expect(launch.first().olderMessage).toBe(true);
});

// Mutation run. A page beginning on the right-hand event must contain the
// left as a witness. These are independently specified pairs across a cut,
// not a list of keys from the implementation. Remove each relation in turn
// from the real index and require this same oracle to find a missing witness.
it('loses a required witness when any relationship rule is taken out', () => {
  type Kind = SessionEvent['kind'];
  const examples = new Map(everyKind().map((e) => [e.kind, e]));
  const sample = (kind: Kind, fields = {}): SessionEvent => SessionEventSchema.parse({ ...examples.get(kind), ...fields });
  const pairs: [SessionEvent, SessionEvent][] = [];
  const needs = (before: Kind, later: Kind[], fields = {}) => {
    for (const kind of later) pairs.push([sample(before), sample(kind, fields)]);
  };
  needs('user.message', ['command.lifecycle', 'turn.started', 'turn.ended', 'boundary.rewind']);
  needs('user.message', ['queue.transition', 'peer.message'], { messageUuid: 'human' });
  needs('assistant.block.delta', ['assistant.block.complete']);
  needs('assistant.block.complete', ['boundary.retraction']);
  needs('tool.use', ['tool.result', 'tool.progress', 'tool.safeguard', 'tool.summary', 'permission.requested']);
  needs('permission.requested', ['permission.resolved']);
  needs('plan.requested', ['plan.resolved']);
  needs('question.requested', ['question.answered']);
  needs('dialog.requested', ['dialog.resolved']);
  needs('elicitation.requested', ['elicitation.resolved']);
  needs('hook.started', ['hook.finished']);
  needs('hook.callback_requested', ['hook.callback_resolved']);
  needs('subagent.started', ['subagent.progress', 'subagent.message', 'subagent.finished']);
  needs('task.started', ['task.updated', 'task.notification', 'workflow.progress', 'tasks.snapshot', 'error.raised']);
  needs('maws.ask.opened', ['maws.ask.answered']);
  needs('maws.ask.opened', ['maws.ask.cancelled'], { askId: 'ask' });
  for (const kind of ['maws.delivery.file', 'maws.pane.shown', 'maws.delivery.artifact', 'maws.browser.action'] as const) pairs.push([sample('tool.use', { toolUseId: 'maws' }), sample(kind)]);
  needs('side.thread.opened', ['side.thread.summarised']);

  const missing = () => pairs.filter(([left, right]) => {
    const index = new LaunchThings();
    const middle = right.kind === 'boundary.retraction' ? [sample('assistant.block.complete', { messageUuid: 'later', apiMessageId: 'later' })] : [];
    const places = [sample('turn.started', { userMessageUuid: 'unrelated' }), left, ...middle, right].map((event, order) => {
      const at: Indexed = { id: event.id, seq: event.seq, json: JSON.stringify(event), order };
      index.add(event, at);
      return at;
    });
    return !index.witnesses([places.at(-1)!], false, 4096, (at) => at.json!.length).events.includes(places[1]!);
  }).map(([left, right]) => [left.kind, right.kind]);
  expect(missing()).toEqual([]);
  for (const kind of EVENT_KINDS) {
    const rule = thingsOf[kind];
    if (rule === null) continue;
    try {
      Reflect.set(thingsOf, kind, null);
      expect(missing(), 'undetected missing rule: ' + kind).not.toEqual([]);
    } finally {
      Reflect.set(thingsOf, kind, rule);
    }
  }
});

it('finds the ask, sheet revision and hand-back whose only references are in their carriers', () => {
  const events = acrossTurns();
  const index = new LaunchThings();
  const places = events.map((e, order) => {
    const at: Indexed = { id: e.id, seq: e.seq, json: JSON.stringify(e), order };
    index.add(e, at);
    return at;
  });
  const before = (uuid: string) => {
    const at = events.findIndex((e) => e.kind === 'user.message' && e.messageUuid === uuid);
    return index.witnesses([places[at]!], false, 128 * 1024, (p) => p.json!.length).events.map((p) => events[p.order]!);
  };
  expect(before('answer').some((e) => e.kind === 'maws.ask.opened')).toBe(true);
  expect(before('delivery').flatMap((e) => e.kind === 'tool.use' ? [e.toolUseId] : [])).toEqual(expect.arrayContaining(['sheet', 'revise']));
  expect(before('report').some((e) => e.kind === 'subagent.started')).toBe(true);
});

describe('no cliff on a first answer', () => {
  it('reports a thousand running children instead of inventing an end, bounds the witnesses, and advances even through an id larger than the page', () => {
    const launch = new LightLaunch();
    const start = ev('turn.started', { userMessageUuid: 'giant' });
    const agents = Array.from({ length: 1000 }, (_, i) => ev('subagent.started', { taskId: 'agent' + i }));
    const huge = ev('tool.use', { toolUseId: 'x'.repeat(5000) });
    const tail = Array.from({ length: 1200 }, () => ev('notice.posted', { text: 'after'.repeat(40) }));
    launch.push([start, ...agents, huge, ...tail]);
    const first = launch.first();
    expect(first.kind).toBe('first');
    expect(first.short?.work).toBe(1001); // the agents and the call whose id alone wouldn't fit
    expect(first.bytes).toBeLessThanOrEqual(FIRST_ANSWER_BYTES);
    expect(launch.tally('L').agents.running).toBe(1000);
    const witnesses = first.events.filter((e) => e.seq! < first.from!.seq);
    expect(Buffer.byteLength(JSON.stringify(marksApart(witnesses)))).toBeLessThanOrEqual(128 * 1024);
    const before = { seq: tail[0]!.seq!, idx: 0 };
    const crossed = launch.earlier(before, 4096)!;
    expect(crossed.short.omitted).toBe(1);
    expect(crossed.from.seq).toBeLessThan(before.seq);
    expect(Buffer.byteLength(JSON.stringify(marksApart(crossed.events)))).toBeLessThanOrEqual(4096);
  });

  it('one huge prompt or question changes neither the budget nor the legacy opening', () => {
    const light = new LightLaunch();
    const words = '가'.repeat(3_000_000);
    const ask = ev('tool.use', { toolUseId: 'q', toolName: 'AskUserQuestion', input: { questions: [{ question: words.slice(0, 350_000) }] } });
    light.push([ev('user.message', { content: words, messageUuid: 'u' }), ev('turn.started', { userMessageUuid: 'u' }), ask]);
    const first = light.first();
    expect(first.bytes).toBeLessThanOrEqual(FIRST_ANSWER_BYTES);
    expect(first.events.map(isLight)).toEqual([true, false, true]);
    expect(light.opening().events.at(-1)).toEqual(ask);
  });

  it('cuts a single row at its exact event index and returns every event once on backward pages', () => {
    const light = new LightLaunch();
    const events = Array.from({ length: 1500 }, (_, idx) => ev('notice.posted', { seq: 10, id: 'app:L:10:' + idx, text: 'n'.repeat(140) }));
    light.push(events);
    const first = light.first();
    const ids = first.events.map((event) => event.id);
    let before = first.from!;
    expect(before.idx).toBeGreaterThan(0);
    while (before.idx > 0) {
      const page = light.earlier(before, 4096)!;
      expect(page.from.idx).toBeLessThan(before.idx);
      ids.unshift(...page.events.map((event) => event.id));
      before = page.from;
    }
    expect(ids).toEqual(events.map((event) => event.id));
  });
});

it('counts blocked calls, not subjects, and a grant is effective only once its prompt starts and is not rewound', () => {
  const launch = new LightLaunch();
  const subject = 'echo check';
  launch.push([ev('turn.started', { userMessageUuid: 'run' })]);
  for (const toolUseId of ['first', 'second']) launch.push([
    ev('tool.use', { toolUseId, input: { command: subject } }),
    ev('tool.result', { toolUseId, denial: 'automode-blocked', isError: true }),
  ]);
  launch.push([ev('turn.ended', { userMessageUuids: ['run'] }), ev('user.message', { messageUuid: 'grant', content: 'ok', arrival: [{ class: 'consent', kind: 'command', subject }] })]);
  expect(launch.tally('L').blocked).toBe(2);
  launch.push([ev('turn.started', { userMessageUuid: 'grant' })]);
  expect(launch.tally('L').blocked).toBe(0);
  launch.push([SessionEventSchema.parse({ ...everyKind().find((e) => e.kind === 'boundary.rewind'), targetMessageUuid: 'grant' })]);
  expect(launch.tally('L').blocked).toBe(2);
});

// On the pool: G13_STRESS=1. The same one-turn workload at 3 and 300 MB;
// count distinct held events read through either the array or the index. A
// getter also sees reads from references the table took at insertion time.
it.runIf(process.env.G13_STRESS)('touches the same events in a 3 and a 300 MB turn', () => {
  const touched = (n: number) => {
    const launch = new LightLaunch();
    const body = 'r'.repeat(10_000);
    launch.push([ev('turn.started', { userMessageUuid: 'one' })]);
    for (let i = 0; i < n; i++) {
      const toolUseId = String(i).padStart(8, '0');
      launch.push([ev('tool.use', { toolUseId }), ev('tool.result', { toolUseId, content: body })]);
    }
    const read = new Set<number>();
    for (const p of (launch as unknown as { held: Indexed[] }).held) {
      const json = p.json;
      Object.defineProperty(p, 'json', { get() { read.add(p.order); return json; } });
    }
    const opening = launch.first();
    expect(opening.bytes).toBeLessThanOrEqual(FIRST_ANSWER_BYTES);
    expect(opening.kind).toBe('first');
    expect(opening.events[0]?.kind).toBe('turn.started');
    return read.size;
  };
  const small = touched(300);
  const large = touched(30_000);
  // Decimal seqs grow by two digits, so a large launch's answer fits
  // slightly fewer events. It must not read further back.
  expect(large).toBeLessThanOrEqual(small + 2);
  expect(large).toBeGreaterThan(small * 0.9);
}, 60_000);

it('uses the smallest form only under pressure: a normal task snapshot that fits is not a list of zero agents', () => {
  const tasks = Array.from({ length: 70 }, (_, i) => ({ taskId: 'agent-' + i, description: 'Review the change', taskType: 'local_agent', ambient: false }));
  const snapshot = SessionEventSchema.parse({ ...everyKind().find((e) => e.kind === 'tasks.snapshot'), seq: ev('session.state').seq, tasks });
  const launch = new LightLaunch();
  launch.push([snapshot]);
  expect(launch.first().events[0]).toEqual(snapshot);
  const tail = Array.from({ length: 2000 }, () => ev('notice.posted'));
  launch.push(tail);
  expect(launch.first().events[0]).toEqual(snapshot);
  const tiny = launch.earlier({ seq: tail[0]!.seq!, idx: 0 }, 4096)!;
  expect(tiny.beginning).toBe(true);
  expect(isLight(tiny.events[0]!)).toBe(true);
});

it('a smallest carrier keeps its arrival and its identities, with a cut on just the nested words', () => {
  const arrival = { class: 'task', taskId: 'agent', toolUseId: 'child', runId: null, outcome: 'completed', summary: 'Done', durationMs: 12, outputFile: null, detail: 'long report '.repeat(400) };
  const carrier = ev('user.message', { isSynthetic: true, content: 'notice', arrival: [arrival] });
  const event = smallestOf(carrier)!;
  expect(event).toMatchObject({ arrival: [{ taskId: 'agent', toolUseId: 'child', summary: 'Done', outcome: 'completed' }], light: [['arrival.0.detail', arrival.detail.length]] });
  expect(SessionEventSchema.safeParse(isLight(event) ? unmarked(event) : event).success).toBe(true);
});

const placeForTest = () => {
  const { seq, id } = ev('session.state');
  return { seq, id };
};

it('budgets the newest log and line per plugin rather than counting each as a different plugin', () => {
  const samples = everyKind();
  const launch = new LightLaunch();
  const status = samples.find((e) => e.kind === 'plugin.status')!;
  const log = samples.find((e) => e.kind === 'plugin.log')!;
  for (let i = 0; i < 48; ++i) {
    for (const e of [status, log]) launch.push([SessionEventSchema.parse({ ...e, plugin: 'mod' + i, ...placeForTest() })]);
  }
  launch.push(Array.from({ length: 1800 }, () => ev('notice.posted')));
  const first = launch.first();
  expect(first.short).toEqual({});
  expect(first.events.filter((e) => e.kind === 'plugin.status' || e.kind === 'plugin.log')).toHaveLength(96);
});

it('carries the name a send knew, not a later name or one a rewind took back', () => {
  const original = everyKind().find((event) => event.kind === 'peer.message')!;
  const named = (name: string) => SessionEventSchema.parse({ ...original, fromName: name, id: name, messageUuid: name, seq: ev('session.state').seq });
  const launch = new LightLaunch();
  launch.push([ev('turn.started', { userMessageUuid: 'before' })]);
  const who = named('original');
  const send = (toolUseId: string) => ev('tool.use', { toolUseId, toolName: 'SendMessage', input: { to: 'peer', message: 'hello' } });
  launch.push([who, ev('turn.ended', { userMessageUuids: ['before'] })]);
  launch.push(Array.from({ length: 1800 }, () => ev('notice.posted')));
  launch.push([ev('turn.started', { userMessageUuid: 'send' }), send('first'), ev('tool.result', { toolUseId: 'first' }), ev('turn.ended', { userMessageUuids: ['send'] })]);
  launch.push([ev('turn.started', { userMessageUuid: 'rename' }), named('other'), ev('turn.ended', { userMessageUuids: ['rename'] })]);
  expect(launch.first().events).toContainEqual(who);
  const rewind = SessionEventSchema.parse({ ...everyKind().find((e) => e.kind === 'boundary.rewind'), seq: ev('session.state').seq, targetMessageUuid: 'rename' });
  launch.push([rewind, ...Array.from({ length: 1800 }, () => ev('notice.posted'))]);
  launch.push([ev('turn.started', { userMessageUuid: 'again' }), send('second')]);
  expect(launch.first().events).toContainEqual(who);
});

it('a page place inside an unfinished block stays good when completion compacts its deltas', () => {
  const launch = new LightLaunch();
  const start = ev('turn.started');
  const pieces = Array.from({ length: 2200 }, () => ev('assistant.block.delta', { apiMessageId: 'stream', blockType: 'text', textDelta: 'word', thinkingDelta: null }));
  launch.push([start, ...pieces]);
  const { from } = launch.first();
  expect(from!.seq).toBeGreaterThan(pieces[0]!.seq!);
  launch.push([ev('assistant.block.complete', { apiMessageId: 'stream' })]);
  const earlier = launch.earlier(from!, FIRST_ANSWER_BYTES);
  expect(earlier?.beginning).toBe(true);
  expect(earlier?.events.map((event) => event.id)).toEqual([start.id, pieces[0]!.id]);
});
