// The hosted store's sync on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1; acceptance
// 2 to 4): the engine as the endpoint builds it, over a real state directory, against the hub's double (store-hub.ts)
// held to H0, with the kind made for the test (store-kind.ts). "The hub holds" is read from the double; "the machine
// holds" from the kind's directory, looked at without a read.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { recordDigest, STORE_OWNERS_MAX, STORE_RECORDS_MAX, STORE_WAITS_MAX, type StoreList, type StoreListAnswer, type StoreRecordsCall } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { EndpointState } from '../../src/endpoint/state/store';
import { answers, listOf, prepare, waitsOf } from '../../src/endpoint/store/list';
import type { PressCheckContext } from '../../src/endpoint/press-check';
import { decidePress } from '../../src/endpoint/rl10/press';
import { StoreHub } from './store-hub';
import { OTHER, OWNER, TestKind, type KindFile } from './store-kind';
import { daemon, enrolledState, ENROLLED, scratch, sleep, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A machine enrolled, its kind's directory, and the hub's double; `start` is one daemon over that state. */
async function world(options: { form?: 'whole' | 'streams'; load?: () => Promise<unknown> } = {}) {
  const root = scratch(cleanups as Array<() => void>);
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const kind = new TestKind(join(root, 'kind'), { form: options.form, load: options.load });
  /** One daemon; `as`: the kind it is given (a fresh one over the same directory is the kind of a daemon that re-executed). */
  const start = (opts: Parameters<typeof daemon>[3] = {}, as: TestKind = kind) => {
    const d = daemon(stateDir, hub, [as], opts);
    cleanups.push(() => d.stop());
    return d;
  };
  return { root, stateDir, hub, kind, start };
}

const sorted = (pairs: Array<[string, string]>): Record<string, string> => Object.fromEntries(pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Each record the machine holds now, by id: its digest as it is sent. */
function machineHolds(kind: TestKind): Record<string, string> {
  const read = kind.peek();
  const records = read.form === 'whole' ? read.records : read.streams.flatMap((s) => s.records);
  return sorted(records.map((r) => [r.envelope.id, recordDigest(r.envelope, r.body)]));
}

/** Each record the hub holds of the kind, by id: its digest. */
const hubHolds = (hub: StoreHub, kind: TestKind): Record<string, string> => sorted(hub.records(kind.name).map((r) => [r.id, r.digest]));
const allWhole = (hub: StoreHub, kind: TestKind) => hub.records(kind.name).every((r) => r.whole);
/** The hub holds exactly what the machine holds, every record whole. */
const mirrors = (hub: StoreHub, kind: TestKind) => JSON.stringify(hubHolds(hub, kind)) === JSON.stringify(machineHolds(kind)) && allWhole(hub, kind);
const lists = (hub: StoreHub) => hub.calls('list').length;
const task = (fields: Partial<KindFile> = {}): KindFile => ({ title: 'Review the change', state: 'open', revision: 1, ...fields });

describe('a link named', () => {
  it('sends every record and the files a record lacks, each file after its record', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    kind.write('t2', task({ title: 'Ship it' }));
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the hub holding what the machine holds');
    await d.idle();
    expect(kind.reads).toBe(1);
    const order = hub.seen.map((s) => s.call);
    expect(order.indexOf('records')).toBeLessThan(order.indexOf('bytes-put'));
    expect(hub.calls('bytes-put')).toHaveLength(1);
    expect(d.engine.syncs('test')).toBe(true);
  });

  it('sends nothing more for a change it was told of while nothing changed', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    kind.changed();
    await d.idle();
    expect(lists(hub)).toBe(1);
    expect(kind.reads).toBe(1);
  });
});

