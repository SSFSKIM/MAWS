// The join's scope (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M4, the
// walk's review): a stopped MAWS-run session's member is joined on its sheet's account, and so listed, only where §6's
// count and push reach: a session the hub would list now, not private, its project relayed. A private session (shared
// with a member who may list it) and one of a project the endpoint does not relay stay as they were with no sheet: a
// member's `endpoint.listings` is the same whether a question waits on them or not. Where the hub would list it, the
// session is joined once a question waits, and not before (the walk's F1). Real `Members` over RL10 (a fake sminos), the
// real resolver and count, the sheet source a seam.
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetWaiting, SheetWaitingSource } from '../../src/endpoint';
import type { SheetDevice } from '../support/sheet-device';
import { sheetOrg, sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';
import { CHECKOUT, PROJECT, sleep, until } from './sub-harness';

afterEach(async () => {
  await stopSheetWorlds();
});

const E = '5eed0000-0000-4000-8000-00000000a51e';
const APP = 'a5100000-0000-4000-8000-00000000a51e';
/** How long a join that is not to happen is given to happen anyway. */
const SETTLE_MS = 600;

/** The spine's sheet service as the count's seam sees it: one record, E's, read as `set` makes it. */
function seam() {
  let records: Map<string, SheetWaiting> | null = null;
  const inventories = new Set<() => void>();
  const sheets: SheetWaitingSource = {
    all: () => (records === null ? null : { complete: true, records: new Map(records) }),
    of: (id) => (records === null ? null : records.get(id)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: () => () => {},
    load: () => {},
  };
  return {
    sheets,
    scan(ids: string[]) {
      records = new Map([[E, { ids, live: ids, stamp: `stamp-${ids.length}` }]]);
      for (const listener of [...inventories]) listener();
    },
    set: (ids: string[]) => void records?.set(E, { ids, live: ids, stamp: `stamp-${ids.length}-later` }),
  };
}

type Scope = { what: string; access: 'private' | 'listed'; relayed: boolean; joins: boolean };
const SCOPES: Scope[] = [
  { what: 'private, shared with the member who lists', access: 'private', relayed: true, joins: false },
  { what: 'listed, in a project the endpoint does not relay', access: 'listed', relayed: false, joins: false },
  { what: 'listed, in a project the endpoint relays', access: 'listed', relayed: true, joins: true },
];

/** The sessions B's `endpoint.listings` names. */
async function listed(mac: SheetDevice): Promise<string[]> {
  const answer = await mac.call('endpoint.listings', {});
  if (!answer.ok) throw new Error(`endpoint.listings: ${answer.code}`);
  return (answer.output as { listings: Array<{ body: { session: string } }> }).listings.map((l) => l.body.session).sort();
}

describe('a stopped MAWS-run session’s join on its sheet’s account', () => {
  it.each(SCOPES)('$what: joined once a question waits only where the hub would list it', async (scope) => {
    const org = await sheetOrg();
    const s = seam();
    const w: SheetWorld = await sheetWorld({ sheets: s.sheets });
    const fields = { owners: [org.A], access: scope.access, ...(scope.access === 'private' ? { shares: [{ member: org.B, grade: 'view' as const }] } : {}) };
    w.index.bind(E, APP); // the engine host runs nothing of it: stopped, no live row
    w.records.set({ lane: 'B', session: E, ...fields });
    const link = await w.sminos([{ session: E, alias: 'main', project: PROJECT, lane: 'B', state: 'stopped', title: 'a MAWS-run session', cwd: CHECKOUT, ownersProof: [], origin: { kind: 'maws' }, ...fields }]);
    if (scope.relayed) {
      link.send({ t: 'hello', project: PROJECT, name: 'maws', have: {} });
      await until(() => w.endpoint.hub.relays(PROJECT), 'the project relayed');
    }
    const mac = await w.open(org.b1, org.B);

    // the spine's first scan: the sheet holds nothing waiting
    s.scan([]);
    await sleep(SETTLE_MS);
    const before = await listed(mac);
    expect(before).not.toContain(APP);

    // a question asked on it
    s.set(['q1']);
    w.emit('sheet.changed', { session: E, summary: { open: 1 } });
    const after = scope.joins ? await waitListed(mac, APP) : (await sleep(SETTLE_MS), await listed(mac));
    expect(after).toEqual(scope.joins ? [...before, APP].sort() : before);
  });
});

/** B's listings once they name `session`. */
async function waitListed(mac: SheetDevice, session: string): Promise<string[]> {
  for (const until = Date.now() + 5000; Date.now() < until; ) {
    const now = await listed(mac);
    if (now.includes(session)) return now;
    await sleep(50);
  }
  throw new Error(`no listing of ${session} within 5000 ms`);
}
