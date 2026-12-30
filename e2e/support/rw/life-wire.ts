import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { build } from 'esbuild';
import type { ByteDuplex, ChannelMessage, SignedOrgState } from 'org-protocol';
import { REPO_ROOT } from '../launch';
import type { LocalOrg } from '../local-org';
import { read, until, type Add, type Machine } from './life-machine';

type Carrier = 'direct' | 'relay';
type DeviceKit = typeof import('org-protocol') & {
  dialDirect(url: string): Promise<ByteDuplex>;
  RelayDialer: { open(url: string, machine: string, headers: Record<string, string>): Promise<{ dial(): Promise<ByteDuplex>; close(): void }> };
};

// Playwright loads the scenes as CommonJS. Bundle the endpoint suite's two real carriers as local-org.ts does the hub.
export async function device(root: string, hub: LocalOrg) {
  const outfile = join(root, 'life-device.cjs');
  await build({
    stdin: { contents: "export * from 'org-protocol'; export { dialDirect, RelayDialer } from './test/endpoint/carriers';", resolveDir: REPO_ROOT },
    outfile, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error',
  });
  const kit = createRequire(__filename)(outfile) as DeviceKit;
  const id = randomUUID();
  const channelKey = await kit.generateSigningKey();
  const member = hub.admin.member;
  const headers = { 'x-desk-standin-user': hub.admin.email };
  await hub.listDevice({ id, channelPub: channelKey.pub, stepUpPub: (await kit.generateSigningKey()).pub });
  return async (machine: Machine, carrier: Carrier, add: Add) => {
    const { org, chain } = await hub.chain();
    const states = chain as SignedOrgState[];
    const relay = carrier === 'relay' ? await kit.RelayDialer.open(hub.url, machine.ref, headers) : null;
    if (relay) add(async () => relay.close());
    const channel = await kit.connectChannel(
      () => relay ? relay.dial() : kit.dialDirect('ws://127.0.0.1:' + machine.port),
      { org, member, device: id, clientClass: 'native-mac', channelKey, build: 'life', capabilities: [] },
      kit.memoryOrgView({ chain: states }), { machine: machine.ref },
    );
    add(async () => channel.close('done'));
    const inbox: ChannelMessage[] = [];
    const events = new EventEmitter();
    channel.onMessage(m => { inbox.push(m); events.emit('frame'); });
    channel.onClose(() => events.emit('frame'));
    async function received(matches: (frame: ChannelMessage) => boolean, from = 0) {
      const signal = AbortSignal.timeout(30_000);
      for (;;) {
        const message = inbox.slice(from).find(matches);
        if (message) return message;
        assert(!channel.closed, 'the channel closed before the answer');
        await once(events, 'frame', { signal });
      }
    }
    assert.equal((await received(m => m.t === 'caps')).member, member);
    const supportsWake = channel.peer.capabilities.includes('rl2.terminal-wakes');
    return {
      supportsWake,
      async wake(session: string, text: string, resume = false) {
        assert(supportsWake, 'the new sminos and endpoint did not offer a waking Send');
        const created = new Date().toISOString();
        const opId = randomBytes(16).toString('base64url');
        const action = {
          v: 1, org, machine: machine.ref, device: id, created, nonce: randomBytes(16).toString('base64url'),
          opId, opCreated: created, action: 'sminos.send.waking', args: { session, text, ...(resume && { resume }) },
        };
        await channel.send({ t: 'act', action });
        const ack = await received(m => m.t === 'ack' && m.opId === opId);
        assert.equal(ack.state, 'accepted', JSON.stringify(ack));
        return { opId, opCreated: created };
      },
      async recover(op: { opId: string; opCreated: string }, refused?: 'stopped') {
        let uuid = '';
        await until('the same wake reported entered', async () => {
          const before = inbox.length;
          await channel.send({ t: 'query', ...op, executor: 'sminos' });
          const answered = await received(m => m.t === 'queried' && m.opId === op.opId, before);
          if (answered.state === 'in-progress') return false;
          const outcome = answered.outcome as { state: string; result?: { entered?: boolean; submitted?: boolean; uuid?: string } };
          assert.equal(outcome?.state, 'done', JSON.stringify(answered));
          if (refused) {
            assert.deepEqual(outcome.result, { step: 'undelivered', why: refused });
            return true;
          }
          if (outcome.result?.submitted) return false;
          assert(outcome.result?.entered && outcome.result.uuid, JSON.stringify(answered));
          uuid = outcome.result.uuid;
          return true;
        });
        return uuid;
      },
      async listed(session: string, project: string) {
        const reply = await fetch(hub.url + '/api/listings', { headers });
        assert(reply.ok);
        type Listing = Parameters<typeof kit.verifyListing>[1];
        const { listings } = await reply.json() as { listings: Listing[] };
        const row = listings.find(r => r.body.session === session && r.body.machine === machine.ref);
        if (!row) return false;
        assert((await kit.verifyListing(states.at(-1)!.state, row, kit.NO_CERTIFICATES, new Date())).ok);
        assert.equal(row.body.fields.project, project);
        assert.equal(row.body.fields.lane, 'A');
        assert.deepEqual(row.body.fields.owners, [member]);
        return true;
      },
      async open(id: string) {
        const sub = randomUUID();
        await channel.send({ t: 'sub', sub, session: { lane: 'A', id }, view: 'full', cursor: null, credit: 4 * 1024 * 1024 });
        const last = await received(m => m.sub === sub && (m.t === 'ended' || (m.t === 'snap' && m.last === true)));
        assert.equal(last.t, 'snap', JSON.stringify(last));
        const messages = inbox.filter(m => m.sub === sub);
        const accepted = messages.find(m => m.t === 'subbed');
        assert.equal(accepted?.mode, 'snapshot');
        const pages = messages.filter(m => m.t === 'snap');
        assert(pages.every(m => m.epoch === accepted.epoch && m.seq === accepted.seq));
        const snapshot = JSON.parse(pages.map(m => m.body).join(''));
        assert.equal(snapshot.kind, 'snapshot');
        return snapshot.body as { rows: { uuid: string; sessionId: string }[]; presence: { bridge: boolean; record: unknown; wake?: true } };
      },
    };
  };
}

