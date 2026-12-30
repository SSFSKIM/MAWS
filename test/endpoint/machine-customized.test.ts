// How a machine is set up, told to its owner on another machine (RW10 G11; docs/doperpowers/specs/2026-12-30-rw10-g11-
// machine-setup-design.md), through the real gate and channel, over the engine host's own reader and a made-up home: whose
// it is, what of a secret is in it, and what a right that goes meanwhile takes.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyId, signRecord, SIGNING_DOMAINS, type ByteDuplex, type Grant } from 'org-protocol';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { lookAt } from '../../src/engine-host/customization/look';
import { CustomizedSchema, MACHINE_CUSTOMIZED_CALL, type LookInput } from '../../src/shared/customized/contract';
import { ENGINE_LOOK_CAPABILITY } from '../../src/shared/host/socket-protocol';
import { dialDirect } from './carriers';
import { fakeServices } from './fake-services';
import { iso, successor } from './org-fixtures';
import { makeOrg, openRemote, ORG, sleep, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote, type StartOptions } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
const homes: string[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});
afterAll(() => stopAll(started));

const INPUT: LookInput = { key: 'c'.repeat(64), programs: ['uvx'] };
async function machine(options: StartOptions = {}, before: () => void | Promise<void> = () => {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'customized-')));
  homes.push(home);
  mkdirSync(join(home, '.claude'));
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ theme: 'dark', env: { A_TOKEN: 'PLANTED-variable' }, unknown: 'PLANTED-setting' }));
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { linear: { type: 'http', url: 'https://mcp.linear.test/?key=PLANTED-address', headers: { 'X-Team': 'PLANTED-header' } } } }));
  const f = await startEndpoint(org, started, options);
  const { dispatch } = f.services;
  const looked: string[] = [];
  f.services.dispatch = async (owner, name, input, ...rest) => {
    if (name === 'machineSettings.get') looked.push(name);
    if (name !== 'customization.look') return dispatch(owner, name, input, ...rest);
    looked.push(name);
    try {
      await before();
      const none = () => Promise.resolve([]);
      return { t: 'res', id: '0', ok: true, value: await lookAt(input as LookInput, { captureEnv: () => Promise.resolve({ HOME: home }), plugins: none, marketplaces: none, manifests: none }) };
    } catch (error) {
      return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: (error as Error).message } };
    }
  };
  f.spine.handle('machineSettings.get', () => ({ version: 1, settings: {
    engine: { subagentModel: null, binaryPath: null, memoryBudget: { enabled: true }, memoryBudgetMiB: 4096, launchProfile: { hooks: 'user', plugins: { off: [] } }, mcpServers: [{ name: 'own', type: 'http', url: 'https://own.test/PLANTED-own', headers: {} }] },
    permissions: { autoFallback: 'ask' }, sessions: { archiveInactiveDays: 7 }, supervisor: { idleExitMinutes: null }, mods: { toHuman: { enabled: true } }, gateway: { relayUnreachable: 'direct' },
  } }));
  return { f, home, asked: () => looked };
}
async function call(r: Remote, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name: MACHINE_CUSTOMIZED_CALL, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, 'the statement');
}
const code = (m: Msg) => (m.ok === true ? 'ok' : (m.error as { code: string }).code);

it('a member owner reads it, and no secret is in what goes or in what is written down', async () => {
  const { f } = await machine();
  const a = await openRemote(f, org.a1, org.A);
  const answer = await call(a, INPUT);
  const said = CustomizedSchema.parse(answer.output);
  expect(said.look.connectors.rows).toMatchObject([{ id: 'linear', host: 'mcp.linear.test', headers: [{ name: 'X-Team' }] }]);
  expect(said.look.settings.variables).toMatchObject([{ key: 'A_TOKEN' }]);
  expect(said.maws).toMatchObject({ read: true, connectors: [{ id: 'own', host: 'own.test' }] });
  expect(said.maws.rows).toContainEqual({ key: 'archiveDays', value: 7, mark: expect.any(String), compared: true });
  expect(JSON.stringify(a.inbox)).not.toContain('PLANTED');
  expect(f.services.lines.join('\\n')).not.toMatch(/PLANTED|cccccc/);
});

