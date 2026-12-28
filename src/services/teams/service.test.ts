// Where the person put sessions by hand (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts") over a real index.
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { CommandInput, CommandOutput, EventPayload } from '@shared/ipc/schema';
import { sessionIdFor, summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import { startTeams } from './service';

let dir: ReturnType<typeof tempDir>;
let index: Index;
let handlers: Map<string, (input: never) => unknown>;
let told: EventPayload<'fleet.keptChanged'>[];
beforeEach(() => {
  dir = tempDir('maws-teams-');
  index = new Index(join(dir.path, 'index.sqlite'));
  handlers = new Map();
  told = [];
  startTeams({ index, register: ((name: string, handler: (input: never) => unknown) => void handlers.set(name, handler)) as never, emit: ((_: string, payload: EventPayload<'fleet.keptChanged'>) => (told.push(payload), true)) as never });
});
afterEach(() => {
  index.close();
  dir.dispose();
});
const call = <N extends 'fleet.kept' | 'fleet.stand'>(name: N, input?: CommandInput<N>) => handlers.get(name)!(input as never) as CommandOutput<N>;
const session = (n: number) => index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(n) })).record.appId;
const IN = { lead: 'lead-1', block: 'project-1' };
const OUT = { lead: null, block: 'project-1' };

it('takes a move back only while nothing newer stands, and never by a revision of a place that was given up', () => {
  const id = session(1);
  const put = call('fleet.stand', { session: id, stand: IN });
  expect(put).toMatchObject({ changed: true, entry: { stand: IN } });
  expect(call('fleet.stand', { session: id, stand: IN }).changed).toBe(false); // it stands there already: no act, and so no Undo
  const moved = call('fleet.stand', { session: id, stand: OUT });
  expect(call('fleet.stand', { session: id, stand: null, from: put.entry!.revision })).toEqual({ entry: moved.entry, changed: false });
  // archived, by whichever way: its place goes with it, a window is told, and the older Undo finds another revision
  index.sessions.update(id, { archived: true });
  expect(call('fleet.kept').stands).toEqual([]);
  expect(told.at(-1)).toMatchObject({ stand: { session: id, stand: null } });
  expect(call('fleet.stand', { session: id, stand: IN, from: moved.entry!.revision }).changed).toBe(false);
  const again = call('fleet.stand', { session: id, stand: IN });
  expect(again.entry!.revision).toBeGreaterThan(told.at(-2)!.stand!.revision);
  expect(call('fleet.kept').stands).toEqual([again.entry]);
});
