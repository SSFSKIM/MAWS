// The light form's proof (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, acceptance 3): the app's own
// readers, given an opening, make of it what they make of the whole launch, at every point and after every later event.
// They are compared whole, state against state, so nothing here says which facts matter: two states may differ only in a
// text that one holds the head of. Over launches made up from a seed, few here; `LIGHT_LAUNCHES=2000` runs more by hand.
import { describe, expect, it } from 'vitest';
import { FIXTURE_PASSES, listJournals, loadJournal } from '../../test/support/fixtures';
import { launchOf } from '../../test/support/launches';
import type { SessionEvent } from '@shared/graph/events';
import { isLight, LIGHT_HEAD, type OpeningEvent } from '@shared/graph/light-event';
import { applyTaskEvents, emptyGraph, type TaskGraph } from '../renderer/src/tools/agents/model/task-graph';
import { rowsOf, withAllExpanded } from '../renderer/src/transcript/model/derive';
import { applyEvents, createState, runningTurn, type TranscriptState } from '../renderer/src/transcript/model/reduce';
import { LightLaunch } from './light-launch';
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

// Where the light reading differs, apart from a text it holds the head of
function differences(whole: unknown, light: unknown, at = ''): string[] {
  if (Object.is(whole, light)) return [];
  if (typeof whole === 'string' && typeof light === 'string' && light.length < whole.length && light.length >= LIGHT_HEAD / 2 && whole.startsWith(light)) return [];
  if (typeof whole !== 'object' || typeof light !== 'object' || whole === null || light === null) return [`${at}: ${JSON.stringify(whole)?.slice(0, 80)} / ${JSON.stringify(light)?.slice(0, 80)}`];
  const keys = new Set([...Object.keys(whole), ...Object.keys(light)]);
  return [...keys].flatMap((key) => differences((whole as Record<string, unknown>)[key], (light as Record<string, unknown>)[key], `${at}.${key}`));
}

const presentOf = ({ state, graph }: Reading) => {
  const { memo: _memo, lineage: _lineage, ui: _ui, seen: _seen, ...held } = state;
  return plain({ held, running: runningTurn(state), graph: { ...graph } });
};
const sameReading = (whole: Reading, light: Reading, at: string) => {
  const found = differences(presentOf(whole), presentOf(light));
  if (found.length > 0) throw new Error(`${at}:\n${found.slice(0, 12).join('\n')}`);
};

function openings(events: readonly SessionEvent[], { every, follow, newest }: { every: number; follow: number; newest: number }, name: string): void {
  const light = new LightLaunch(newest);
  let whole = read([]);
  const rows = rowsApart(events);
  const following: { from: number; reading: Reading }[] = [];
  rows.forEach((row, n) => {
    light.push(row);
    whole = read(row, whole);
    for (const each of following) {
      each.reading = read(row, each.reading);
      sameReading(whole, each.reading, `${name}, opened at row ${each.from}, after row ${n}`);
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
const STANDING = ['id', 'turnId', 'kind', 'at', 'state', 'status', 'statuses', 'startedAt', 'endedAt', 'cause', 'origin', 'waiting', 'waits', 'exited', 'pending', 'unread', 'steer', 'dropped', 'answer', 'direction', 'flow', 'class', 'away', 'toolCalls', 'denied', 'autoDenied', 'hiddenRows', 'boundaryKind', 'severity', 'scope'] as const;
const standingOf = (state: TranscriptState): unknown[] =>
  rowsOf(withAllExpanded(state))
    .flatMap((row): object[] => (row.kind === 'group' ? row.cells : [row]))
    .map((row) => ('kind' in row && (row.kind === 'question' || row.kind === 'ask' || row.kind === 'sheet') ? row : Object.fromEntries(STANDING.flatMap((key) => (key in row ? [[key, (row as Record<string, unknown>)[key]]] : [])))));

const LAUNCHES = Number(process.env.LIGHT_LAUNCHES ?? 12);
const launches = Array.from({ length: LAUNCHES }, (_, n) => ({ name: `seed ${n + 1}`, events: launchOf(n + 1) }));

describe('an opening of a made-up launch', () => {
  it('reads as the whole launch does, at every point and after every later event', () => {
    for (const { name, events } of launches) openings(events, { every: 4, follow: 60, newest: 4096 }, name);
  });

  it('draws every row, in the whole launch’s order and standing; a turn with nothing light in it, as the whole launch does; and every row so once its content is held', () => {
    for (const { name, events } of launches) {
      const light = new LightLaunch(4096);
      light.push(events);
      const { events: opened } = light.opening();
      const whole = read(events).state;
      expect(standingOf(read(opened).state), name).toEqual(standingOf(whole));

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

describe('an opening of the engine’s recorded sessions', () => {
  it('reads as the whole session does', () => {
    for (const pass of FIXTURE_PASSES) for (const name of listJournals(pass)) {
      const normalizer = new Normalizer({ appSessionId: 'app' as never, launchId: 'launch', sessionId: null });
      const events = loadJournal(pass, name).flatMap((row) => normalizer.push(row));
      openings(events, { every: 400, follow: 100_000, newest: 0 }, `${pass}/${name}`);
    }
  });
});
