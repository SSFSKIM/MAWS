// A list of changes to a machine's setup through the real gate, ledger and channel (RW10 G11, P2): whose it is, before it
// and by the time it is answered, and what is written down of it.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keyId, signRecord, SIGNING_DOMAINS, type Action, type Grant } from 'org-protocol';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { MACHINE_CUSTOMIZE_ACT, MACHINE_CUSTOMIZING_CALL, type CustomizeArgs } from '../../src/shared/customized/act';
import { MACHINE_CUSTOMIZE_PART, MACHINE_CUSTOMIZED_TEXT_CALL } from '../../src/shared/customized/act-files';
import { iso, successor } from './org-fixtures';
import { act, done, makeOrg, openRemote, ORG, startEndpoint, stopAll, waitFor, type Fixture, type Org, type Remote, type StartOptions } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const ARGS: CustomizeArgs = { key: 'c'.repeat(64), folder: '/home/me/.claude', items: [{ do: 'plugin-add', id: 'planted@market', was: 'absent', from: 'planted/market' }, { do: 'plugin-off', id: 'other@market', was: 'd'.repeat(22) }] };
const TEXT = { is: 'text', text: 'PLANTED words', mark: 'e'.repeat(22) };
async function machine(options: StartOptions = {}, before: (at: number) => void | Promise<void> = () => {}) {
  const f = await startEndpoint(org, started, options);
  const { dispatch } = f.services;
  const asked: string[] = [];
  f.services.dispatch = async (owner, name, input, ...rest) => {
    if (!name.startsWith('customization.')) return dispatch(owner, name, input, ...rest);
    asked.push(name.slice('customization.'.length));
    if (name === 'customization.apply' || name === 'customization.applyFiles') await before((input as { at: number }).at);
    return { t: 'res', id: '0', ok: true, value: name === 'customization.text' ? TEXT : name.startsWith('customization.apply') && name !== 'customization.applied' ? { is: 'done' } : undefined };
  };
  return { f, asked };
}
async function press(f: Fixture, r: Remote, args: unknown = ARGS, stepUp = true): Promise<{ action: Action; outcome: unknown }> {
  const plain = r.device.action({ machine: f.ref, action: MACHINE_CUSTOMIZE_ACT, args: args as Action['args'] });
  const action = stepUp ? await r.device.stepUp(plain) : plain;
  const from = r.inbox.length;
  const ack = await act(r, action);
  return { action, outcome: ack === 'ok' ? await done(r, action, from) : ack };
}
async function query(r: Remote, { opId, opCreated }: Action) {
  const from = r.inbox.length;
  await r.channel.send({ t: 'query', opId, opCreated, executor: 'endpoint' });
  return waitFor(r, (m) => m.t === 'queried' && m.opId === opId, 'what became of it', from);
}

it('a member owner’s goes with one step-up, is told item by item and asked about after, and names nothing on the disk', async () => {
  const { f, asked } = await machine();
  const a = await openRemote(f, org.a1, org.A);
  expect((await press(f, a, ARGS, false)).outcome).toBe('step-up');
  expect((await press(f, a, { ...ARGS, items: [{ do: 'plugin-add', id: 'a@b', was: 'absent', from: '/a/folder' }] })).outcome).toBe('malformed');
  expect(asked).toEqual([]);
  const { action, outcome } = await press(f, a);
  expect(outcome).toEqual({ state: 'done', result: { ends: [{ is: 'done' }, { is: 'done' }] } });
  expect(asked).toEqual(['apply', 'apply', 'applied']);
  expect(await query(a, action)).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ends: [{ is: 'done' }, { is: 'done' }] } } });
  const dir = f.services.machine.stateDir;
  mkdirSync(join(dir, 'customize'), { recursive: true });
  expect(readdirSync(join(dir, 'customize'))).toEqual([]);
  expect(readFileSync(join(dir, 'ops.jsonl'), 'utf8')).toContain(action.opId);
  expect(`${readFileSync(join(dir, 'ops.jsonl'), 'utf8')}${f.services.lines.join('\n')}`).not.toMatch(/planted|cccc/);
});

