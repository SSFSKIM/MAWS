// The hosted store's sync on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1; acceptance
// 2 to 4): the engine as the endpoint builds it, over a real state directory, against the hub's double (store-hub.ts)
// held to H0, with the kind made for the test (store-kind.ts). "The hub holds" is read from the double; "the machine
// holds" from the kind's directory, looked at without a read.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { recordDigest, STORE_PRIVATE_MAX, type StoreList, type StorePrivate } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { EndpointState } from '../../src/endpoint/state/store';
import { StoreHub } from './store-hub';
import { TestKind, type KindFile } from './store-kind';
import { daemon, enrolledState, ENROLLED, scratch, sleep, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A machine enrolled, its kind's directory, and the hub's double; `start` is one daemon over that state. */
async function world(options: { form?: 'whole' | 'streams' } = {}) {
  const root = scratch(cleanups as Array<() => void>);
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const kind = new TestKind(join(root, 'kind'), { form: options.form });
  const start = (opts: Parameters<typeof daemon>[3] = {}) => {
    const d = daemon(stateDir, hub, [kind], opts);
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
    kind.file('grew.png', 'a picture');
    kind.write('t1', task({ files: ['grew.png'] }));
    // the record is read with the file as it was; the file then grows before it is opened
    const read = kind.read.bind(kind);
    kind.read = async () => {
      const answer = await read();
      fs.appendFileSync(join(kind.dir, 'files', 'grew.png'), ' and more');
      return answer;
    };
    const d = start();
    d.connect();
    await until(() => hub.records('test').length === 1, 'the record');
    await d.idle();
    expect(hub.calls('bytes-put')).toHaveLength(0);
    expect(allWhole(hub, kind)).toBe(false);
    expect(d.lines.some((l) => l.includes('its size is not its record’s'))).toBe(true);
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
    expect(kind.stamps).toBe(2);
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
