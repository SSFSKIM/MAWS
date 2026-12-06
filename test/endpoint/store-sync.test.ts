// The hosted store's sync on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1; acceptance
// 2 to 4): the engine as the endpoint builds it, over a real state directory, against the hub's double (store-hub.ts)
// held to H0, with the kind made for the test (store-kind.ts). "The hub holds" is read from the double; "the machine
// holds" from the kind's directory, looked at without a read.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { recordDigest, STORE_OWNERS_MAX, STORE_PRIVATE_MAX, STORE_RECORDS_MAX, STORE_WAITS_MAX, type StoreList, type StoreListAnswer, type StorePrivate, type StoreRecordsCall } from 'org-protocol';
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

  it('a stream the hub holds fewer of, with a stranger below the highest, ends equal', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    const at = (seq: number) => task({ title: `Message ${seq}`, stream: { project: 'p1', writer: 'w1', seq } });
    for (const seq of [1, 3]) kind.write(`w1-${seq}`, at(seq));
    const d = start();
    d.connect();
    await until(() => Object.keys(hubHolds(hub, kind)).length === 2, 'the first sync');
    await d.idle();
    kind.write('w1-2', at(2));
    kind.write('w1-4', at(4));
    kind.changed();
    await until(() => mirrors(hub, kind), 'the stream equal');
    await d.idle();
    expect(hub.calls('list').at(-1)?.answer).toMatchObject({ want: [] });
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

  for (const as of ['throw', 'null'] as const) {
    it(`sends no list from a read that ${as === 'throw' ? 'throws' : 'answers null'}, and the copy stands until one is whole`, async () => {
      const { hub, kind, start } = await world();
      kind.write('t1', task());
      const d = start();
      d.connect();
      await until(() => mirrors(hub, kind), 'the first sync');
      await d.idle();
      Object.assign(kind.failing, { as, times: 1_000 });
      kind.write('t2', task({ title: 'Ship it' }));
      kind.changed();
      await sleep(300);
      expect(lists(hub)).toBe(1);
      expect(Object.keys(hubHolds(hub, kind))).toEqual(['t1']);
      kind.failing.times = 0;
      await until(() => mirrors(hub, kind), 'the copy once a read is whole');
    });
  }

  it('sends no list from a read past the list’s bounds, logged once a stamp', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    kind.privates = Array.from({ length: STORE_PRIVATE_MAX + 1 }, (_, i): StorePrivate => ({ owners: [i.toString(16).padStart(32, '0')], count: 1, notices: [] }));
    kind.write('t2', task({ title: 'Ship it' }));
    kind.changed();
    await sleep(300);
    expect(lists(hub)).toBe(1);
    expect(kind.reads).toBeGreaterThan(2);
    expect(d.lines.filter((l) => l.includes('makes no list'))).toHaveLength(1);
    kind.privates = [];
    await until(() => mirrors(hub, kind), 'the list once the read is within its bounds');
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

  it('takes a list’s answer wanting a record the list did not name as a failed call', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    hub.rewrite('list', (answer) => ({ ...(answer as object), want: ['t1', 'ghost'] }));
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind) && lists(hub) === 2, 'the list sent again');
    await d.idle();
    expect(hub.calls('records')).toHaveLength(1);
    expect(d.lines.some((l) => l.includes('names what it did not send'))).toBe(true);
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

  it('a change during a file’s upload sends the next list before the next file', async () => {
    const { hub, kind, start } = await world();
    kind.file('a.png', 'the first picture');
    kind.file('b.png', 'the second picture');
    kind.write('t1', task({ files: ['a.png', 'b.png'] }));
    const held = hub.hold('bytes-put');
    const d = start();
    d.connect();
    await held.reached;
    kind.write('t2', task({ title: 'Ship it' }));
    kind.changed();
    held.release();
    await until(() => mirrors(hub, kind), 'both lists and both files');
    await d.idle();
    const order = hub.seen.filter((s) => s.call === 'list' || s.call === 'bytes-put').map((s) => s.call);
    expect(order).toEqual(['list', 'bytes-put', 'list', 'bytes-put']);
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

  it('a store-synced.json made under another authority is nothing held: the next start reads', async () => {
    const { hub, kind, start, stateDir } = await world();
    kind.write('t1', task());
    const first = start();
    first.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await first.idle();
    first.drop();
    await first.stop();
    const path = join(stateDir, 'store-synced.json');
    const file = JSON.parse(fs.readFileSync(path, 'utf8')) as { of: { org: string } };
    file.of.org = 'org-before';
    fs.writeFileSync(path, JSON.stringify(file));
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
  it('a forced list that failed after a list had finished is not sent again at once by a restarted engine', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const first = start();
    first.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await first.idle();
    first.drop();
    await first.stop();
    const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };
    hub.fault('list', 'fail');
    const second = start({ timing: slow });
    second.connect();
    await until(() => lists(hub) === 2, 'the list that failed');
    await second.idle();
    second.drop();
    await second.stop();
    const third = start({ timing: slow });
    third.connect();
    await sleep(200);
    await third.idle();
    expect(lists(hub)).toBe(2);
    expect(kind.reads).toBe(1);
  });

  it('a read put off for a want of only holes is made once its deadline comes, however many passes found nothing meanwhile', async () => {
    const { hub, kind, start } = await world();
    kind.file('bad.png', 'cannot be opened');
    kind.unopenable.add('bad.png');
    kind.write('t1', task({ files: ['bad.png'] }));
    const timing = { retry: { firstMs: 400, capMs: 400 } };
    const d = start({ timing });
    d.connect();
    await until(() => hub.records('test').length === 1, 'the record, its file a hole');
    await d.idle();
    // the hub loses the record; on the next link it wants it, and only its hole's file is known to be missing
    hub.lose('test', 't1');
    d.drop();
    const { ask } = d.connect();
    expect(ask.lists).toBe(false);
    await until(() => lists(hub) === 2, 'the list on the new link');
    // passes that change nothing, before the deadline
    for (let i = 0; i < 5; i++) {
      kind.changed();
      await sleep(30);
    }
    expect(kind.reads).toBe(1);
    await until(() => hub.records('test').length === 1, 'the record sent again from a read', 5_000);
    expect(kind.reads).toBe(2);
  });

  it('tries a hole in the kind’s queue: one file moves at a time', async () => {
    const { hub, kind, start } = await world();
    kind.file('late.png', 'a picture not there yet');
    kind.unopenable.add('late.png');
    kind.write('t1', task({ files: ['late.png'] }));
    const d = start({ timing: { retry: { firstMs: 300, capMs: 300 } } });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('could not be sent')), 'the record, its file a hole');
    kind.unopenable.delete('late.png');
    const held = hub.hold('bytes-put');
    kind.file('big.png', 'a second picture');
    kind.write('t2', task({ title: 'Ship it', files: ['big.png'] }));
    kind.changed();
    await held.reached;
    await sleep(600); // the hole's timer comes while the pass's file is on its way
    held.release();
    await until(() => mirrors(hub, kind), 'both files');
    expect(hub.peakPuts).toBe(1);
  });

  it('sends files in the order the records were sent, whatever order the answer gave', async () => {
    const { hub, kind, start } = await world();
    const a = kind.file('a.png', 'the first picture');
    const b = kind.file('b.png', 'the second picture');
    kind.write('t1', task({ files: ['a.png'] }));
    kind.write('t2', task({ title: 'Ship it', files: ['b.png'] }));
    hub.rewrite('records', (answer) => ({ ...(answer as object), records: [...(answer as { records: unknown[] }).records].reverse() }));
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'both files');
    await d.idle();
    expect(hub.calls('bytes-put').map((s) => s.body)).toEqual([a, b]);
  });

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

  it('a file the hub answers bad-shape is the call’s: retried from the backoff, and sent', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    hub.fault('bytes-put', { refused: 'bad-shape' });
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the file sent again');
    expect(d.lines.some((l) => l.includes('a file was not taken'))).toBe(true);
    expect(d.lines.some((l) => l.includes('could not be sent'))).toBe(false);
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

  for (const [form, how] of [['streams', 'a reconnect'], ['streams', 'a restart'], ['whole', 'a reconnect'], ['whole', 'a restart']] as const) {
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

  it('a stream’s want is held to the entry it answers: an `after` outside its range is a failed call, and nothing is read or sent for it', async () => {
    const { hub, kind, start } = await world({ form: 'streams' });
    for (const seq of [1, 2, 3]) kind.write(`w1-${seq}`, task({ title: `Message ${seq}`, stream: { project: 'p1', writer: 'w1', seq } }));
    hub.rewrite('list', (answer) => ({ ...(answer as object), want: [{ project: 'p1', writer: 'w1', after: 9, held: 1 }] }));
    const d = start();
    d.connect();
    await until(() => lists(hub) >= 2 && mirrors(hub, kind), 'the list sent again after its backoff');
    expect(d.lines.some((l) => l.includes('names what it did not send'))).toBe(true);
    expect(hub.seen.findIndex((s) => s.call === 'records')).toBeGreaterThan(hub.seen.findIndex((s) => s.call === 'list'));
    expect(hub.calls('records').every((s) => (s.body as { list: number }).list !== 1)).toBe(true);
  });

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

  it('makes no list where two streams name one record id', () => {
    const kind = new TestKind(join(scratch(cleanups as Array<() => void>), 'kind'), { form: 'streams' });
    kind.write('a', task({ stream: { project: 'p1', writer: 'w1', seq: 1 } }));
    kind.write('b', task({ stream: { project: 'p1', writer: 'w2', seq: 1 } }));
    const read = kind.peek();
    if (read.form !== 'streams') throw new Error('a streams read');
    read.streams[1].records[0].envelope.id = read.streams[0].records[0].envelope.id;
    expect(prepare(kind, read)).toEqual({ error: 'two records under one id' });
  });

  it('a store-synced.json that is not private, or not a file, is nothing held, and the state opens', async () => {
    const { hub, kind, start, stateDir } = await world();
    kind.write('t1', task());
    const first = start();
    first.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await first.idle();
    first.drop();
    await first.stop();
    const path = join(stateDir, 'store-synced.json');
    fs.chmodSync(path, 0o644);
    const open = EndpointState.open(stateDir);
    expect(open.refusing).toBeNull();
    expect(open.storeSynced(open.storeOf()!)).toBeNull();
    fs.rmSync(path);
    fs.mkdirSync(path);
    expect(EndpointState.open(stateDir).refusing).toBeNull();
    fs.rmdirSync(path);
    const second = start();
    second.connect();
    await until(() => kind.reads === 2, 'a read at the start');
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

  it('a hub that asks for its lists while the link is paused gets them once it is listed again, the kind unchanged', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const d = start({ timing: { pollMs: 100 } }); // the slow pass: the look that sees the relisting
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const state = d.state.current;
    const listed = state.enrollment!;
    state.setEnrollment({ ...listed, state: 'hub-confirmed' });
    // the hub lost its copy and says so while the enrollment is not listed: its forced pass meets the pause
    hub.wipe();
    const seen = hub.seen.length;
    d.engine.asked(hub.ask({ lists: true }));
    await sleep(300);
    expect(hub.seen.length).toBe(seen);
    expect(hub.records(kind.name)).toEqual([]);
    state.setEnrollment({ ...listed, state: 'org-listed' });
    await until(() => mirrors(hub, kind), 'the list sent again, though nothing of the kind moved');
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

describe('the branch re-review (M3)', () => {
  it('writes store-synced.json once for a refill of records that bring no file, not once a batch', async () => {
    const { hub, kind, start } = await world();
    for (const id of ['t1', 't2', 't3']) kind.write(id, task({ title: `Task ${id}` }));
    const d = start();
    d.connect();
    await until(() => mirrors(hub, kind), 'the first sync');
    await d.idle();
    const state = d.state.current;
    const write = state.setStoreSynced.bind(state);
    let writes = 0;
    state.setStoreSynced = (...args) => {
      writes += 1;
      return write(...args);
    };
    hub.wipe();
    d.engine.asked(hub.ask({ lists: true }));
    await until(() => mirrors(hub, kind), 'the refill');
    await d.idle();
    expect(writes).toBe(1);
  });
});

describe('Fleet View FV2’s branch review: nothing goes from a read the source has moved on from', () => {
  /** Each records call's records, by id, with the owners each was sent under. */
  const sentRecords = (hub: StoreHub) =>
    hub.calls('records').flatMap((s) => (s.body as StoreRecordsCall).records.map((r) => ({ id: r.envelope.id, owners: r.envelope.whose.of === 'session' ? r.envelope.whose.owners : null })));
  const listed = (hub: StoreHub) => (hub.list('test') as Extract<StoreList, { form: 'whole' }>).entries.map((e) => e.id);
  // a backoff no test waits out: what happens at once is not a failed pass
  const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };

  it('a record turned private between the list’s answer and its upload is not sent, and a fresh pass lists and sends the new read at once', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    kind.write('t2', task({ title: 'Ship it', owners: [OWNER] }));
    const held = hub.hold('list');
    const d = start({ timing: slow });
    d.connect();
    await held.reached;
    // t2 turns private while the list is on its way: it leaves the read and is counted (no watch tells of it)
    kind.remove('t2');
    kind.privates = [{ owners: [OWNER], count: 1, notices: [] }];
    held.release();
    await until(() => mirrors(hub, kind) && Object.keys(hubHolds(hub, kind)).length === 1, 'the hub holding the new read');
    await d.idle();
    expect(sentRecords(hub).map((r) => r.id)).toEqual(['t1']);
    expect(listed(hub)).toEqual(['t1']);
    expect(hub.list('test')?.status.private).toEqual(kind.privates);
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

  it('a file held back for a stamp that cannot be told is not sent by its hole’s retry either, until a list is made at a stamp told', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    const stamp = kind.stamp.bind(kind);
    let unknown = false;
    kind.stamp = async () => (unknown ? null : stamp());
    const held = hub.hold('records');
    // the holes' retry and the pass's backoff both come within the test
    const d = start({ timing: { retry: { firstMs: 150, capMs: 150 } } });
    d.connect();
    await held.reached;
    unknown = true; // the record goes; the check before its file cannot tell
    held.release();
    await until(() => d.lines.some((l) => l.includes('its stamp could not be told')), 'the file held back');
    await sleep(700); // several of the holes' retries and of the pass's
    expect(hub.calls('records')).toHaveLength(1);
    expect(hub.calls('bytes-put')).toHaveLength(0);
    unknown = false;
    await until(() => mirrors(hub, kind), 'the file sent once the stamp can be told');
  });

  it('a source that moves during every upload falls to the backoff after `repass` fresh passes, never passing again at once without end', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    // every read moves the stamp: the source changes faster than a round trip
    const read = kind.read.bind(kind);
    kind.read = async () => {
      const answer = await read();
      kind.file('churn.txt', `read ${kind.reads}`);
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

  it('a record turned private between its file opening and the PUT sends nothing of the file, and a fresh pass lists the new read at once', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'], owners: [OWNER] }));
    kind.write('t2', task({ title: 'Ship it' }));
    const fired = atFence(kind, () => {
      kind.remove('t1');
      kind.privates = [{ owners: [OWNER], count: 1, notices: [] }];
    });
    const d = start({ timing: slow });
    d.connect();
    await until(() => fired() && mirrors(hub, kind) && Object.keys(hubHolds(hub, kind)).length === 1, 'the hub holding the new read');
    await d.idle();
    expect(hub.calls('bytes-put')).toHaveLength(0);
    expect(hub.list('test')?.status.private).toEqual(kind.privates);
    expect(kind.reads).toBe(2);
    expect(d.lines.some((l) => l.includes('tried again'))).toBe(false);
  });

  it('a stamp that cannot be told at the fence sends nothing of the file, and waits out the backoff', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    const stamp = kind.stamp.bind(kind);
    let unknown = false;
    kind.stamp = async () => {
      if (kind.opened.length > 0) unknown = true;
      return unknown ? null : stamp();
    };
    const d = start({ timing: slow });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('its stamp could not be told')), 'the file held back');
    await sleep(300);
    await d.idle();
    expect(kind.opened).toHaveLength(1);
    expect(hub.calls('records')).toHaveLength(1);
    expect(hub.calls('bytes-put')).toHaveLength(0);
  });

  it('a source that moves while every file opens falls to the backoff after `repass` vetoes, never opening again at once without end', async () => {
    const { hub, kind, start } = await world();
    kind.file('f1.png', 'a picture');
    kind.write('t1', task({ files: ['f1.png'] }));
    // the check before each file passes; every open moves the stamp before the fence asks it
    const open = kind.open.bind(kind);
    kind.open = async (hash) => {
      const path = await open(hash);
      kind.file('churn.txt', `open ${kind.opened.length}`);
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
      kind.privates = [{ owners: [OWNER], count: 1, notices: [] }];
    });
    await until(() => fired() && Object.keys(hubHolds(hub, kind)).length === 0, 'the hub holding the new read');
    await sleep(300); // the holes' retry, were one left
    await d.idle();
    expect(hub.calls('bytes-put')).toHaveLength(0);
    expect(hub.list('test')?.status.private).toEqual(kind.privates);
  });
});

describe('MAWS #1081: a list the hub answers stale-list or list-reused goes again from a fresh stamp', () => {
  const named = (hub: StoreHub) => hub.calls('list').filter((s) => s.status === 200).map((s) => (s.body as Extract<StoreList, { form: 'whole' }>).entries.map((e) => e.id));
  // a backoff no test waits out: what happens at once is not a failed pass
  const slow = { retry: { firstMs: 60_000, capMs: 60_000 } };

  for (const refused of ['stale-list', 'list-reused'] as const) {
    it(`a record turned private between a list and its ${refused} answer is not named by the list sent again`, async () => {
      const { hub, kind, start } = await world();
      kind.write('t1', task());
      kind.write('t2', task({ title: 'Ship it', owners: [OWNER] }));
      const held = hub.hold('list');
      hub.fault('list', { refused });
      const d = start({ timing: slow });
      d.connect();
      await held.reached;
      // t2 turns private while the list is on its way, and no watch tells of it
      kind.remove('t2');
      kind.privates = [{ owners: [OWNER], count: 1, notices: [] }];
      held.release();
      await until(() => mirrors(hub, kind) && Object.keys(hubHolds(hub, kind)).length === 1, 'the hub holding the new read');
      await d.idle();
      expect(hub.calls('list')[0].status).not.toBe(200);
      expect(named(hub)).toEqual([['t1']]);
      expect(hub.list('test')?.status.private).toEqual(kind.privates);
      expect(hub.calls('records').flatMap((s) => (s.body as StoreRecordsCall).records.map((r) => r.envelope.id))).toEqual(['t1']);
      expect(d.lines.some((l) => l.includes('tried again'))).toBe(false);
    });
  }

  it('a hub that answers every list stale-list, the source still, is sent the list `repass` times again and then the backoff holds it', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    for (let i = 0; i < 10; i += 1) hub.fault('list', { refused: 'stale-list' });
    const d = start({ timing: { ...slow, repass: 3 } });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('the hub answered its list stale-list') && l.includes('tried again')), 'the pass failed');
    await sleep(300);
    await d.idle();
    expect(lists(hub)).toBe(4);
    expect(kind.reads).toBe(1);
  });

  it('a hub that answers every list stale-list while the source moves at every other retry falls to the backoff, the bound held across the passes it asks for', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    // the stamp asked at a pass's start, again before its first retry (unchanged), and again before its second (moved)
    const stamp = kind.stamp.bind(kind);
    let asked = 0;
    kind.stamp = async () => {
      if (++asked % 3 === 0) kind.file('churn.txt', `stamp ${asked}`);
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

  it('a hub that answers every list stale-list while the source moves at each read falls to the backoff after `repass` fresh passes', async () => {
    const { hub, kind, start } = await world();
    kind.write('t1', task());
    const read = kind.read.bind(kind);
    kind.read = async () => {
      const answer = await read();
      kind.file('churn.txt', `read ${kind.reads}`);
      return answer;
    };
    for (let i = 0; i < 10; i += 1) hub.fault('list', { refused: 'stale-list' });
    const d = start({ timing: { ...slow, repass: 3 } });
    d.connect();
    await until(() => d.lines.some((l) => l.includes('tried again')), 'the pass failed');
    await sleep(300);
    await d.idle();
    expect(kind.reads).toBe(4);
    expect(lists(hub)).toBe(4);
    expect(hub.calls('records')).toHaveLength(0);
  });
});

describe('H5’s M6: a status’s `waits`', () => {
  const member = (n: number) => n.toString(16).padStart(32, '0');
  const read = (on: boolean, waits?: Array<{ owners: string[]; count: number }>) => ({ form: 'whole' as const, status: { on, set: null, private: [], ...(waits === undefined ? {} : { waits }) }, records: [] });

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