describe('a restart, an older link, a lost copy (acceptance 3)', () => {
  it('a restart during which a record was removed and another changed ends with the hub holding what the machine holds', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    kind.write('t2', task({ title: 'Ship it' }));
    const first = start();
    first.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await first.idle();
    first.drop();
    await first.stop();
    kind.remove('t1');
    kind.write('t2', task({ title: 'Ship it', revision: 2 }));
    const second = start();
    second.connect();
    await until(() => mirrors(hub, kind), 'the hub holding what the machine holds after the restart');
    expect(Object.keys(hubHolds(hub, kind))).toEqual(['t2']);
  });

  it('a list of the link before, delayed past the new link’s list, is refused and not sent again', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const held = hub.hold('list');
    kind.write('t2', task({ title: 'Ship it' }));
    kind.changed();
    await held.reached;
    // the socket drops and comes back while the first link's list is on the way
    d.drop();
    const { link } = d.connect();
    await until(() => hub.calls('list').some((s) => (s.body as StoreList).link === link && s.status === 200), 'the new link’s list');
    held.release();
    await until(() => mirrors(hub, kind), 'the hub holding what the machine holds');
    await d.idle();
    const old = hub.calls('list').filter((s) => (s.body as Extract<StoreList, { form: 'whole' }>).link === link - 1 && (s.body as Extract<StoreList, { form: 'whole' }>).entries.length === 2);
    expect(old.map((s) => s.status)).toEqual([409]);
    expect(old[0].answer).toEqual({ error: 'stale-link' });
    expect(d.engine.link()).not.toBeNull();
  });

  it('a hub whose copy was wiped asks, and is sent everything, a record with a standing hole among it', async () => {
    const { hub, kind, start } = await world();
    kind.file('bad.png', 'cannot be opened');
    kind.unopenable.add('bad.png');
    kind.write('t1', task({ files: ['bad.png'] }));
    kind.write('t2', task({ title: 'Ship it' }));
    const d = start();
    d.connect();
    await until(() => Object.keys(hubHolds(hub, kind)).length === 2, 'the first sync');
    await d.idle();
    hub.wipe();
    d.drop();
    const { ask } = d.connect();
    expect(ask.lists).toBe(true);
    await until(() => Object.keys(hubHolds(hub, kind)).length === 2, 'the copy sent again');
    await d.idle();
    expect(hub.records('test').map((r) => [r.id, r.whole])).toEqual([
      ['t1', false],
      ['t2', true],
    ]);
    expect(d.lines.filter((l) => l.includes('could not be sent'))).toHaveLength(1);
  });

  it('a list whose answer was lost, after which the source returned to the list before it, ends with the hub holding the machine’s', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    hub.fault('list', 'lose');
    const held = hub.hold('list');
    kind.write('t2', task({ title: 'Ship it' }));
    kind.changed();
    await held.reached;
    kind.remove('t2'); // the stamp is the held list's again
    held.release();
    await until(() => lists(hub) === 3 && mirrors(hub, kind), 'the list before sent again');
    expect((hub.list('test') as Extract<StoreList, { form: 'whole' }>).entries.map((e) => e.id)).toEqual(['t1']);
  });

  it('a list whose files were cut short, after which the source returned to the list before it, ends with the hub holding the machine’s', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    hub.fault('bytes-put', 'drop');
    const held = hub.hold('bytes-put');
    kind.file('f2.png', 'a picture');
    kind.write('t2', task({ title: 'Ship it', files: ['f2.png'] }));
    kind.changed();
    await held.reached;
    kind.remove('t2');
    fs.rmSync(join(kind.dir, 'files', 'f2.png'));
    held.release();
    await until(() => mirrors(hub, kind) && !Object.keys(hubHolds(hub, kind)).includes('t2'), 'the record cut short removed');
  });

  it('a stream of which the hub holds as many records as the machine up to its highest, and not the same ones, ends equal', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    const at = (seq: number) => task({ title: `Message ${seq}`, stream: { project: 'p1', writer: 'w1', seq } });
    for (const seq of [1, 2, 3]) kind.write(`w1-${seq}`, at(seq));
    const d = start();
    d.connect();
    await until(() => Object.keys(hubHolds(hub, kind)).length === 3, 'the first sync');
    await d.idle();
    kind.remove('w1-3');
    kind.write('w1-4', at(4));
    kind.changed();
    await until(() => mirrors(hub, kind), 'the stream equal');
    await d.idle();
    const wants = hub.calls('list').map((s) => (s.answer as { want: unknown[] }).want);
    expect(wants.at(-2)).toEqual([{ project: 'p1', writer: 'w1', after: null, held: 0 }]);
    expect(wants.at(-1)).toEqual([]);
  });

  it('a stream record changed at a number the hub holds replaces the held one, and the pass finishes', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    const at = (seq: number, title = `Message ${seq}`) => task({ title, stream: { project: 'p1', writer: 'w1', seq } });
    for (const seq of [1, 3]) kind.write(`w1-${seq}`, at(seq));
    const d = start();
    d.connect();
    await until(() => Object.keys(hubHolds(hub, kind)).length === 2, 'the first sync');
    await d.idle();
    // number 1 changes, and 2 and 4 arrive: the hub holds 2 of 4 up to 3, the machine 3, so the whole stream is sent
    kind.write('w1-1', at(1, 'Message 1, edited'));
    kind.write('w1-2', at(2));
    kind.write('w1-4', at(4));
    kind.changed();
    await until(() => mirrors(hub, kind), 'the stream equal, the changed record held');
    await d.idle();
    expect(hub.calls('list').at(-1)?.answer).toMatchObject({ want: [] });
    expect(hub.records('test').find((r) => r.id === 'w1-1')?.record.body).toMatchObject({ title: 'Message 1, edited' });
  });
});