it('a setting and a MAWS chat default take the same touch and leave no value behind', async () => {
  const { f, asked } = await machine();
  const a = await openRemote(f, org.a1, org.A);
  const args = { ...ARGS, items: [{ do: 'variable-put', id: 'TOKEN', was: 'absent', json: '"PLANTED"' }, { do: 'maws-set', id: 'archiveDays', was: 'e'.repeat(22), value: 7 }] };
  expect((await press(f, a, args, false)).outcome).toBe('step-up');
  const { outcome } = await press(f, a, args);
  expect(outcome).toEqual({ state: 'done', result: { ends: [{ is: 'done' }, { is: 'done' }] } });
  expect(asked).toEqual(['applySettings', 'applyMaws', 'applied']);
  expect(JSON.stringify([outcome, f.services.lines, readFileSync(join(f.services.machine.stateDir, 'ops.jsonl'), 'utf8')])).not.toContain('PLANTED');
});

it('is nobody else’s, whatever they were given', async () => {
  const { f, asked } = await machine();
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member: org.B, rights: ['spawn', 'shell', 'machine-admin'], version: 1, issued: iso(Date.now()) };
  await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
  const b = await openRemote(f, org.b1, org.B);
  expect((await press(f, b)).outcome).toBe('owners-only');
  await b.channel.send({ t: 'call', id: 'how-far', name: MACHINE_CUSTOMIZING_CALL, input: { op: 'x' } });
  expect(await waitFor(b, (m) => m.t === 'result' && m.id === 'how-far', 'how far it is')).toMatchObject({ ok: false, error: { code: 'owners-only' } });
  const orgs = await machine({ owners: 'org' as never });
  expect((await press(orgs.f, await openRemote(orgs.f, org.a1, org.A))).outcome).toBe('owners-only');
  expect([...asked, ...orgs.asked]).toEqual([]);
});

it('one who stops being an owner in the middle has no further item done, and hears of none', async () => {
  let gone = async () => {};
  const { f, asked } = await machine({ owners: [org.A, org.B] }, () => gone());
  const b = await openRemote(f, org.b1, org.B);
  gone = async () => {
    f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0]!.owners = [org.A])));
    await openRemote(f, org.a1, org.A); // brings the head
  };
  const { action, outcome } = await press(f, b);
  expect(outcome).toEqual({ state: 'unknown', reason: 'owners-only' });
  expect(asked).toEqual(['apply', 'applied']);
  expect(await query(b, action)).toMatchObject({ state: 'refused', reason: 'owners-only' });
});

it('takes a skill’s bytes beforehand without a touch, from a member owner alone, and begins no list before they are all there', async () => {
  const { f, asked } = await machine();
  const a = await openRemote(f, org.a1, org.A);
  const body = Buffer.from('PLANTED skill');
  const sha256 = createHash('sha256').update(body).digest('hex');
  const args = { key: 'c'.repeat(64), folder: '/home/me/.claude', items: [{ do: 'skill-put', id: 'labels', was: 'absent', files: [{ path: 'SKILL.md', size: body.length }], bundle: { sha256, from: 0 } }] };
  expect((await press(f, a, args)).outcome).toEqual({ state: 'failed', error: { code: 'files' } });
  const send = async (r: Remote) => {
    const action = r.device.action({ machine: f.ref, action: MACHINE_CUSTOMIZE_PART, args: { part: { id: 'i'.repeat(16), sha256, bytes: body.length, offset: 0, data: body.toString('base64') } } });
    const from = r.inbox.length;
    const ack = await act(r, action);
    return ack === 'ok' ? done(r, action, from) : ack;
  };
  const b = await openRemote(f, org.b1, org.B);
  expect(await send(b)).toBe('owners-only');
  expect(await send(a)).toEqual({ state: 'done', result: { status: 'staged' } });
  expect((await press(f, a, args)).outcome).toEqual({ state: 'done', result: { ends: [{ is: 'done' }] } });
  expect(asked).toEqual(['applyFiles', 'applied']);
  expect(readdirSync(join(f.services.machine.stateDir, 'customize-files'))).toEqual([]);
  expect(`${readFileSync(join(f.services.machine.stateDir, 'ops.jsonl'), 'utf8')}${f.services.lines.join('\n')}`).not.toMatch(/PLANTED|SKILL\.md|labels/);

  const read = async (r: Remote, id: string, input: object = { key: 'c'.repeat(64), id: 'CLAUDE.md' }) => {
    await r.channel.send({ t: 'call', id, name: MACHINE_CUSTOMIZED_TEXT_CALL, input });
    return waitFor(r, (m) => m.t === 'result' && m.id === id, 'its text');
  };
  expect(await read(a, 'mine')).toMatchObject({ ok: true, output: TEXT });
  expect(await read(b, 'theirs')).toMatchObject({ ok: false, error: { code: 'owners-only' } });
  expect(await read(a, 'away', { key: 'c'.repeat(64), id: '../.ssh/id_rsa' })).toMatchObject({ ok: false });
});
