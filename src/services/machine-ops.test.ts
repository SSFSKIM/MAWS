// The services' operation ledger (P5 O3-D M4; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §H; O3X7,
// D17): `machine.op` claims and runs a `machine`-owned act through the bus's invoke, once per op id; `machine.opQuery`
// answers as `host.opQuery` does.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toWire } from '@shared/host/json-bytes';
import { OpLedger } from '@shared/host/op-ledger';
import { validateCommandInput } from '@shared/ipc/validate';
import type { HandlerContext } from '@shared/ipc/client';
import { NOT_KEPT_REFUSAL } from '@shared/files/outside';
import { HostOpResultSchema } from '@shared/ipc/schema/host';
import { ANSWER_NOT_KEPT, claimable, machineOps, NOT_KEPT, registerMachineOps, type LateOutcome } from './machine-ops';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const CONTEXT = { client: { id: 'endpoint/device', onGone: () => () => {} } } as unknown as HandlerContext;
const CLAIM = { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' };
const now = () => new Date().toISOString();

type Invoke = (name: string, input: unknown) => Promise<{ ok: true; value: unknown } | { ok: false; error: { code: 'internal'; message: string } }>;

function lab(invoke = vi.fn<Invoke>(async (name, input) => ({ ok: true, value: name === 'session.rename' ? undefined : { ran: name, input } }))) {
  const dir = mkdtempSync(join(tmpdir(), 'machine-ops-'));
  dirs.push(dir);
  const open = () => machineOps({ ledger: OpLedger.open(dir, 'spine-ops.jsonl'), invoke: invoke as never });
  return { ops: open(), reopen: open, invoke, file: join(dir, 'spine-ops.jsonl') };
}

describe('machine.op', () => {
  it('claims and runs a machine-owned act once, and replays a finished op’s answer, across a reopen', async () => {
    const { ops, reopen, invoke } = lab();
    const input = { opId: 'op-1', opCreated: now(), claim: CLAIM, name: 'session.rename', input: { appSessionId: 'app-1', title: 'New' } };
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true } });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('session.rename', { appSessionId: 'app-1', title: 'New' }, { ...CONTEXT, op: { opId: 'op-1', opCreated: input.opCreated, ...CLAIM } });
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true } });
    expect(await reopen().op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true } });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(ops.opQuery({ opId: 'op-1', opCreated: input.opCreated, tombstoneIfAbsent: false })).toEqual({ state: 'done', outcome: { ok: true }, ...CLAIM, target: 'app-1', name: 'session.rename' });
  });

  // P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §O): the claim and the sealed action
  // reach the handler, and the action is kept with the claim, never said by a query
  it('runs the claimed command with the claim and the sealed action in its context, and keeps the action with the claim', async () => {
    const { ops, invoke, file } = lab();
    const action = { v: 1, opId: 'op-act-0000000001', action: 'session.rename', args: { appSessionId: 'app-1', title: 'New' }, stepUp: { sig: 'c2ln' } };
    const opCreated = now();
    const input = { opId: 'op-act-0000000001', opCreated, claim: CLAIM, name: 'session.rename', input: { appSessionId: 'app-1', title: 'New' }, action };
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true } });
    expect(invoke).toHaveBeenCalledWith('session.rename', { appSessionId: 'app-1', title: 'New' }, { ...CONTEXT, op: { opId: input.opId, opCreated, ...CLAIM, action } });
    const [claimed] = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { claim?: unknown });
    expect(claimed?.claim).toEqual({ ...CLAIM, target: 'app-1', name: 'session.rename', action });
    expect(ops.opQuery({ opId: input.opId, opCreated, tombstoneIfAbsent: false })).toEqual({ state: 'done', outcome: { ok: true }, ...CLAIM, target: 'app-1', name: 'session.rename' });
    // an op the endpoint sent no action for: the claim alone, in the context and the ledger
    const bare = { opId: 'op-act-0000000002', opCreated, claim: CLAIM, name: 'session.rename', input: { appSessionId: 'app-1', title: 'B' } };
    await ops.op(bare, CONTEXT);
    expect(invoke).toHaveBeenLastCalledWith('session.rename', { appSessionId: 'app-1', title: 'B' }, { ...CONTEXT, op: { opId: bare.opId, opCreated, ...CLAIM } });
    const second = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { opId: string; claim?: Record<string, unknown> }).find((line) => line.opId === bare.opId && line.claim);
    expect(second?.claim).not.toHaveProperty('action');
  });

  it('keeps a command’s refusal as its result: it was tried', async () => {
    const invoke = vi.fn<Invoke>(async () => ({ ok: false, error: { code: 'internal', message: 'no such session' } }));
    const { ops } = lab(invoke);
    const input = { opId: 'op-2', opCreated: now(), claim: CLAIM, name: 'session.archive', input: { appSessionId: 'app-1' } };
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: false, error: { code: 'internal', message: 'no such session' } } });
    expect(await ops.op(input, CONTEXT)).toMatchObject({ state: 'done', result: { ok: false } });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('refuses a name it does not claim: not machine-owned, not an act, or unknown; and an input that fails its schema', async () => {
    const { ops, invoke } = lab();
    const ask = (name: string, input: Record<string, unknown>) => ops.op({ opId: `op-${name}`, opCreated: now(), claim: CLAIM, name, input }, CONTEXT);
    expect(await ask('session.send', { appSessionId: 'app-1', content: { text: 'hi' } })).toEqual({ state: 'refused', reason: 'unavailable' }); // the engine host's: host.op
    expect(await ask('session.list', { includeArchived: false })).toEqual({ state: 'refused', reason: 'unavailable' }); // a read
    expect(await ask('session.follow', { sessions: [], live: false })).toEqual({ state: 'refused', reason: 'unavailable' }); // internal
    expect(await ask('machine.op', {})).toEqual({ state: 'refused', reason: 'unavailable' });
    expect(await ask('daemon.restart', {})).toEqual({ state: 'refused', reason: 'unavailable' }); // mawsd's own, not a service's
    expect(await ask('session.nonesuch', {})).toEqual({ state: 'refused', reason: 'unavailable' });
    expect(await ask('session.rename', { appSessionId: 'app-1', title: 7 })).toEqual({ state: 'refused', reason: 'malformed' });
    expect(invoke).not.toHaveBeenCalled();
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, acceptance 4): the checkouts' acts, once machine's
  it('claims the checkouts’ acts and none of their reads', () => {
    for (const name of ['scm.commit', 'scm.stage', 'scm.push', 'files.write', 'files.upload']) expect(claimable(name), name).toBe(true);
    for (const name of ['git.status', 'git.watch', 'scm.status', 'files.read', 'files.readResolved']) expect(claimable(name), name).toBe(false);
  });

  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, acceptance 8): the connectors' and delivery's
  // commands, once machine's, by their grade: every act, reads graded as acts included; no list-, view-graded or internal
  // one. P5 O7 M5c (A13, A14): the lease commands are graded by effect on their artifact (an act's grade), delivery's
  // reads `view`, a send and its cancel `manage`, and `delivery.send` is the machine's; `connectors.callback` is a `list` read.
  it('claims the connectors’ and delivery’s acts, and none graded list, view or internal', () => {
    const acts = [
      'connectors.open', 'connectors.declare', 'connectors.call', 'connectors.watch', 'connectors.unwatch', 'connectors.refresh', 'connectors.visibility', 'connectors.close',
      'connectors.servers', 'connectors.connect', 'connectors.reconnect', 'connectors.disconnect', 'connectors.signIn', 'connectors.signInCancel', 'connectors.signInServer' /* P5 O7 M8 */, 'connectors.signInDynamicServer' /* UX wave U11a M8 */,
      'artifacts.grantConnectorTool', 'artifacts.revokeConnectorTool',
      'delivery.connect', 'delivery.send', 'delivery.cancel',
    ];
    for (const name of acts) expect(claimable(name), name).toBe(true);
    for (const name of ['artifacts.connectorGrants', 'connectors.windowShown', 'connectors.adoptGrant', 'connectors.callback', 'delivery.deliver', 'delivery.status', 'delivery.receipts']) expect(claimable(name), name).toBe(false);
  });

  // P5 O4 M3 (acceptance 8): the catalog's machine half takes the namespace's machine-admin grade, its read included; the
  // library's reads stay view-graded, and its main-owned two are no machine's to claim
  it('claims the catalog’s machine half, and none of the library’s reads', () => {
    for (const name of ['catalog.engine', 'catalog.engineRefresh']) expect(claimable(name), name).toBe(true);
    for (const name of ['library.content', 'library.read', 'library.openExternally', 'library.reveal', 'library.exportFormats', 'library.saveAs', 'catalog.home']) expect(claimable(name), name).toBe(false);
  });

  it('runs a connector grant once and answers a replayed op id with its stored result', async () => {
    const { ops, invoke } = lab(vi.fn<Invoke>(async () => ({ ok: true, value: { ok: true, grant: { server: 'notes', tool: 'search', mode: 'read' } } })));
    const input = { opId: 'op-g', opCreated: now(), claim: CLAIM, name: 'artifacts.grantConnectorTool', input: { artifactId: '11111111-1111-4111-8111-111111111111', tool: { server: 'notes', tool: 'search', mode: 'read' } } };
    const first = await ops.op(input, CONTEXT);
    expect(first).toMatchObject({ state: 'done' });
    expect(await ops.op(input, CONTEXT)).toEqual(first);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('claims an act whose grade follows its effect (session.update)', async () => {
    const { ops, invoke } = lab();
    expect(await ops.op({ opId: 'op-u', opCreated: now(), claim: CLAIM, name: 'session.update', input: { appSessionId: 'app-1', patch: { pinned: true } } }, CONTEXT)).toMatchObject({ state: 'done' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('answers another member’s copy op-conflict, and a tombstoned id refused, running nothing', async () => {
    const { ops, invoke } = lab();
    const created = now();
    await ops.op({ opId: 'op-3', opCreated: created, claim: CLAIM, name: 'session.rename', input: { appSessionId: 'app-1', title: 'A' } }, CONTEXT);
    expect(await ops.op({ opId: 'op-3', opCreated: created, claim: { ...CLAIM, member: 'mem-b' }, name: 'session.rename', input: { appSessionId: 'app-1', title: 'A' } }, CONTEXT)).toEqual({ state: 'refused', reason: 'op-conflict' });
    expect(ops.opQuery({ opId: 'op-4', opCreated: created, tombstoneIfAbsent: true })).toEqual({ state: 'not-received' });
    expect(await ops.op({ opId: 'op-4', opCreated: created, claim: CLAIM, name: 'session.rename', input: { appSessionId: 'app-1', title: 'B' } }, CONTEXT)).toEqual({ state: 'refused', reason: 'tombstoned' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

// P5 O7 M5a (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5 "The `artifact` target rule" and "What crosses,
// as what", Interfaces §O): the claim names the artifact the endpoint resolved, which a query answers as the binding's
// target; bytes cross in json-bytes' tagged form, decoded for the run and kept as sent
describe('machine.op for an artifact-targeted act', () => {
  const ARTIFACT = '11111111-1111-4111-8111-111111111111';
  const GRANT = { artifactId: ARTIFACT, tool: { server: 'notes', tool: 'search', mode: 'read' } };

  it('keeps the claim’s target beside it and answers it from a query, across a reopen; the orphan form too', async () => {
    const { ops, reopen, invoke, file } = lab(vi.fn<Invoke>(async () => ({ ok: true, value: { ok: true, grant: GRANT.tool } })));
    const opCreated = now();
    const input = { opId: 'op-target-00000001', opCreated, claim: { ...CLAIM, target: `artifact:${ARTIFACT}` }, name: 'artifacts.grantConnectorTool', input: GRANT };
    expect(await ops.op(input, CONTEXT)).toMatchObject({ state: 'done' });
    // the handler's claim is the binding the endpoint verified; the target is the ledger's
    expect(invoke).toHaveBeenCalledWith('artifacts.grantConnectorTool', GRANT, { ...CONTEXT, op: { opId: input.opId, opCreated, ...CLAIM } });
    const [claimed] = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { claim?: unknown });
    expect(claimed?.claim).toEqual({ ...CLAIM, target: `artifact:${ARTIFACT}`, name: 'artifacts.grantConnectorTool' });
    const binding = { ...CLAIM, target: `artifact:${ARTIFACT}`, name: 'artifacts.grantConnectorTool' };
    expect(ops.opQuery({ opId: input.opId, opCreated, tombstoneIfAbsent: false })).toEqual({ state: 'done', outcome: { ok: true, value: { ok: true, grant: GRANT.tool } }, ...binding });
    expect(reopen().opQuery({ opId: input.opId, opCreated, tombstoneIfAbsent: false })).toMatchObject({ state: 'done', target: `artifact:${ARTIFACT}` });
    await ops.op({ ...input, opId: 'op-target-00000002', claim: { ...CLAIM, target: 'artifact:' } }, CONTEXT);
    expect(ops.opQuery({ opId: 'op-target-00000002', opCreated, tombstoneIfAbsent: false })).toMatchObject({ state: 'done', target: 'artifact:' });
    // with no target, the binding's is the session the input names, or none
    await ops.op({ ...input, opId: 'op-target-00000003', claim: CLAIM }, CONTEXT);
    expect(ops.opQuery({ opId: 'op-target-00000003', opCreated, tombstoneIfAbsent: false })).toMatchObject({ state: 'done', target: null });
  });

  it('refuses a claim whose target names no artifact at the schema', () => {
    const input = { opId: 'op-target-00000001', opCreated: now(), name: 'artifacts.grantConnectorTool', input: GRANT };
    expect(validateCommandInput('machine.op', { ...input, claim: { ...CLAIM, target: `artifact:${ARTIFACT}` } }).ok).toBe(true);
    for (const target of ['app-1', 'artifact:x', '']) expect(validateCommandInput('machine.op', { ...input, claim: { ...CLAIM, target } }).ok, target).toBe(false);
  });

  it('decodes tagged bytes for the run before the command’s validation, and keeps the claim and the action as sent', async () => {
    const invoke = vi.fn<Invoke>(async () => ({ ok: true, value: { ok: false, reason: 'unknown-lease' } }));
    const { ops, reopen, file } = lab(invoke);
    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    // a look-alike of the tagged form in plain data crosses escaped and arrives as it was
    const args = toWire({ leaseId: '33333333-3333-4333-8333-333333333333', request: { tool: 'upload', payload: bytes, literal: { $bytes: 'plain text' } } }) as Record<string, unknown>;
    const action = { v: 1, opId: 'op-bytes-000000001', action: 'connectors.call', args };
    const opCreated = now();
    const input = { opId: 'op-bytes-000000001', opCreated, claim: { ...CLAIM, target: `artifact:${ARTIFACT}` }, name: 'connectors.call', input: args, action };
    expect(validateCommandInput('machine.op', input).ok).toBe(true);
    const done = await ops.op(input, CONTEXT);
    expect(done).toEqual({ state: 'done', result: { ok: true, value: { ok: false, reason: 'unknown-lease' } } });
    const ran = invoke.mock.calls[0]?.[1] as { request: { payload: unknown; literal: unknown } };
    expect(ran.request.payload).toBeInstanceOf(Uint8Array);
    expect([...(ran.request.payload as Uint8Array)]).toEqual([...bytes]);
    expect(ran.request.literal).toEqual({ $bytes: 'plain text' });
    // the ledger holds the action as the endpoint sent it, tagged, and a reopen answers the reseal from it
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { claim?: { action?: unknown } });
    expect(lines[0]?.claim?.action).toEqual(action);
    expect(await reopen().op(input, CONTEXT)).toEqual(done);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

// P5 O7 M5a1 fix wave 1: the services' ledger keeps an answer that carries bytes as it was given, across a reopen
describe('machine.op’s answer carrying bytes', () => {
  it('answers the first run, a reseal and a query after a reopen with the same bytes', async () => {
    const value = { ok: true, result: { chunk: new Uint8Array([0, 1, 255]) } };
    const invoke = vi.fn<Invoke>(async () => ({ ok: true, value }));
    const { ops, reopen } = lab(invoke);
    const opCreated = now();
    const input = { opId: 'op-bytes-answer-01', opCreated, claim: CLAIM, name: 'connectors.call', input: { leaseId: '33333333-3333-4333-8333-333333333333', request: {} } };
    const first = await ops.op(input, CONTEXT);
    expect(first).toEqual({ state: 'done', result: { ok: true, value } });
    const again = reopen();
    expect(await again.op(input, CONTEXT)).toEqual(first);
    const queried = again.opQuery({ opId: input.opId, opCreated, tombstoneIfAbsent: false }) as { outcome: { value: typeof value } };
    expect(queried).toMatchObject({ state: 'done', outcome: { ok: true, value } });
    expect(queried.outcome.value.result.chunk).toBeInstanceOf(Uint8Array);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

// P5 O7 M4 (the milestone review's finding, as the architect refined it): a claim the last process left with no result
// can't be finished by this one, so the services' ledger (`orphanAtOpen`) answers it `expired`, the RL4 state a device
// settles unknown, instead of `in-progress` until the horizon; it is never run again, and an outcome read back later
// replaces it
describe('a claim the last process left unfinished', () => {
  const SPAWN = { ...CLAIM, target: null, name: 'session.spawn' };
  // the services as mawsd composes them after a restart: the ledger reopened with its orphans, machine.op registered
  function restarted(dir: string, lateOutcome?: LateOutcome) {
    const handlers = new Map<string, (input: unknown, context?: HandlerContext) => unknown>();
    const invoke = vi.fn<Invoke>(async () => ({ ok: true, value: { status: 'ok', appSessionId: 'a-second-run' } }));
    const ledger = OpLedger.open(dir, 'spine-ops.jsonl', { orphanAtOpen: true });
    registerMachineOps({ register: (name: string, handler: (input: unknown, context?: HandlerContext) => unknown) => void handlers.set(name, handler), invoke } as never, ledger, lateOutcome);
    return {
      ledger,
      invoke,
      op: (input: unknown) => handlers.get('machine.op')!(input, CONTEXT) as Promise<unknown>,
      query: (opId: string, opCreated: string) => handlers.get('machine.opQuery')!({ opId, opCreated, tombstoneIfAbsent: true }),
    };
  }

  it('answers it expired after a reopen and never runs it again; an outcome arriving later replaces it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'machine-ops-'));
    dirs.push(dir);
    const opCreated = now();
    const spawn = { opId: 'op-orphan-1', opCreated, claim: CLAIM, name: 'session.spawn', input: { checkout: '/c', permission_mode: 'default' } };
    expect(OpLedger.open(dir, 'spine-ops.jsonl').begin('op-orphan-1', opCreated, SPAWN, () => null)).toEqual({ kind: 'claimed' }); // the process ends here
    // the engine host's and the endpoint's ledgers open without the option: there the claim stays in progress
    expect(OpLedger.open(dir, 'spine-ops.jsonl').query('op-orphan-1', opCreated, false)).toMatchObject({ state: 'in-progress' });

    const first = restarted(dir); // nothing to read back yet
    expect(first.query('op-orphan-1', opCreated)).toEqual({ state: 'expired' });
    expect(await first.op(spawn)).toEqual({ state: 'in-progress' }); // a replay runs nothing
    expect(first.invoke).not.toHaveBeenCalled();
    expect(first.ledger.orphans().map((orphan) => orphan.opId)).toEqual(['op-orphan-1']);
    // the act outlived the process (its session launched on an engine host this mawsd adopted): its outcome, read back
    const late = { ok: true as const, value: { status: 'ok', appSessionId: 'app-launched' } };
    const second = restarted(dir, (name, opId) => (name === 'session.spawn' && opId === 'op-orphan-1' ? late : null));
    expect(second.query('op-orphan-1', opCreated)).toEqual({ state: 'done', outcome: late, ...SPAWN });
    expect(await second.op(spawn)).toEqual({ state: 'done', result: late });
    expect(second.invoke).not.toHaveBeenCalled();
    expect(second.ledger.orphans()).toEqual([]);
    expect(restarted(dir).query('op-orphan-1', opCreated)).toEqual({ state: 'done', outcome: late, ...SPAWN }); // kept on disk
  });

  it('takes an outcome given in the same run in place of the unknown, and leaves a finished op alone at a reopen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'machine-ops-'));
    dirs.push(dir);
    const opCreated = now();
    const before = OpLedger.open(dir, 'spine-ops.jsonl');
    before.begin('op-orphan-2', opCreated, SPAWN, () => null);
    before.begin('op-kept', opCreated, { ...CLAIM, target: 'app-1', name: 'session.rename' }, () => null);
    before.finish('op-kept', { ok: true });
    const after = restarted(dir);
    expect(after.ledger.orphans().map((orphan) => orphan.opId)).toEqual(['op-orphan-2']);
    expect(after.query('op-kept', opCreated)).toMatchObject({ state: 'done', outcome: { ok: true } });
    after.ledger.finish('op-orphan-2', { ok: true, value: { status: 'ok', appSessionId: 'app-2' } });
    expect(after.query('op-orphan-2', opCreated)).toMatchObject({ state: 'done', outcome: { ok: true, value: { appSessionId: 'app-2' } } });
  });
});

// UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, decision 4, §C, point 3):
// an act whose answer is a file's bytes or a folder's names is kept as ended, never as what it answered
describe('machine.op for an act whose answer the ledger does not keep', () => {
  const READ_TEXT = 'an invented line the ledger must not hold';
  const answer = { encoding: 'utf8', content: READ_TEXT, bytes: READ_TEXT.length, offset: 0, length: READ_TEXT.length, truncated: false, mime: 'text/plain', hash: null, utf8: null };
  const read = (opId: string, opCreated = now()) => ({ opId, opCreated, claim: CLAIM, name: 'files.readOutside', input: { appSessionId: 'app-1', path: '/srv/elsewhere/notes.txt' } });

  it('names the read and the listing alone, and its marker is an error of the ledger’s shape under its named word', () => {
    expect([...ANSWER_NOT_KEPT].sort()).toEqual(['files.listOutside', 'files.readOutside']);
    expect(HostOpResultSchema.safeParse(NOT_KEPT).success).toBe(true);
    expect(NOT_KEPT).toEqual({ ok: false, error: { code: 'internal', message: 'the answer was not kept: ask again', issues: { refusal: NOT_KEPT_REFUSAL } } });
  });

  it('answers the run’s own caller what ran, and the same operation met again, reopened or queried, the marker, running nothing', async () => {
    const { ops, reopen, invoke, file } = lab(vi.fn<Invoke>(async () => ({ ok: true, value: answer })));
    const input = read('op-read-1');
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true, value: answer } });
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: NOT_KEPT });
    expect(await reopen().op(input, CONTEXT)).toEqual({ state: 'done', result: NOT_KEPT });
    expect(ops.opQuery({ opId: input.opId, opCreated: input.opCreated, tombstoneIfAbsent: false })).toMatchObject({ state: 'done', outcome: NOT_KEPT });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(readFileSync(file, 'utf8')).not.toContain(READ_TEXT);
  });

  it('keeps the answer of every other act, a save’s among them, as it ran', async () => {
    const saved = { status: 'ok', hash: 'b'.repeat(64) };
    const { ops, invoke } = lab(vi.fn<Invoke>(async () => ({ ok: true, value: saved })));
    const input = { opId: 'op-save-1', opCreated: now(), claim: CLAIM, name: 'files.writeOutside', input: { appSessionId: 'app-1', path: '/srv/elsewhere/notes.txt', content: 'x', expectedHash: 'a'.repeat(64), real: '/srv/elsewhere/notes.txt' } };
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true, value: saved } });
    expect(await ops.op(input, CONTEXT)).toEqual({ state: 'done', result: { ok: true, value: saved } });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P3, N8, N9): a sheet act's
// session is the operation's stored target, `sheet:<id>`, and the asking channel's device class reaches the handler and
// nothing the ledger keeps.
describe('a sheet act’s claim', () => {
  const SESSION = '5eed0000-0000-4000-8000-000000000004';
  const put = (opId: string, claim: Record<string, unknown>, opCreated = now()) => ({
    opId,
    opCreated,
    claim: { ...CLAIM, ...claim },
    name: 'sheet.put',
    input: { session: SESSION, lines: [{ v: 1, key: 'maws-00000001', kind: 'dismiss', id: 'q1', by: 'maws' }] },
  });

  it('hands the claim’s class to the handler’s op and keeps it nowhere; stores the claim’s session as the target `sheet:<id>`', async () => {
    const { ops, reopen, invoke, file } = lab();
    const input = put('op-sheet-00000001', { clientClass: 'native-mac', sheet: SESSION });
    expect(validateCommandInput('machine.op', input).ok).toBe(true);
    expect(await ops.op(input, CONTEXT)).toMatchObject({ state: 'done', result: { ok: true } });
    expect(invoke).toHaveBeenCalledWith('sheet.put', input.input, { ...CONTEXT, op: { opId: input.opId, opCreated: input.opCreated, ...CLAIM, clientClass: 'native-mac' } });
    const [claimed] = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { claim?: Record<string, unknown> });
    expect(claimed?.claim).toEqual({ ...CLAIM, target: `sheet:${SESSION}`, name: 'sheet.put' });
    expect(readFileSync(file, 'utf8')).not.toContain('native-mac');
    expect(ops.opQuery({ opId: input.opId, opCreated: input.opCreated, tombstoneIfAbsent: false })).toMatchObject({ state: 'done', target: `sheet:${SESSION}`, name: 'sheet.put' });
    expect(reopen().opQuery({ opId: input.opId, opCreated: input.opCreated, tombstoneIfAbsent: false })).toMatchObject({ state: 'done', target: `sheet:${SESSION}` });
    // the same op sent again from a channel of another class: answered from the ledger, run nothing
    expect(await ops.op({ ...input, claim: { ...input.claim, clientClass: 'web-cards' } }, CONTEXT)).toMatchObject({ state: 'done', result: { ok: true } });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('gives a handler no class where the claim names none, and keeps an artifact’s target before a sheet’s', async () => {
    const { ops, invoke, file } = lab();
    const input = put('op-sheet-00000002', {});
    await ops.op(input, CONTEXT);
    expect(invoke).toHaveBeenLastCalledWith('sheet.put', input.input, { ...CONTEXT, op: { opId: input.opId, opCreated: input.opCreated, ...CLAIM } });
    const ARTIFACT = '0a1b2c3d-0000-4000-8000-000000000001';
    const grant = { artifactId: ARTIFACT, tool: { server: 'notes', tool: 'search', mode: 'read' } };
    expect(await ops.op({ opId: 'op-target-00000009', opCreated: now(), claim: { ...CLAIM, target: `artifact:${ARTIFACT}`, sheet: SESSION }, name: 'artifacts.grantConnectorTool', input: grant }, CONTEXT)).toMatchObject({ state: 'done' });
    const claims = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { opId: string; claim?: { target: string | null } }).filter((line) => line.claim);
    expect(claims.map((line) => [line.opId, line.claim?.target])).toEqual([
      ['op-sheet-00000002', null], // sheet.put names no appSessionId, and this claim no session
      ['op-target-00000009', `artifact:${ARTIFACT}`],
    ]);
  });

  it('refuses, by the schema, a claim whose session is not an engine session id or whose class is not a device class', () => {
    expect(validateCommandInput('machine.op', put('op-sheet-00000003', { sheet: 'app-1' })).ok).toBe(false);
    expect(validateCommandInput('machine.op', put('op-sheet-00000004', { sheet: `${SESSION}/..` })).ok).toBe(false);
    expect(validateCommandInput('machine.op', put('op-sheet-00000005', { clientClass: 'web' })).ok).toBe(false);
    expect(validateCommandInput('machine.op', put('op-sheet-00000006', { clientClass: 'web-cards', sheet: SESSION })).ok).toBe(true);
  });
});
