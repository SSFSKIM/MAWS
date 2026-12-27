// The Fleet page's snapshot, its channel lines and its one model call (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// acceptance 3, 5 and 11), over stand-ins for what main reads. `peers.test.ts` holds the joins themselves.
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import type { OrgRows, RemoteRow } from '@shared/ipc/schema/org';
import type { SessionRecord } from '@shared/graph/session';
import type { MachineRef } from '@shared/machine/ref';
import type { SminosRow, WireListingRead } from '@shared/peers/model';
import type { ChannelOutcome, FleetRead } from '@shared/teams/model';
import type { SharedListing } from '../peers';
import { joinsOf } from '../peers/projection';
import { startFleet, type FleetDeps } from './index';

const LOCAL = 'local-machine-ref-0001' as MachineRef;
const VM = 'vm-machine-ref-000002' as MachineRef;
const ids = (n: number) => `6d000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LEAD, MEMBER, FAR, BEFORE] = [ids(1), ids(2), ids(3), ids(4)];
const KEY = '11111111-0000-4000-8000-000000000001';

const row = (session: string, fields: Partial<SminosRow> = {}): SminosRow => ({ session, alias: 'a', former: [], kind: 'seat', opened: 'spawned', thread: ids(90), origin: { kind: 'terminal' }, state: 'idle', machine: 'thismac', local: true, charge: 'work', charge_session: session, seat: null, ...fields });
const by = (spawnerSession: string | null): Partial<SminosRow> => ({ origin: { kind: 'sminos-spawn', spawnerSession } });
const said = (session: string, at = '2026-12-27T10:00:00.000Z'): Partial<SminosRow> => ({ summary: { doing: 'Measuring', made: '', next: '' }, summary_session: session, summary_at: at });
const far = (session: string): RemoteRow => ({ machine: VM, session, lane: 'A', state: 'idle', title: 't', owners: [], project: null, orgKey: null, availability: 'foreign_held', revision: 1, issued: '2026-12-04T00:00:00.000Z', mine: true });
const record = (appId: string, engineSessionId: string, kind: 'terminal' | 'self' | 'none' = 'terminal'): SessionRecord => ({ appId, engineSessionId, holder: { kind } }) as unknown as SessionRecord;

function engine() {
  const calls: { argv: readonly string[]; input: string; end(out: string): void }[] = [];
  const spawn: NonNullable<FleetDeps['spawn']> = (_program, argv) => {
    const child = Object.assign(new EventEmitter(), { pid: 900 + calls.length, stdout: new EventEmitter(), stderr: new EventEmitter() });
    const stdin = Object.assign(new EventEmitter(), {
      end: (input: string) => calls.push({ argv, input, end: (out) => { child.stdout.emit('data', Buffer.from(out)); child.emit('close', 0); } }),
    });
    return Object.assign(child, { stdin }) as unknown as ChildProcess;
  };
  return { calls, spawn };
}

function scene(first: SminosRow[]) {
  const at = { listing: { ok: true, readAt: 'now', sminos: '1', rows: first } as WireListingRead, held: [] as RemoteRow[], gate: null as Promise<void> | null, press: [] as ({ ok: true; value: ChannelOutcome } | 'lost')[], asked: 0 };
  const records: SessionRecord[] = [];
  const listeners = new Set<Parameters<SharedListing['onRaised']>[0]>();
  const recorded = new Set<(id: string, r: SessionRecord | null) => void>();
  const handlers = new Map<string, (input: never, context: never) => unknown>();
  const emitted: { revision: number; reader: boolean }[] = [];
  const calls: { name: string; input: unknown }[] = [];
  const model = engine();
  const refOf = (name: string) => (name === 'vm-b' ? VM : null);
  const fleet = startFleet({
    local: LOCAL,
    shared: {
      watch: () => {},
      async listing() {
        at.asked += 1;
        const { listing } = at;
        await at.gate;
        return listing;
      },
      joins: (resolve) => joinsOf({ local: LOCAL, records, held: at.held as OrgRows['rows'], remote: [], refOf: resolve }),
      refOf: async () => refOf,
      onRaised: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    },
    view: { records: () => records, on: ((_event: string, listener: (id: string, r: SessionRecord | null) => void) => (recorded.add(listener), () => void recorded.delete(listener))) as FleetDeps['view']['on'] },
    invoke: (async (name: string, input: unknown) => {
      calls.push({ name, input });
      if (name === 'fleet.channels') return { ok: true, value: { channels: (input as { ids: string[] }).ids.map((id) => ({ id, name: `#${id}` })) } };
      if (name === 'session.recentTurns') return { ok: true, value: { turns: [{ prompt: { text: 'Read @notes.md', at: 't' }, answer: { text: 'Done.', at: 't' }, toolCalls: 2 }], earlier: false, source: 'transcript' } };
      if (name !== 'fleet.press') return { ok: true, value: undefined };
      const answer = at.press.shift();
      return answer === 'lost' ? { ok: false, error: { code: 'timeout', message: '' } } : answer;
    }) as FleetDeps['invoke'],
    engine: async () => ({ ok: true, engine: { bin: '/engine', route: 'machine', relayUrl: '' } }),
    captured: async () => ({ PATH: '/bin', HOME: '/home' }),
    spawn: model.spawn,
    emit: (payload) => void emitted.push(payload),
    register: ((name: string, handler: (input: never, context: never) => unknown) => void handlers.set(name, handler)) as FleetDeps['register'],
    log: () => {},
  });
  const client = { id: 'w', onGone: () => () => {} } as unknown as ClientRef;
  const ask = (name: string, input: unknown = undefined, target = LOCAL) => handlers.get(name)!(input as never, { client, target } as never);
  return {
    at, records, emitted, calls, fleet, model, ask,
    watch: () => ask('fleet.watch', { on: true }),
    read: async () => (await ask('fleet.read')) as FleetRead,
    raise: (moved: { rows: boolean; reader: boolean }) => [...listeners].forEach((listener) => listener(moved)),
    /** The listing moved: read, and projected. */
    async moved(rows: SminosRow[]) {
      at.listing = { ok: true, readAt: 'later', sminos: '1', rows };
      const { asked } = at;
      [...listeners].forEach((listener) => listener({ rows: true, reader: false }));
      await vi.waitFor(() => expect(at.asked).toBeGreaterThan(asked));
    },
    line: (session = LEAD, target = LOCAL) => ask('fleet.channel', { appSessionId: 'app-lead', session, line: { op: 'join', channel: 'c', key: KEY } }, target) as Promise<ChannelOutcome>,
  };
}
const of = (read: FleetRead, id: string) => read.sessions.find((session) => session.session === id);
const LEADS = `${LOCAL}/app-lead`;
const MEMBERS = `${LOCAL}/app-member`;

