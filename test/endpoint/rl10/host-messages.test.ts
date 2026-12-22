// RL10's hand-over of a `host` message to the message kind's journal (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// M3, "The journal is fed where the channel's is"; MS6's two tests): every sub-less `host` message whose event's kind is
// `message` is handed over with whether it is news (above the durable mark the older road keeps for its writer) and
// whether the endpoint holds its session's record as `private` at that moment, before the mark is read for the older
// road's `wrote`, and whether or not that `wrote` can go. With nothing given to hand it to, the link is today's.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSigningKey } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostMessage } from '../../../src/endpoint/message/journal';
import { EndpointPolicy } from '../../../src/endpoint/policy';
import { Rl10 } from '../../../src/endpoint/rl10/link';
import { EndpointState } from '../../../src/endpoint/state/store';
import { genesis, memberId, newDevice, successor } from '../org-fixtures';
import { FakeSminos } from './fake-sminos';

const P = '7d2b9c40-1f3e-4a6b-8c5d-9e0f1a2b3c4d';
const NAME = 'host';
const S = '22222222-2222-4222-8222-222222222222';
const REF = 'q4Hc2Wv9Kp0Lm8Tr1Xy7Za';
const WRITER = `${NAME}/${S}`;

const dirs: string[] = [];
const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

type Taken = { message: HostMessage; is: { news: boolean; private: boolean } };

/** RL10 over a scratch state, with `messages` where `given`; the older road's `wrote`s kept, each one's `sent` in hand. */
async function served(given = true) {
  const a1 = await newDevice('a1');
  const owner = memberId();
  const machineKey = await generateSigningKey();
  const head = await successor(await genesis('org-messages', owner, a1, await generateSigningKey()), [a1], (s) => {
    s.machines.push({ name: NAME, ref: REF, pub: machineKey.pub, owners: [owner] });
    s.machineNames.push({ name: NAME, ref: REF });
  });
  const dir = fs.mkdtempSync(join(tmpdir(), 'rl10m-'));
  fs.chmodSync(dir, 0o700);
  dirs.push(dir);
  const state = EndpointState.open(dir);
  const taken: Taken[] = [];
  const wrote: Array<{ seq: unknown; sent?: () => void; taken: number }> = [];
  const logs: string[] = [];
  const rl10 = new Rl10({
    stateDir: () => dir,
    build: 'host-messages',
    state: () => state,
    head: () => ({ state: head.state, certificates: { certs: [], retirements: [] } }),
    identity: () => ({ org: 'org-messages', hub: 'http://127.0.0.1:1', name: NAME, ref: REF, enrolled: '2026-12-06T08:00:00.000Z' }),
    key: () => null,
    policy: new EndpointPolicy(() => state),
    hub: { openProject: () => () => {}, send: () => true },
    listings: { report: async () => {}, gone: async () => {}, refresh: async () => {}, listedSessions: () => [] },
    notifier: {
      pendingSet: () => {},
      requestMessage: () => {},
      // what the journal had been handed when the older road was asked
      hostMessage: (m, sent) => void wrote.push({ seq: ((m.body as { event?: { seq?: unknown } }).event ?? {}).seq, ...(sent === undefined ? {} : { sent }), taken: taken.length }),
      forget: () => {},
    },
    machineOwners: async () => [owner],
    dispatch: async () => Promise.reject(new Error('none')),
    ...(given ? { messages: { take: (message: HostMessage, is: Taken['is']) => void taken.push({ message, is }) } } : {}),
    now: Date.now,
    log: (line) => void logs.push(line),
  });
  await rl10.serve();
  closers.push(() => rl10.unserve());
  const info = JSON.parse(fs.readFileSync(join(dir, 'rl10.json'), 'utf8')) as { socket: string; token: string };
  const sminos = await FakeSminos.open(info.socket);
  closers.push(() => sminos.close());
  sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'host-messages' }, policy: { read_only: false, ceiling: 'settings' } });
  const welcome = await sminos.next((f) => f.t === 'welcome', 'the welcome');
  const host = (seq: number, event: Record<string, unknown> = {}, sub: string | null = null) =>
    sminos.send({ t: 'session', message: { project: P, machine: NAME, session: S, kind: 'host', sub, n: null, body: { id: { writer: WRITER, seq }, event: { writer: WRITER, seq, kind: 'message', text: `Report ${seq}.`, from: 'seat', ts: new Date().toISOString(), ...event } } } });
  const member = (record: Record<string, unknown>) => sminos.send({ t: 'member', session: S, alias: 'seat', project: P, lane: 'A', state: 'idle', cwd: '/w', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, ...record });
  return { rl10, sminos, state, taken, wrote, logs, host, member, welcome };
}