describe('a record too large, a list too long, a read that failed, a file that cannot be sent (acceptance 4)', () => {
  it('sends a record over the bound as a stub with the kind’s title and state, and no file', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ title: 'Four hundred comments', state: 'open', files: ['f1.png'], pad: 600_000 }));
    const d = start();
    d.connect();
    await until(() => hub.records('test').length === 1, 'the stub');
    await d.idle();
    const [held] = hub.records('test');
    expect(held.record.body).toEqual({ stub: 'too-large', title: 'Four hundred comments', state: 'open' });
    expect(held.record.envelope.bytes).toEqual([]);
    expect(hub.calls('bytes-put')).toHaveLength(0);
  });

  it('sends no list from a read that answers null, and the copy stands until one is whole', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    Object.assign(kind.failing, { as: 'null', times: 1_000 });
    kind.write('t2', task({ title: 'Ship it' }));
    kind.changed();
    await sleep(300);
    expect(lists(hub)).toBe(1);
    expect(Object.keys(hubHolds(hub, kind))).toEqual(['t1']);
    kind.failing.times = 0;
    await until(() => mirrors(hub, kind), 'the copy once a read is whole');
  });

  it('sends a file it could not open once when it can, on the same link and stamp, with no read', async () => {
    const { hub, kind, start } = await world();
    kind.file('late.png', 'a picture not there yet');
    kind.unopenable.add('late.png');
    kind.write('t1', task({ files: ['late.png'] }));
    const d = start();
    d.connect();
    await until(() => hub.records('test').length === 1, 'the record');
    await d.idle();
    expect(allWhole(hub, kind)).toBe(false);
    kind.unopenable.delete('late.png');
    await until(() => allWhole(hub, kind), 'the file sent');
    expect(kind.reads).toBe(1);
    expect(lists(hub)).toBe(1);
  });

  it('holds a file whose size is not its record’s as a hole, and sends nothing of it', async () => {
    const { hub, kind, start } = await world();
    const before = kind.file('grew.png', 'a picture');
    kind.write('t1', task({ files: ['grew.png'] }));
    // the record is read with the file as it was; the file then grows as it is opened
    const open = kind.open.bind(kind);
    let grown = false;
    kind.open = async (hash) => {
      const path = await open(hash);
      if (path !== null && !grown) fs.appendFileSync(path, ' and more');
      grown = true;
      return path;
    };
    const d = start();
    d.connect();
    await until(() => d.lines.some((l) => l.includes('its size is not its record’s')), 'the hole');
    // the file's growth moved the stamp: the hole is not tried again under the record as it was read, and a pass at the
    // new stamp sends the record and its file as they are now
    await until(() => mirrors(hub, kind), 'the record as it is now');
    expect(hub.calls('bytes-put').map((s) => s.body)).not.toContain(before);
  });

  it('takes an answer naming a file the record does not name as a failed call, and opens no file for it', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const stranger = 'f'.repeat(64);
    hub.rewrite('records', (answer) => {
      const a = answer as { records: Array<{ lacks?: string[] }> };
      return { ...a, records: a.records.map((r) => (r.lacks === undefined ? r : { ...r, lacks: [...r.lacks, stranger] })) };
    });
    const d = start();
    d.connect();
    // the hub took the record before its answer was rewritten: the list sent again finishes with nothing wanted
    await until(() => mirrors(hub, kind) && lists(hub) === 2, 'the list sent again');
    await d.idle();
    expect(d.lines.some((l) => l.includes('the answer to its records is out of shape'))).toBe(true);
    expect(kind.opened).not.toContain(stranger);
    expect(hub.calls('bytes-put')).toHaveLength(0);
  });
});

describe('a quiet machine stays quiet (acceptance 2, the engine’s part)', () => {
  it('a file touched with nothing of its record changed costs one read, and none at the next slow pass or the next start', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const first = start({ timing: { pollMs: 40 } });
    first.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await first.idle();
    kind.touch('records/t1.json');
    kind.changed();
    await until(() => kind.reads === 2, 'the read of the touched file');
    await first.idle();
    await sleep(200); // slow passes
    expect(kind.reads).toBe(2);
    expect(lists(hub)).toBe(1);
    first.drop();
    await first.stop();
    const second = start();
    second.connect();
    await until(() => lists(hub) === 2, 'the list on the new link');
    await second.idle();
    expect(kind.reads).toBe(2);
  });

  it('a read that keeps failing is not made again at once by a restarted engine: its backoff is kept', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    Object.assign(kind.failing, { as: 'throw', times: 1_000 });
    const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };
    const first = start({ timing: slow });
    first.connect();
    await until(() => kind.reads === 1, 'the first read');
    await first.idle();
    first.drop();
    await first.stop();
    const second = start({ timing: slow });
    second.connect();
    await sleep(200);
    await second.idle();
    expect(kind.reads).toBe(1);
    expect(lists(hub)).toBe(0);
  });

  it('an upload that keeps failing is not made again at once by a restarted engine: its backoff is kept', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    hub.fault('list', 'fail');
    const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };
    const first = start({ timing: slow });
    first.connect();
    await until(() => lists(hub) === 1, 'the list that failed');
    await first.idle();
    first.drop();
    await first.stop();
    const second = start({ timing: slow });
    second.connect();
    await sleep(200);
    await second.idle();
    expect(kind.reads).toBe(1);
    expect(lists(hub)).toBe(1);
  });
});

describe('a pass and what moves it', () => {
  it('a pass asked for during a pass runs once more after it, and not twice', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const held = hub.hold('list');
    const d = start();
    d.connect();
    await held.reached;
    kind.write('t2', task({ title: 'Ship it' }));
    for (let i = 0; i < 3; i++) kind.changed();
    held.release();
    await until(() => mirrors(hub, kind), 'the second pass');
    await d.idle();
    // two passes, each asking the stamp at its start and again before its upload (the first finds it moved and stops)
    expect(kind.stamps).toBe(4);
    expect(lists(hub)).toBe(2);
  });

  it('a change of the read-only setting alone sends a list whose status says so, with no read', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    d.readOnly.value = true;
    d.engine.policyChanged();
    await until(() => hub.list('test')?.status.readOnly === true, 'the list that says read-only');
    await d.idle();
    expect(kind.reads).toBe(1);
    expect(lists(hub)).toBe(2);
  });

  it('a result arriving after its link ended changes nothing', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    const held = hub.hold('records');
    const d = start();
    d.connect();
    await held.reached;
    d.drop();
    held.release();
    await sleep(100);
    await d.idle();
    expect(hub.calls('bytes-put')).toHaveLength(0);
    expect(lists(hub)).toBe(1);
    expect(d.engine.syncs('test')).toBe(false);
  });

  it('says a kind is synced only once a list sent on the present link was answered and said it is on', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const held = hub.hold('list');
    const d = start();
    expect(d.engine.syncs('test')).toBe(false);
    d.connect();
    await held.reached;
    expect(d.engine.syncs('test')).toBe(false);
    held.release();
    await until(() => d.engine.syncs('test'), 'the kind synced');
    expect(d.engine.syncs('another')).toBe(false);
    d.drop();
    expect(d.engine.syncs('test')).toBe(false);
    kind.switch(false);
    d.connect();
    await until(() => hub.list('test')?.status.on === false, 'the list that says off');
    await d.idle();
    expect(hub.list('test')).toMatchObject({ form: 'whole', entries: [] });
    expect(hubHolds(hub, kind)).toEqual({});
    expect(d.engine.syncs('test')).toBe(false);
  });
});

// docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 1: what a terminal's line may name
describe('the site a kind shows on', () => {
  const MINUTE = 60_000;
  const SITE = 'fleet.test';
  /** A daemon given two kinds, both synced on a link that names a site; `site`: what a beat reads of each. */
  async function shown() {
    const { root, hub, stateDir, kind } = await world();
    const other = new TestKind(join(root, 'other'), { name: 'other' });
    kind.write('t1', task());
    other.write('q1', task());
    hub.sites = [SITE];
    let clock = Date.parse('2026-12-31T10:00:00.000Z');
    const d = daemon(stateDir, hub, [kind, other], { now: () => clock });
    cleanups.push(() => d.stop());
    const site = () => [d.engine.site('test'), d.engine.site('other')];
    expect(site()).toEqual([null, null]);
    d.connect();
    await until(() => d.engine.syncs('test') && d.engine.syncs('other'), 'both kinds synced');
    expect(site()).toEqual([SITE, SITE]);
    return { hub, kind, d, site, pass: (ms: number) => void (clock += ms) };
  }

  it('stands on an idle link however long, through a short loss and the next link’s first list, and for ten minutes once lost', async () => {
    const { hub, d, site, pass } = await shown();
    pass(3 * 60 * MINUTE); // no `store-ask` comes on a link where nothing happens
    expect(site()).toEqual([SITE, SITE]);
    d.drop();
    pass(9 * MINUTE);
    expect(site()).toEqual([SITE, SITE]);
    const list = hub.hold('list');
    d.connect();
    await list.reached; // named, its lists not answered yet
    expect(site()).toEqual([SITE, SITE]);
    list.release();
    await until(() => d.engine.syncs('test') && d.engine.syncs('other'), 'both kinds synced again');
    expect(site()).toEqual([SITE, SITE]);
    d.drop();
    pass(10 * MINUTE);
    expect(site()).toEqual([null, null]);
  });

  it('ends at once for a kind switched off, and for that one alone', async () => {
    const { hub, kind, site } = await shown();
    kind.switch(false);
    kind.changed();
    await until(() => hub.list('test')?.status.on === false, 'the list that says off');
    await until(() => site()[0] === null, 'the end of its site');
    expect(site()).toEqual([null, SITE]);
  });

  it('counts the ten minutes from the loss, whatever was read since: a link that synced and dropped between two looks begins them anew, and a site withdrawn on it is gone', async () => {
    const { hub, d, site, pass } = await shown();
    d.drop();
    pass(9 * MINUTE);
    d.connect();
    await until(() => d.engine.syncs('test') && d.engine.syncs('other'), 'both kinds synced again');
    d.drop();
    pass(9 * MINUTE);
    expect(site()).toEqual([SITE, SITE]);
    hub.sites = [];
    d.connect();
    d.drop();
    expect(site()).toEqual([null, null]);
  });

  it('ends at once where the hub no longer names it, under another enrollment, and for a machine its org no longer lists', async () => {
    const { hub, d, site } = await shown();
    hub.sites = [];
    d.connect();
    expect(site()).toEqual([null, null]);

    const again = await shown();
    again.d.drop();
    expect(again.site()).toEqual([SITE, SITE]);
    const { enrollment } = again.d.state.current;
    again.d.state.current.setEnrollment({ ...enrollment!, credentials: { clientId: 'another', clientSecret: 'word' } });
    expect(again.site()).toEqual([null, null]);

    const removed = await shown();
    const listed = removed.d.state.current.enrollment!;
    removed.d.state.current.setEnrollment({ ...listed, state: 'hub-confirmed' });
    expect(removed.site()).toEqual([null, null]);
  });
});

describe('what is kept across a restart', () => {
  it('a store-synced.json out of shape is nothing held: the next start reads', async () => {
    const { hub, kind, start, stateDir } = await world();
    kind.write('t1', task());
    const first = start();
    first.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await first.idle();
    first.drop();
    await first.stop();
    fs.writeFileSync(join(stateDir, 'store-synced.json'), '{"v": 1, "of": "nothing"}');
    expect(EndpointState.open(stateDir).refusing).toBeNull();
    const second = start();
    second.connect();
    await until(() => kind.reads === 2, 'a read at the start');
  });

  it('an enrollment under another authority moves store-synced.json aside, and the engine holds nothing of the one before', async () => {
    const { hub, kind, start, stateDir } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const state = d.state.current;
    state.claimRecords({ org: 'org-next', hub: ENROLLED.hub, recoveryPub: 'recovery-two' }, Date.now());
    expect(fs.existsSync(join(stateDir, 'store-synced.json'))).toBe(false);
    state.setEnrollment({ ...state.enrollment!, org: 'org-next' });
    state.setOrg({ ...state.org!, org: 'org-next', pinned: { roots: ['root'], recoveryPub: 'recovery-two' } });
    d.engine.enrollmentChanged();
    expect(d.engine.link()).toBeNull();
    expect(d.engine.syncs('test')).toBe(false);
    d.connect();
    await until(() => kind.reads === 2, 'a read under the new enrollment');
    await d.idle();
    expect(JSON.parse(fs.readFileSync(join(stateDir, 'store-synced.json'), 'utf8'))).toMatchObject({ of: { org: 'org-next', recoveryPub: 'recovery-two' } });
  });

  it('an unenrolment moves store-synced.json aside with the enrollment’s other files', async () => {
    const { hub, kind, start, stateDir } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const { aside } = await d.state.current.unenroll(Date.now());
    expect(fs.existsSync(join(stateDir, 'store-synced.json'))).toBe(false);
    expect(fs.existsSync(join(aside, 'store-synced.json'))).toBe(true);
    expect(d.state.current.storeOf()).toBeNull();
  });
});