// On just the invoking CLI's private RL10 connection lose a completed answer, not the request.
// Observe recovery over a fresh connection: only a query of the same machine, operation and creation time counts.
export async function withoutAnswer<T>(source: Machine, target: Machine, invoke: (path: string) => Promise<T>, loseQuery = false) {
  const descriptor = JSON.parse(read(source.env.SMINOS_RL10));
  const cut = loseQuery ? 'twice' : 'cut';
  const socket = join(source.state, cut + '.sock');
  const path = join(source.state, cut + '.json');
  const requests: ChannelMessage[] = [];
  const sockets = new Set<Socket>();
  const replies: ChannelMessage[] = [];
  const server = createServer(client => {
    const endpoint = connect(descriptor.socket);
    sockets.add(endpoint).add(client);
    for (const s of [client, endpoint]) s.on('error', () => s.destroy());
    client.on('close', () => endpoint.destroy());
    endpoint.on('close', () => client.destroy());
    createInterface({ input: client }).on('line', line => {
      const frame = JSON.parse(line);
      if (frame.t !== 'peer-hello') requests.push(frame);
      endpoint.write(line + '\n');
    });
    createInterface({ input: endpoint }).on('line', line => {
      const frame = JSON.parse(line);
      if (frame.t === 'peer-result') {
        replies.push(frame);
        if (loseQuery || (replies.length === 1 && frame.state === 'done')) return client.destroy();
      }
      client.write(line + '\n');
    });
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(socket, resolve));
  try {
    writeFileSync(path, JSON.stringify({ ...descriptor, socket }), { mode: 0o600 });
    const result = await invoke(path);
    assert.deepEqual(requests.map(m => m.t), ['peer-rpc', 'peer-query']);
    if (loseQuery) assert.equal(replies.length, 2);
    else assert.deepEqual(replies.map(m => m.state), ['done', 'done']);
    const { opId, opCreated } = requests[0];
    assert(opId && opCreated && requests.every(m => m.opId === opId && m.opCreated === opCreated && m.targetRef === target.ref));
    assert(replies.every(m => m.opId === opId && m.targetRef === target.ref));
    if (!loseQuery) assert.deepEqual(replies[1].outcome, replies[0].outcome);
    return result;
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}