describe('the hand-over of a host message to the message journal', () => {
  it('hands each message over as news above the older road’s mark, before that road is asked, and whether or not its `wrote` goes', async () => {
    const { state, taken, wrote, host, welcome } = await served();
    expect(welcome.capabilities).not.toContain('press'); // the journal fed, and no `press?` asked for (M5's)
    state.setHosts({ [P]: { [WRITER]: 2 } });
    host(2); // at the mark: no `wrote`, and not news
    host(3); // above it: news, and its `wrote` asked for, which never goes here
    await expect.poll(() => taken.length).toBe(2);
    expect(taken.map((t) => [t.message.event.seq, t.is])).toEqual([
      [2, { news: false, private: false }],
      [3, { news: true, private: false }],
    ]);
    expect(taken[1]!.message).toMatchObject({ project: P, session: S, event: { writer: WRITER, seq: 3, kind: 'message', text: 'Report 3.' } });
    expect(wrote.map((w) => [w.seq, w.taken])).toEqual([[3, 2]]); // the journal had it first
    expect(state.hosts[P]?.[WRITER]).toBe(2); // the mark moves only once a `wrote` went
  });

  it('says whether the endpoint holds the session’s record as private at that moment', async () => {
    const { rl10, taken, host, member } = await served();
    member({ access: 'private', policyRev: 1 });
    await expect.poll(() => rl10.members.recordOf(S)?.access).toBe('private');
    host(1);
    member({ access: 'org-converse', policyRev: 2 });
    await expect.poll(() => rl10.members.recordOf(S)?.access).toBe('org-converse');
    host(2);
    await expect.poll(() => taken.length).toBe(2);
    expect(taken.map((t) => t.is.private)).toEqual([true, false]);
  });

  it('hands over no event of another kind, nor a message under a subscription', async () => {
    const { taken, wrote, host } = await served();
    host(1, { kind: 'question', text: ['Which one?'] });
    host(2, { kind: 'answered' });
    host(3, {}, 'sub-1');
    host(4);
    await expect.poll(() => taken.length).toBe(1);
    await expect.poll(() => wrote.length).toBeGreaterThan(0);
    expect(taken[0]!.message.event.seq).toBe(4);
  });

  it('with nothing to hand it to, is today’s: the older road is asked, and a `press?` is a frame it does not know, said once', async () => {
    const { wrote, host, sminos, logs, welcome } = await served(false);
    expect(Array.isArray(welcome.capabilities)).toBe(true);
    expect(welcome.capabilities).not.toContain('press');
    host(1);
    await expect.poll(() => wrote.length).toBe(1);
    const ask = { t: 'press?', id: 'ask-1', project: P, session: S, reply: { key: 'k', text: 'yes', at: new Date().toISOString(), proof: 'x' } };
    sminos.send(ask);
    sminos.send({ ...ask, id: 'ask-2' });
    await expect.poll(() => logs.filter((line) => line.includes('`press?`')).length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(logs.filter((line) => line.includes('`press?`'))).toHaveLength(1);
    expect(sminos.received.filter((f) => f.t === 'press')).toEqual([]);
  });
});