describe('the review’s findings (M1)', () => {
  it('a file gone between the kind naming it and its upload is a hole, not a failed pass', async () => {
    const { hub, kind, start } = await world();
    kind.file('gone.png', 'a picture removed at once');
    kind.write('t1', task({ files: ['gone.png'] }));
    const open = kind.open.bind(kind);
    kind.open = async (hash) => {
      const path = await open(hash);
      if (path !== null) fs.rmSync(path);
      return path;
    };
    const d = start();
    d.connect();
    await until(() => hub.records('test').length === 1, 'the record');
    await d.idle();
    expect(d.lines.some((l) => l.includes('could not be sent (the kind does not hold it)'))).toBe(true);
    expect(d.lines.some((l) => l.includes('a file was not taken'))).toBe(false);
    expect(hub.calls('bytes-put')).toHaveLength(0);
  });

  it('logs a read that threw by the engine’s own reason, with nothing of the error: not its message, not its name', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    Object.assign(kind.failing, { as: 'throw', times: 1, message: 'unexpected token in "Lighthouse keeper rota"', name: 'ParseError at "Harbour night shift"' });
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the sync after the failed read');
    expect(d.lines.some((l) => l.includes('its read failed;'))).toBe(true);
    expect(d.lines.join('\n')).not.toContain('Lighthouse');
    expect(d.lines.join('\n')).not.toContain('Harbour');
  });

  for (const [form, how] of [['streams', 'a restart'], ['whole', 'a reconnect']] as const) {
    it(`a hole of a ${form} kind kept across ${how} is sent on the new link once its file can be opened, with no read and no spine load`, async () => {
      let loads = 0;
      const { hub, kind, start } = await world({ form, load: async () => void (loads += 1) });
      kind.file('late.png', 'a picture not there yet');
      kind.unopenable.add('late.png');
      kind.write('w1-1', task({ title: 'Message 1', files: ['late.png'], ...(form === 'streams' ? { stream: { project: 'p1', writer: 'w1', seq: 1 } } : {}) }));
      let d = start();
      d.connect();
      await until(() => d.lines.some((l) => l.includes('could not be sent')), 'the record, its file a hole');
      await d.idle();
      expect(allWhole(hub, kind)).toBe(false);
      d.drop();
      // a restart is a daemon that re-executed: a fresh kind over the same directory, which has read nothing
      const now = how === 'a restart' ? new TestKind(kind.dir, { form, load: async () => void (loads += 1) }) : kind;
      if (how === 'a restart') {
        await d.stop();
        d = start({}, now);
      }
      kind.unopenable.delete('late.png');
      d.connect();
      await until(() => lists(hub) === 2, 'the list on the new link');
      await until(() => allWhole(hub, kind), 'the file sent on the new link');
      // a stream's digest is of numbers alone, so its list is answered with nothing wanted; a whole list wants the record
      // that is not whole, and only its hole's file is missing
      expect((hub.calls('list').at(-1)?.answer as { want: unknown[] }).want).toEqual(form === 'streams' ? [] : ['w1-1']);
      expect(kind.reads + (now === kind ? 0 : now.reads)).toBe(1);
      expect(loads).toBe(1);
    });
  }

  it('a stream’s want is checked against its entry’s range and count', () => {
    const kind = new TestKind(join(scratch(cleanups as Array<() => void>), 'kind'), { form: 'streams' });
    for (const seq of [3, 5, 8]) kind.write(`w1-${seq}`, task({ stream: { project: 'p1', writer: 'w1', seq } }));
    const prepared = prepare(kind, kind.peek());
    if ('error' in prepared) throw new Error(prepared.error);
    const list = listOf(prepared.body, 1, 1);
    const answer = (after: number | null, held: number): StoreListAnswer => ({ v: 1, link: 1, list: 1, kind: 'test', form: 'streams', want: [{ project: 'p1', writer: 'w1', after, held }] });
    expect(answers(answer(5, 2), list)).toBe(true);
    expect(answers(answer(null, 0), list)).toBe(true);
    expect(answers(answer(2, 1), list)).toBe(false); // below `from`
    expect(answers(answer(9, 1), list)).toBe(false); // above `to`
    expect(answers(answer(8, 3), list)).toBe(false); // as many as the stream counts: it would want the whole stream
    expect(answers(answer(3, 2), list)).toBe(false); // more than fit between `from` and `after`
  });
});

describe('the review’s findings, fourth round (M3)', () => {
  it('a demotion pauses the link, calling nothing, and a relisting on the same socket goes on syncing', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const state = d.state.current;
    const listed = state.enrollment!;
    // the same enrollment, no longer listed by the head: `hub-confirmed`, on the socket that is still up
    state.setEnrollment({ ...listed, state: 'hub-confirmed' });
    const seen = hub.seen.length;
    kind.write('t2', task({ title: 'Ship it' }));
    kind.changed();
    await sleep(300);
    expect(hub.seen.length).toBe(seen);
    expect(d.lines.some((l) => l.includes('its enrollment is not listed now'))).toBe(true);
    // listed again: no new welcome comes on a live socket, and the link it named goes on
    state.setEnrollment({ ...listed, state: 'org-listed' });
    kind.changed();
    await until(() => mirrors(hub, kind), 'synced again on the same socket');
    expect(d.engine.syncs(kind.name)).toBe(true);
  });
});