describe('the snapshot', () => {
  it('gives a word only where the session that wrote it may be seen, a predecessor among them', async () => {
    const s = scene([row(LEAD, { former: [BEFORE], charge_session: BEFORE, ...said(BEFORE) }), row(MEMBER, { ...by(LEAD), ...said(MEMBER), charge_session: undefined })]);
    s.records.push(record('app-lead', LEAD), record('app-member', MEMBER));
    s.watch();
    const read = await s.read();
    expect(of(read, LEADS)).toMatchObject({ words: null, former: [] });
    expect(of(read, MEMBERS)).toMatchObject({ spawner: LEADS, words: { charge: '', doing: 'Measuring' } });
    s.records.push(record('app-before', BEFORE, 'none'));
    expect(of(await s.read(), LEADS)).toMatchObject({ words: { charge: 'work', doing: 'Measuring' }, former: [`${LOCAL}/app-before`] });
  });

  it('drops a row, its words and its edges with the share, from what is kept and from an answer under way', async () => {
    const s = scene([row(FAR, { local: false, machine: 'vm-b', channels: ['c1'], ...said(FAR) }), row(MEMBER, { ...by(FAR), by_machine: 'vm-b' })]);
    s.records.push(record('app-member', MEMBER));
    s.at.held = [far(FAR)];
    s.watch();
    expect(of(await s.read(), MEMBERS)?.spawner).toBe(`${VM}/${FAR}`);
    await vi.waitFor(async () => expect((await s.read()).channels).toEqual([{ id: 'c1', name: '#c1' }]));
    s.emitted.length = 0;
    const under = s.read();
    s.at.held = [];
    s.raise({ rows: false, reader: true });
    for (const read of [await under, await s.read()]) expect(read).toMatchObject({ known: true, sessions: [{ session: MEMBERS, spawner: null }], channels: [] });
    expect(s.emitted).toEqual([{ revision: expect.any(Number), reader: true }]);
  });

  it('has the name of a channel whose session is known only after the listing', async () => {
    const s = scene([row(LEAD, { channels: ['c1'] })]);
    s.watch();
    expect(await s.read()).toMatchObject({ sessions: [], channels: [] });
    s.records.push(record('app-lead', LEAD));
    await s.read();
    await vi.waitFor(async () => expect((await s.read()).channels).toEqual([{ id: 'c1', name: '#c1' }]));
  });

  it('keeps the teams through a failed read, and has none before a good one', async () => {
    const good = [row(LEAD), row(MEMBER, by(LEAD))];
    const s = scene(good);
    s.records.push(record('app-lead', LEAD), record('app-member', MEMBER));
    s.at.listing = { ok: false, why: 'too-old', detail: '' };
    s.watch();
    expect((await s.read()).known).toBe(false);
    await s.moved(good);
    await vi.waitFor(async () => expect(of(await s.read(), MEMBERS)?.spawner).toBe(LEADS));
    s.at.listing = { ok: false, why: 'failed', detail: '' };
    s.raise({ rows: true, reader: false });
    await vi.waitFor(() => expect(s.at.asked).toBe(3));
    expect(of(await s.read(), MEMBERS)?.spawner).toBe(LEADS);
  });

  it('tells no change where a new listing differs only in how old its words are', async () => {
    const s = scene([row(LEAD, said(LEAD))]);
    s.records.push(record('app-lead', LEAD));
    s.watch();
    const { revision } = await s.read();
    await s.moved([row(LEAD, said(LEAD, '2026-12-27T10:00:07.000Z'))]);
    expect((await s.read()).revision).toBe(revision);
    await s.moved([row(LEAD, said(LEAD, '2026-12-27T11:00:00.000Z'))]);
    await vi.waitFor(async () => expect((await s.read()).revision).toBe(revision + 1));
  });

  it('leads by the record of a spawner that has ended, which no row holds any more', async () => {
    const s = scene([row(MEMBER, by(LEAD))]);
    s.records.push(record('app-lead', LEAD, 'none'), record('app-member', MEMBER));
    s.watch();
    expect(of(await s.read(), MEMBERS)?.spawner).toBe(LEADS);
  });
});

