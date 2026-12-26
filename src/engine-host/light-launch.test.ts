// The light form's proof (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, acceptance 3): the app's own
// readers, given an opening, make of it what they make of the whole launch, at every point and after every later event.
// They are compared whole, state against state, so nothing here says which facts matter: two states may differ only in a
// text that one holds the head of. Over launches made up from a seed: few here, looked at every few rows;
// `LIGHT_LAUNCHES=2000` runs more by hand, and looks after every row.
import { serialize } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { ev } from '../../test/support/events';
import { FIXTURE_PASSES, listJournals, loadJournal } from '../../test/support/fixtures';
import { launchOf } from '../../test/support/launches';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import { isLight, LARGE_HEAD, LIGHT_HEAD, unmarked, type OpeningEvent } from '@shared/graph/light-event';
import { applyTaskEvents, emptyGraph, type TaskGraph } from '../renderer/src/tools/agents/model/task-graph';
import { artifactTitlesOf } from '../renderer/src/transcript/model/cells';
import { rowsOf, withAllExpanded } from '../renderer/src/transcript/model/derive';
import { applyEvents, createState, runningTurn, type TranscriptState } from '../renderer/src/transcript/model/reduce';
import { LightLaunch, NEWEST_BYTES, type Opening } from './light-launch';
import { Normalizer } from './normalizer';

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

// Where the light reading differs, apart from a text, not a path, it holds the head of
function differences(whole: unknown, light: unknown, at = ''): string[] {
  if (Object.is(whole, light)) return [];
  if (typeof whole === 'string' && typeof light === 'string' && !whole.startsWith('/') && light.length < whole.length && light.length >= LIGHT_HEAD / 2 && whole.startsWith(light.trimEnd())) return [];
  if (typeof whole !== 'object' || typeof light !== 'object' || whole === null || light === null) return [`${at}: ${JSON.stringify(whole)?.slice(0, 80)} / ${JSON.stringify(light)?.slice(0, 80)}`];
  const keys = new Set([...Object.keys(whole), ...Object.keys(light)]);
  return [...keys].flatMap((key) => differences((whole as Record<string, unknown>)[key], (light as Record<string, unknown>)[key], `${at}.${key}`));
}

const presentOf = ({ state, graph }: Reading) => {
  const held = Object.fromEntries(Object.entries(state).filter(([key]) => !['memo', 'lineage', 'ui', 'seen'].includes(key))); // what the reader keeps for itself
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
  rowsOf(withAllExpanded(state))
    .flatMap((row): object[] => (row.kind === 'group' ? row.cells : [row]))
    .map((row) => ('kind' in row && (row.kind === 'question' || row.kind === 'ask' || row.kind === 'sheet') ? row : Object.fromEntries(STANDING.flatMap((key) => (key in row ? [[key, (row as Record<string, unknown>)[key]]] : [])).concat('peer' in row ? [['who', whoOf(row.peer as Record<string, unknown>)]] : []))));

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
      expect(drawn(read(opened).state), name).toEqual(drawn(whole));

      const content = new Map(events.map((event) => [event.id, event]));
      expect(rowsOf(withAllExpanded(read(opened.map((event) => content.get(event.id)!)).state)), name).toEqual(rowsOf(withAllExpanded(whole)));
    }
  });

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

  it('is not used up by tens of thousands of requests to the plugin surface, which leave nothing', () => {
    const work = result('a', text(HALF));
    const ask = (n: number) => ({ ...ev('notice.posted'), id: `ask-${n}`, kind: 'plugin.ask', requestId: `r-${n}`, ask: 'prompt_read', plugin: 'a', text: null, mode: null }) as unknown as SessionEvent;
    const asks = Array.from({ length: 40_000 }, (_, n) => ask(n));
    expect(opened([work, ...asks])).toEqual({ events: [work], lastSeq: asks.at(-1)!.seq, lightThrough: null });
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