// H5 M5's review: an answer to `press?` makes no store call (MS13), so it looks at the link through `peekLink`. The
// engine's own `link()` resumes a paused link it finds listed again, which asks the passes and the press sweep.
describe('a look at the link that changes nothing (H5, MS13)', () => {
  const ask = { t: 'press?', id: '0'.repeat(24), project: 'p1', session: '22222222-2222-4222-8222-222222222222', reply: { key: '22222222-2222-4222-8222-000000000001', text: 'Yes.', at: '2026-12-06T09:00:00.000Z', proof: 'eA' } };
  /** The press check's context as `press?` is judged on it, but for its link: no record is held, so nothing is answered. */
  const held = (link: PressCheckContext['link']) =>
    ({
      ref: () => ENROLLED.ref,
      org: () => null,
      link,
      readOnly: () => false,
      converse: { machineOwners: () => ({ owners: Promise.resolve([]), stands: () => true }), records: { recordOf: () => null, linked: () => false } },
      log: () => {},
    }) as unknown as PressCheckContext;

  it('an ask on a link paused and listed again starts no store request and leaves it paused; the engine’s own look resumes it', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start({ timing: { pollMs: 60_000 } }); // no slow pass looks at the link meanwhile
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const state = d.state.current;
    const listed = state.enrollment!;
    state.setEnrollment({ ...listed, state: 'hub-confirmed' });
    kind.changed(); // a pass meets the enrollment not listed: the link pauses
    await until(() => d.lines.some((l) => l.includes('its enrollment is not listed now')), 'the pause');
    await d.idle();
    hub.wipe(); // the hub lost its copy: a resumed link's owed pass sends the list again
    state.setEnrollment({ ...listed, state: 'org-listed' }); // eligible again, and nothing has looked
    const seen = hub.seen.length;
    expect(d.engine.peekLink()).toMatchObject({ fresh: true });
    expect(await decidePress(ask, held(() => d.engine.peekLink()))).toBeNull();
    await sleep(300);
    expect(hub.seen.length).toBe(seen);
    expect(hub.records(kind.name)).toEqual([]);
    // the control: the same ask on the engine's own look resumes the link, whose owed pass and sweep call the store
    expect(await decidePress(ask, held(() => d.engine.link()))).toBeNull();
    await until(() => mirrors(hub, kind), 'the list sent again once the link resumed');
    expect(hub.seen.length).toBeGreaterThan(seen);
  });
});

describe('the branch review (M3): a file a stream record lacks is owed until it is sent', () => {
  const at = (seq: number, files: string[]) => task({ title: `Message ${seq}`, stream: { project: 'p1', writer: 'w1', seq }, files });

  it('a pass asked for while its files go, which the upload yields to, still sends the file left', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    kind.file('a.png', 'the first picture');
    kind.file('b.png', 'the second picture');
    kind.write('w1-1', at(1, ['a.png']));
    kind.write('w1-2', at(2, ['b.png']));
    const held = hub.hold('bytes-put');
    const d = start();
    d.connect();
    await held.reached;
    kind.changed(); // a pass asked for: the upload yields to it before the second file
    held.release();
    await until(() => mirrors(hub, kind), 'both records whole');
  });

  it('a records answer lost after the hub took its stream record still sends the record’s file', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    kind.file('a.png', 'the first picture');
    kind.write('w1-1', at(1, ['a.png']));
    hub.fault('records', 'lose'); // taken, its answer lost: the next list wants nothing of the stream
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the record whole');
  });

  it('a hole two stream records lack stays while either names it', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    kind.file('c.png', 'the picture');
    kind.unopenable.add('c.png'); // named by both, and not to be opened yet
    kind.write('w1-1', at(1, ['c.png']));
    kind.write('w1-2', at(2, ['c.png']));
    const d = start();
    d.connect();
    await until(() => Object.keys(hubHolds(hub, kind)).length === 2, 'both records taken, their file a hole');
    await d.idle();
    // the record the hole was last noted under goes; the other still lacks the file
    kind.remove('w1-2');
    kind.changed();
    await until(() => !Object.keys(hubHolds(hub, kind)).includes('w1-2'), 'the record removed at the hub');
    await d.idle();
    kind.unopenable.delete('c.png');
    await until(() => mirrors(hub, kind), 'the file sent for the record left');
  });
});