it('nobody else does, whatever they were given, and nothing is looked at for them', async () => {
  const { f, asked } = await machine();
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member: org.B, rights: ['spawn', 'shell', 'machine-admin'], version: 1, issued: iso(Date.now()) };
  await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
  const b = await openRemote(f, org.b1, org.B);
  expect(code(await call(b, INPUT))).toBe('owners-only');
  expect(code(await call(b, 'nonsense'))).toBe('owners-only');
  const orgs = await machine({ owners: 'org' as never });
  expect(code(await call(await openRemote(orgs.f, org.a1, org.A), INPUT))).toBe('owners-only');
  expect([...asked(), ...orgs.asked()]).toEqual([]);
});

it('one who stops being an owner while it is read hears only that', async () => {
  let gone = async () => {};
  const { f } = await machine({ owners: [org.A, org.B] }, () => gone());
  const b = await openRemote(f, org.b1, org.B);
  gone = async () => {
    f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0]!.owners = [org.A])));
    await openRemote(f, org.a1, org.A); // brings the head
  };
  expect(code(await call(b, INPUT))).toBe('owners-only');
  expect(JSON.stringify(b.inbox)).not.toContain('linear');
});

it('one who stops being an owner while an answer waits for its turn on the channel doesn’t get it', async () => {
  const { f, asked, home } = await machine({ owners: [org.A, org.B] });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: Object.fromEntries(Array.from({ length: 1000 }, (_, at) => [`server-${at}-${'x'.repeat(200)}`, { command: 'uvx' }])) }));
  // the first answer fills the paced window, and nothing is acknowledged until the ownership is gone
  const pending: (() => void)[] = [];
  let hold = false;
  const dial = async (): Promise<ByteDuplex> => {
    const io = await dialDirect(`ws://127.0.0.1:${f.port()}`);
    return {
      send: (bytes) => io.send(bytes), close: (reason) => io.close(reason), onClose: (gone) => io.onClose?.(gone),
      onBytes: (read) => io.onBytes((bytes) => (hold ? pending.push(() => read(bytes)) : read(bytes))),
    };
  };
  const b = await openRemote(f, org.b1, org.B, { capabilities: ['rl2.paced'], dial });
  const looks = () => asked().filter((name) => name === 'customization.look').length;
  hold = true;
  const first = call(b, INPUT);
  await until(() => looks() === 1 && pending.length >= 2, 'the first answer is under way');
  const next = call(b, INPUT);
  await until(() => looks() === 2, 'the second one is read');
  await sleep(50); // and handed to the channel
  f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0]!.owners = [org.A])));
  await openRemote(f, org.a1, org.A); // brings the head
  hold = false;
  for (const read of pending) read();
  expect(code(await first)).toBe('ok');
  expect(code(await next)).toBe('unavailable');
});

it('a key is as long as it must be, and an engine host that can’t say it is asked for nothing', async () => {
  const services = fakeServices();
  const lists = services.engineHostLists;
  let old = false;
  services.engineHostLists = (capability) => (old && capability === ENGINE_LOOK_CAPABILITY ? false : lists(capability));
  const { f, asked } = await machine({ services });
  const a = await openRemote(f, org.a1, org.A);
  expect(code(await call(a, { ...INPUT, key: 'cc' }))).toBe('malformed');
  old = true;
  expect(code(await call(a, INPUT))).toBe('not-offered');
  expect(asked()).toEqual([]);
});

it('tells an already connected Mac that the new engine host can read its setup', async () => {
  const services = fakeServices();
  const lists = services.engineHostLists;
  let old = true;
  services.engineHostLists = (capability) => !(old && capability === ENGINE_LOOK_CAPABILITY) && lists(capability);
  const { f } = await machine({ services });
  const a = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.live-offers'] });
  expect(a.channel.peer.capabilities).not.toContain('rl2.machine-customized');
  f.host.upstream(false);
  old = false;
  f.host.upstream(true);
  expect(code(await call(a, INPUT))).toBe('ok');
  expect(a.inbox.filter((m) => m.t === 'caps').at(-1)?.offers).toContain('rl2.machine-customized');
});

it('a reader that fails is not quoted', async () => {
  const { f } = await machine({}, () => { throw new Error('PLANTED-words of a program'); });
  const a = await openRemote(f, org.a1, org.A);
  expect(code(await call(a, INPUT))).toBe('unavailable');
  expect(JSON.stringify(a.inbox)).not.toContain('PLANTED');
});
