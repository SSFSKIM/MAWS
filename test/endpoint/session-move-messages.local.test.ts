// A moved session's messages on the hosted store (docs/doperpowers/plans/2026-12-27-session-transfer.md, the app part):
// two enrolled endpoints in process on desk-hub's Worker in Miniflare with the store on, each given the `message` kind
// over a stand-in for the words door, a sminos on each one's RL10 socket, and the store's scripted member reading and
// replying as the page does. What the session wrote on the machine it left stays with its owners and still takes a
// reply; what it writes on the new one is read there.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlEncode, keyId, storeIndexPath, storeStreamPath, type PressFate, type StoreIndex, type StoreRead } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { WordsDoor } from '@shared/message-store/reply';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { FakeSminos } from './rl10/fake-sminos';

const PROJECT = '5a1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e60';
const S = '5eed0000-0000-4000-8000-000000000101';
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
let owner: StoreMember;
const cleanups: Array<() => void | Promise<void>> = [];

async function until<T>(check: () => T | Promise<T>, what: string, ms = 20_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** One machine: its endpoint, the lines its words door was handed, and the sminos on it. */
class Machine {
  readonly services: FakeServices = fakeServices();
  readonly endpoint: Endpoint;
  readonly lines: Array<{ key: string; session: string; text: string; press: { at: string; proof: string } }> = [];
  sminos!: FakeSminos;
  #seq = 0;

  constructor(readonly name: string) {
    const door: WordsDoor = {
      doorSet: () => Promise.resolve({ is: 'set', set: 1, acts: ['reply'], token: 'door' }),
      act: (line) => {
        const said = JSON.parse(line) as (typeof this.lines)[number];
        this.lines.push(said);
        const verdict = { v: 1, key: said.key, act: 'reply', verdict: 'applied', delivery: 'running', words: 'Sent.' };
        return Promise.resolve({ started: true, timedOut: false, code: 0, stdout: `${JSON.stringify(verdict)}\n` });
      },
    };
    this.endpoint = createEndpoint({ build: 'move-messages', message: { on: true, door } });
  }

  get ref(): string {
    return this.services.machine.ref;
  }

  async start(): Promise<void> {
    await this.endpoint.start(this.services);
    cleanups.push(() => this.endpoint.stop());
    const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
    const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(org.device.stepUp!.pub)], recoveryPub: org.recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
    const enrolling = this.endpoint.cli('enroll', ['--name', this.name, '--wait', '30', '--json'], code);
    const key = await until(async () => {
      const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
      return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
    }, 'the posted key');
    await org.accept((s) => {
      s.machines.push({ name: this.name, ref: this.ref, pub: key.pub, owners: [org.admin] });
      s.machineNames.push({ name: this.name, ref: this.ref });
    });
    expect((await enrolling).code).toBe(0);
    await until(() => this.endpoint.hub.connected, 'the hub link’s welcome');
    const path = join(this.services.machine.stateDir, 'rl10.json');
    await until(() => fs.existsSync(path), 'rl10.json');
    const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
    this.sminos = await FakeSminos.open(info.socket);
    cleanups.push(() => this.sminos.close());
    this.sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: ['audience', 'moved'], token: info.token, sminos: { version: 'move' }, policy: { read_only: false, ceiling: 'settings' } });
    await this.sminos.next((f) => f.t === 'welcome', 'the welcome');
    this.sminos.send({ t: 'hello', project: PROJECT, name: 'maws', have: {} });
    const asked = await this.sminos.next((f) => f.t === 'snapshots?', 'the reading back');
    this.sminos.send({ t: 'snapshots', id: asked.id, project: PROJECT, events: [], next: null, done: true });
    this.sminos.send({ t: 'restated' });
  }

  member(policyRev: number): void {
    this.sminos.send({ t: 'member', session: S, alias: 'mover', project: PROJECT, lane: 'A', state: 'idle', cwd: '/w', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, access: 'listed', policyRev });
  }

  write(fields: Record<string, unknown>): void {
    this.sminos.send({ t: 'events', project: PROJECT, events: [{ ts: new Date().toISOString(), writer: `${this.name}/${S}`, seq: ++this.#seq, session: S, alias: 'mover', ...fields }] });
  }

  says(text: string, seq: number): void {
    const writer = `${this.name}/${S}`;
    const event = { writer, seq, kind: 'message', text, from: 'mover', ts: new Date().toISOString(), src: `toolu_${this.name}_${seq}` };
    this.sminos.send({ t: 'session', message: { project: PROJECT, machine: this.name, session: S, kind: 'host', sub: null, n: null, body: { id: { writer, seq }, event } } });
  }

  /** The words the owner reads of the session on this machine's copy: its messages, and their own replies. */
  async read(): Promise<string[]> {
    const index = await owner.appFetch(storeIndexPath(this.ref));
    if (index.status !== 200) return [];
    const kind = (index.body as StoreIndex).kinds.find((k) => k.kind === 'message');
    const words: string[] = [];
    for (const stream of kind?.form === 'streams' ? kind.streams : []) {
      const read = await owner.appFetch(storeStreamPath(this.ref, { kind: 'message', project: stream.project, writer: stream.writer, after: 0 }));
      if (read.status !== 200) continue;
      for (const { body } of (read.body as { records: StoreRead[] }).records) words.push((body.text ?? (body.reply as { text: string }).text) as string);
    }
    return words.sort();
  }

  /** The owner replies to the session on this machine's copy; what became of it. */
  async reply(text: string): Promise<PressFate> {
    const line = { v: 1 as const, key: crypto.randomUUID(), act: 'reply' as const, session: S, text };
    const press = await owner.press('browser', this.ref, { kind: 'message', record: null, bound: null, bytes: [], lines: [line] as never });
    expect((await owner.send('browser', press)).status).toBe(201);
    return until(async () => {
      const { fate } = (await owner.fate('browser', this.ref, press.key)).body as { fate: PressFate };
      return 'receipt' in fate || 'refusal' in fate || 'end' in fate ? fate : null;
    }, 'the reply answered');
  }
}

beforeAll(async () => {
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  expect((await owner.signIn()).status).toBe(200);
}, 90_000);
afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await stopHub?.();
});

it('keeps what the session wrote before the move with its owners, and takes a reply to it', async () => {
  const [a, b] = [new Machine('msg-a'), new Machine('msg-b')];
  await a.start();
  await b.start();
  a.member(1);
  a.write({ kind: 'joined' });
  a.says('Written at A.', 100);
  await until(async () => (await a.read()).join() === 'Written at A.', 'the message on A’s copy');

  b.member(1);
  a.write({ kind: 'moved', thread: 't-1', home: 1, to: { machine: b.name, ref: b.ref }, op: 'op-1' });
  await until(() => {
    a.sminos.send({ t: 'hello', project: PROJECT, name: 'maws', have: {} }); // its `have` says the hub took it
    return a.endpoint.rl10.cache.away(S);
  }, 'A knowing it left');
  a.sminos.send({ t: 'member', session: S, gone: true });
  await until(() => a.endpoint.rl10.members.get(S) === null, 'its row gone at A');
  expect(a.endpoint.rl10.movedTo(S, org.admin)).toBe(b.name);
  expect(a.endpoint.rl10.movedTo(S, 'someone else')).toBeNull();
  b.says('Written at B.', 100);
  await until(async () => (await b.read()).join() === 'Written at B.', 'the message on B’s copy');

  // With the session's record gone at A, its reply is applied and journaled in the project its messages are in.
  expect(await a.reply('About what you wrote at A.')).toMatchObject({ receipt: { verdict: 'applied' } });
  expect(a.lines.map((l) => [l.session, l.text])).toEqual([[S, 'About what you wrote at A.']]);
  // sminos at A, which carries it to the session's home, is told whose words they are where the press was made.
  const { key, text, press } = a.lines[0]!;
  const id = crypto.randomUUID().replaceAll('-', '').slice(0, 24);
  a.sminos.send({ t: 'press?', id, project: PROJECT, session: S, reply: { key, text, at: press.at, proof: press.proof } });
  expect(await a.sminos.next((f) => f.t === 'press', 'the word on the reply')).toMatchObject({ id, verdict: 'words' });
  await until(async () => (await a.read()).join('|') === 'About what you wrote at A.|Written at A.', 'both kept at A');
  expect(await b.read()).toEqual(['Written at B.']);
}, 90_000);