describe('Fleet View FV2’s branch review: nothing goes from a read the source has moved on from', () => {
  /** Each records call's records, by id, with the owners each was sent under. */
  const sentRecords = (hub: StoreHub) =>
    hub.calls('records').flatMap((s) => (s.body as StoreRecordsCall).records.map((r) => ({ id: r.envelope.id, owners: r.envelope.whose.of === 'session' ? r.envelope.whose.owners : null })));
  const listed = (hub: StoreHub) => (hub.list('test') as Extract<StoreList, { form: 'whole' }>).entries.map((e) => e.id);
  // a backoff no test waits out: what happens at once is not a failed pass
  const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };

  it('a record withdrawn between the list’s answer and its upload is not sent, and a fresh pass lists and sends the new read at once', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    kind.write('t2', task({ title: 'Ship it', owners: [OWNER] }));
    const held = hub.hold('list');
    const d = start({ timing: slow });
    d.connect();
    await held.reached;
    // t2 leaves the read while the list is on its way (no watch tells of it)
    kind.remove('t2');
    held.release();
    await until(() => mirrors(hub, kind) && Object.keys(hubHolds(hub, kind)).length === 1, 'the hub holding the new read');
    await d.idle();
    expect(sentRecords(hub).map((r) => r.id)).toEqual(['t1']);
    expect(listed(hub)).toEqual(['t1']);
    expect(kind.reads).toBe(2);
    expect(d.lines.some((l) => l.includes('tried again'))).toBe(false);
  });

  it('a record whose owners narrow between two batches is not sent under the owners it was read with', async () => {
    const { hub, kind, start } = await world();
    const ids = Array.from({ length: STORE_RECORDS_MAX + 2 }, (_, i) => `r${String(i).padStart(3, '0')}`);
    for (const id of ids) kind.write(id, task({ title: `Task ${id}`, owners: [OWNER, OTHER] }));
    const last = ids.at(-1)!;
    const held = hub.hold('records');
    const d = start({ timing: slow });
    d.connect();
    await held.reached;
    // the first batch is on its way; the last record, in the second, narrows to one owner
    kind.write(last, task({ title: `Task ${last}`, owners: [OWNER] }));
    held.release();
    await until(() => mirrors(hub, kind), 'the hub holding the new read');
    await d.idle();
    expect(sentRecords(hub).filter((r) => r.id === last)).toEqual([{ id: last, owners: [OWNER] }]);
    expect(hub.records('test').find((r) => r.id === last)?.record.envelope.whose).toMatchObject({ owners: [OWNER] });
    expect(kind.reads).toBe(2);
    expect(d.lines.some((l) => l.includes('tried again'))).toBe(false);
  });

  it('a source that moves during every upload falls to the backoff after `repass` fresh passes, never passing again at once without end', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    // The stamp includes size and mtime, not content. Grow the file even when writes share a clock tick.
    const read = kind.read.bind(kind);
    kind.read = async () => {
      const answer = await read();
      kind.file('churn.txt', 'x'.repeat(kind.reads));
      return answer;
    };
    const d = start({ timing: { ...slow, repass: 3 } });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('its source moved during each upload')), 'the pass failed');
    await sleep(300);
    await d.idle();
    expect(kind.reads).toBe(4);
    expect(lists(hub)).toBe(4);
    expect(hub.calls('records')).toHaveLength(0);
  });

  it('a stamp that cannot be told before an upload sends nothing more from the read, and waits out the backoff rather than passing again at once', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    const stamp = kind.stamp.bind(kind);
    let unknown = false;
    kind.stamp = async () => (unknown ? null : stamp());
    const held = hub.hold('list');
    const d = start({ timing: slow });
    d.connect();
    await held.reached;
    unknown = true; // from the check before the records on, the kind cannot tell
    held.release();
    await until(() => d.lines.some((l) => l.includes('its stamp could not be told')), 'the pass stopped');
    await sleep(300);
    await d.idle();
    expect(hub.calls('records')).toHaveLength(0);
    expect(hub.calls('bytes-put')).toHaveLength(0);
    expect(lists(hub)).toBe(1);
    expect(kind.reads).toBe(1);
    // a pass asked for while it cannot tell reads and lists, and again sends nothing; then the backoff holds it
    kind.changed();
    await sleep(300);
    await d.idle();
    expect(hub.calls('records')).toHaveLength(0);
    expect(lists(hub)).toBe(2);
    kind.changed();
    await sleep(300);
    await d.idle();
    expect(lists(hub)).toBe(2);
    // once it can tell, the next pass sends what it reads
    unknown = false;
    kind.changed();
    await until(() => mirrors(hub, kind), 'the hub holding the read once the stamp can be told');
  });
});

describe('MAWS #1070: a file is fenced by the stamp once it is open, immediately before its PUT', () => {
  const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };

  /** The kind's stamp, with `at` run once at the first stamp asked after the kind opened a file: the file's fence. */
  function atFence(kind: TestKind, at: () => void): () => boolean {
    const stamp = kind.stamp.bind(kind);
    let fired = false;
    kind.stamp = async () => {
      if (!fired && kind.opened.length > 0) {
        fired = true;
        at();
      }
      return stamp();
    };
    return () => fired;
  }

  it('a record withdrawn between its file opening and the PUT sends nothing of the file, and a fresh pass lists the new read at once', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'], owners: [OWNER] }));
    kind.write('t2', task({ title: 'Ship it' }));
    const fired = atFence(kind, () => {
      kind.remove('t1');
    });
    const d = start({ timing: slow });
    d.connect();
    await until(() => fired() && mirrors(hub, kind) && Object.keys(hubHolds(hub, kind)).length === 1, 'the hub holding the new read');
    await d.idle();
    expect(hub.calls('bytes-put')).toHaveLength(0);
    expect(kind.reads).toBe(2);
    expect(d.lines.some((l) => l.includes('tried again'))).toBe(false);
  });

  it('a source that moves while every file opens falls to the backoff after `repass` vetoes, never opening again at once without end', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    // the check before each file passes; every open moves the stamp before the fence asks it
    const open = kind.open.bind(kind);
    kind.open = async (hash) => {
      const path = await open(hash);
      kind.file('churn.txt', 'x'.repeat(kind.opened.length));
      return path;
    };
    const d = start({ timing: { ...slow, repass: 3 } });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('its source moved while each file opened')), 'the pass failed');
    await sleep(300);
    await d.idle();
    expect(kind.opened).toHaveLength(4);
    expect(hub.calls('bytes-put')).toHaveLength(0);
  });

  it('a hole’s retry whose stamp moves at the fence sends nothing of the file, and the pass it asks for lists the new read', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'], owners: [OWNER] }));
    kind.unopenable.add('f1.png');
    const d = start({ timing: { retry: { firstMs: 100, capMs: 100 } } });
    d.connect();
    await until(() => kind.opened.length === 1 && d.lines.some((l) => l.includes('could not be sent')), 'the file a hole');
    await d.idle();
    kind.opened.length = 0;
    kind.unopenable.delete('f1.png');
    const fired = atFence(kind, () => {
      kind.remove('t1');
    });
    await until(() => fired() && Object.keys(hubHolds(hub, kind)).length === 0, 'the hub holding the new read');
    await sleep(300); // the holes' retry, were one left
    await d.idle();
    expect(hub.calls('bytes-put')).toHaveLength(0);
  });
});

