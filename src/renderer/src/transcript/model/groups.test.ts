// RW10 G13: a page of older calls lengthens the run the launch was held from at its start, and with that renames it.
import { expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import { rowsOf } from './derive';
import { disclosureKeyOf, renamedRuns, runHolding } from './groups';
import { applyEvents, createState } from './reduce';
import { builder } from './test-events';

const b = builder();
b.turn('u1');
for (const n of [1, 2, 3, 4]) {
  b.toolUse(`t${n}`, 'Read', { file_path: `/repo/${n}.ts` });
  b.result(`t${n}`, 'text');
}
const events = b.events.map((event, i) => ({ ...event, seq: i + 1, id: `app:l:${i + 1}:0` as EventId }) as SessionEvent);
const heldFrom = (at: number) => rowsOf(applyEvents(createState(null, null, { launchId: 'l', seq: events[at]!.seq!, idx: 0 }), events.slice(at)));
const run = (rows: ReturnType<typeof rowsOf>) => rows.find((row) => row.kind === 'group')!;

it('finds the run again by the call it was named by, and the key it stands open under', () => {
  const [part, all] = [heldFrom(events.findIndex((event) => event.kind === 'tool.use' && event.toolUseId === 't3')), rowsOf(applyEvents(createState(null, null), events))];
  expect(run(part).id).not.toBe(run(all).id);
  expect(runHolding(all, run(part).id)?.id).toBe(run(all).id);
  expect(renamedRuns(new Set([disclosureKeyOf(run(part))!]), all)).toEqual([disclosureKeyOf(run(all))]);
  expect(renamedRuns(new Set([disclosureKeyOf(run(all))!]), all), 'one that kept its name').toEqual([]);
});