describe('a channel’s line', () => {
  it('goes again as it was where its answer was lost, and a refusal then is not told as one', async () => {
    const s = scene([]);
    s.records.push(record('app-lead', LEAD));
    s.at.press = ['lost', { ok: true, value: { is: 'done', words: 'in' } }];
    expect((await s.line()).is).toBe('done');
    const sent = s.calls.filter(({ name }) => name === 'fleet.press');
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    s.at.press = ['lost', { ok: true, value: { is: 'refused', words: 'moved on' } }];
    expect((await s.line()).is).toBe('unknown');
  });

  it('is sent for no session of another Mac, none MAWS runs, and none that went on in another since it was drawn', async () => {
    const s = scene([]);
    s.records.push(record('app-lead', LEAD));
    expect((await s.line(LEAD, VM)).is).toBe('refused');
    expect((await s.line(BEFORE)).is).toBe('refused');
    s.records[0] = record('app-lead', LEAD, 'self');
    expect((await s.line()).is).toBe('refused');
    expect(s.calls).toEqual([]);
  });
});

describe('where the work stands', () => {
  const result = (over: object) => `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...over })}\n`;
  it('makes one Haiku call a press, joined by another meanwhile, and keeps what it said; a failure is told and keeps nothing', async () => {
    const s = scene([]);
    const presses = [s.ask('fleet.write', { appSessionId: 'app-lead' }), s.ask('fleet.write', { appSessionId: 'app-lead' })];
    await vi.waitFor(() => expect(s.model.calls).toHaveLength(1));
    const [call] = s.model.calls;
    expect(call!.argv[call!.argv.indexOf('--model') + 1]).toBe('haiku');
    expect(call!.input).toContain('Read @ notes.md'); // no file is read for a mention
    call!.end(result({ result: 'The import is done.' }));
    expect(await Promise.all(presses)).toMatchObject([{ ok: true, written: { session: 'app-lead', text: 'The import is done.' } }, { ok: true }]);
    expect(s.calls.filter(({ name }) => name === 'fleet.keep')).toHaveLength(1);
    const again = s.ask('fleet.write', { appSessionId: 'app-lead' });
    await vi.waitFor(() => expect(s.model.calls).toHaveLength(2));
    s.model.calls[1]!.end(result({ is_error: true, subtype: 'error', result: 'Overloaded' }));
    expect(await again).toEqual({ ok: false, why: 'Overloaded' });
    expect(s.calls.filter(({ name }) => name === 'fleet.keep')).toHaveLength(1);
  });
});