describe('MAWS #1081: a list the hub answers stale-list goes again from a fresh stamp', () => {
  const named = (hub: StoreHub) => hub.calls('list').filter((s) => s.status === 200).map((s) => (s.body as Extract<StoreList, { form: 'whole' }>).entries.map((e) => e.id));
  // a backoff no test waits out: what happens at once is not a failed pass
  const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };

  it('a record withdrawn between a list and its stale-list answer is not named by the list sent again', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    kind.write('t2', task({ title: 'Ship it', owners: [OWNER] }));
    const held = hub.hold('list');
    hub.fault('list', { refused: 'stale-list' });
    const d = start({ timing: slow });
    d.connect();
    await held.reached;
    // t2 leaves the read while the list is on its way, and no watch tells of it
    kind.remove('t2');
    held.release();
    await until(() => mirrors(hub, kind) && Object.keys(hubHolds(hub, kind)).length === 1, 'the hub holding the new read');
    await d.idle();
    expect(hub.calls('list')[0].status).not.toBe(200);
    expect(named(hub)).toEqual([['t1']]);
    expect(hub.calls('records').flatMap((s) => (s.body as StoreRecordsCall).records.map((r) => r.envelope.id))).toEqual(['t1']);
    expect(d.lines.some((l) => l.includes('tried again'))).toBe(false);
  });

  it('a hub that answers every list stale-list while the source moves at every other retry falls to the backoff, the bound held across the passes it asks for', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    // the stamp asked at a pass's start, again before its first retry (unchanged), and again before its second (moved)
    const stamp = kind.stamp.bind(kind);
    let asked = 0;
    kind.stamp = async () => {
      if (++asked % 3 === 0) kind.file('churn.txt', 'x'.repeat(asked));
      return stamp();
    };
    for (let i = 0; i < 50; i += 1) hub.fault('list', { refused: 'stale-list' });
    const d = start({ timing: { ...slow, repass: 3 } });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('tried again')), 'the pass failed');
    await sleep(300);
    await d.idle();
    expect(lists(hub)).toBeLessThanOrEqual(10);
    expect(hub.calls('records')).toHaveLength(0);
  });
});

describe('H5’s M6: a status’s `waits`', () => {
  const member = (n: number) => n.toString(16).padStart(32, '0');
  const read = (on: boolean, waits?: Array<{ owners: string[]; count: number }>) => ({ form: 'whole' as const, status: { on, set: null, ...(waits === undefined ? {} : { waits }) }, records: [] });

  it('is one entry an owner set, the set’s tallies summed, none of 0, in the order of the sets’ names; none past STORE_WAITS_MAX sets', () => {
    expect(waitsOf([])).toEqual([]);
    expect(
      waitsOf([
        { owners: [OTHER], count: 2 },
        { owners: [OWNER], count: 0 },
        { owners: [OWNER, OTHER].sort(), count: 1 },
        { owners: [OTHER], count: 3 },
      ]),
    ).toEqual([
      { owners: [OWNER, OTHER].sort(), count: 1 },
      { owners: [OTHER], count: 5 },
    ]);
    const sets = (n: number) => Array.from({ length: n }, (_, i) => ({ owners: [member(i + 1)], count: 1 }));
    expect(waitsOf(sets(STORE_WAITS_MAX))).toHaveLength(STORE_WAITS_MAX);
    expect(waitsOf(sets(STORE_WAITS_MAX + 1))).toBeUndefined();
    // sets with nothing waiting are not counted against the bound
    expect(waitsOf([...sets(STORE_WAITS_MAX), { owners: [member(999)], count: 0 }])).toHaveLength(STORE_WAITS_MAX);
    // a set with something waiting that is no owner set H0 takes: none at all; with nothing waiting it is no entry
    const tooMany = Array.from({ length: STORE_OWNERS_MAX + 1 }, (_, i) => member(i + 1));
    expect(waitsOf([{ owners: [OWNER], count: 1 }, { owners: tooMany, count: 1 }])).toBeUndefined();
    expect(waitsOf([{ owners: tooMany, count: 0 }])).toEqual([]);
  });

  it('rides a list whose status says on, and is left out of one that says off and of one whose kind said none', () => {
    const kind = new TestKind(join(scratch(cleanups as Array<() => void>), 'kind'));
    const waits = [{ owners: [OWNER], count: 2 }];
    const on = prepare(kind, read(true, waits));
    if ('error' in on) throw new Error(on.error);
    expect(JSON.stringify(on.body.status)).toBe(`{"on":true,"readOnly":false,"set":null,"private":[],"waits":[{"owners":["${OWNER}"],"count":2}]}`);
    const off = prepare(kind, read(false, waits));
    if ('error' in off) throw new Error(off.error);
    expect(off.body.status).not.toHaveProperty('waits');
    const none = prepare(kind, read(true));
    if ('error' in none) throw new Error(none.error);
    expect(JSON.stringify(none.body.status)).toBe('{"on":true,"readOnly":false,"set":null,"private":[]}');
    // a count of 0 is no entry H0 takes: the list is not made
    expect(prepare(kind, read(true, [{ owners: [OWNER], count: 0 }]))).toEqual({ error: 'a list past its bounds or out of shape' });
  });
});
