// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §O's `session.spawn` and its Proves): the
// composed spawn on the spine's root (src/services/spine-root.test.ts's pattern), against the fake engine host and the
// fake bus: a session created on the project of its checkout, patched with the mode as sent and started on the
// machine's own settings, with a brief; `launchedBy` with the sealed action on the record when
// `machine.op` claimed it; an untrusted checkout and an existing branch refused with nothing left behind; a replayed
// `machine.op` answering the first spawn's id; a parked engine host woken by the spawn's need (#411); a new worktree on a
// branch of exactly its name from HEAD.
//
// P5 O12 M11 (docs/doperpowers/plans/2026-10-27-p5-o12-sminos-owners.md, Interfaces §H and its Proves): the spawned
// session's launches name its spawner, the proof file of its genuine sealed action written 0600 before each, at its start
// and its resume (a lost proof written again); its fork, the trust bootstrap and a session nobody spawned name nobody;
// the delete takes the proof with the record.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base64urlEncode, canonicalize, generateSigningKey, isAction, signStepUp, type Action } from 'org-protocol';
import type { ClientPort } from '@shared/client/port';
import { NO_CLIENT } from '@shared/client/port';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { machineHome } from '@shared/machine/machine-home';
import type { MachineRef } from '@shared/machine/ref';
import { status } from '../../../test/support/builders';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { FakeSpineHost } from '../../../test/support/fake-spine-host';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { OpLedger } from '@shared/host/op-ledger';
import { Index } from '../index/index';
import { openSpineData, startSpine, type SpineData, type SpineRoot } from '../spine-root';
import { buildEnvironment } from '../../engine-host/launch';
import { transcriptPathOf } from './context';
import { registerSpawn } from './spawn';
import type { AutoFallback } from '@shared/ipc/schema/settings';
import { knownShell } from '../../../test/support/known-shell';

const MACHINE = 'TestMachineRef00000000' as MachineRef;
const BUILD = '0.0.0+spawn-test';
const noClientPort = new Proxy({}, { get: () => async () => NO_CLIENT }) as unknown as ClientPort;
const ACTION = { action: 'session.spawn', args: { checkout: '/c' }, signature: 'sig-1' }; // the sealed action as a device sent it

describe('session.spawn on the spine', () => {
  let dir: ReturnType<typeof tempDir>;
  let profile: string;
  let config: string;
  let checkout: string;
  let sminos: string;
  let held: { data: SpineData; spine: SpineRoot }[];

  beforeEach(() => {
    dir = tempDir('maws-spawn-');
    profile = join(dir.path, 'ud');
    config = join(dir.path, 'claude');
    for (const path of [profile, config, join(dir.path, 'home')]) mkdirSync(path);
    checkout = realpathSync(mkdtempSync(join(dir.path, 'checkout-')));
    execFileSync('git', ['init', '-q', '-b', 'main', checkout]);
    execFileSync('git', ['-C', checkout, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one']);
    sminos = mkdtempSync('/tmp/o7-s-');
    held = [];
  });
  afterEach(() => {
    for (const { data, spine } of held.reverse()) {
      spine.stop();
      data.lock.release();
    }
    rmSync(sminos, { recursive: true, force: true });
    dir.dispose();
  });

  const trust = (directory: string) => writeFileSync(join(config, '.claude.json'), JSON.stringify({ projects: { [directory]: { hasTrustDialogAccepted: true } } }));

  // The spine with a project on the checkout and the direct route as the machine's setting; its engine host answers a
  // launch with the session ready, and a first message as sent. `parked`: the host is not up until a command's need
  // wakes it (mawsd's parked engine host; #411), and `need` counts those wakes.
  // Observation set 4's review: `autoFallback`, the machine's "When auto mode is unavailable"
  const composed = async ({ parked = false, seed, aboveCeiling, autoFallback, capabilities }: { capabilities?: string[]; parked?: boolean; seed?: (index: Index) => void; aboveCeiling?: (mode: string) => boolean; autoFallback?: AutoFallback } = {}) => {
    const seeded = new Index(join(profile, 'index.sqlite'));
    seeded.projects.add(checkout);
    seed?.(seeded);
    seeded.close();
    const data = await openSpineData(profile, { build: BUILD, systemRoot: join(dir.path, 'system') });
    data.machineSettings.update({ gateway: { defaultRoute: 'direct' } });
    if (autoFallback !== undefined) data.machineSettings.update({ permissions: { autoFallback } });
    const host = new FakeSpineHost();
    const launched: LaunchSpec[] = [];
    const proofs: ({ mode: number; text: string } | 'missing' | null)[] = []; // P5 O12 M11: each launch's proof file as the launch found it
    const sent: unknown[] = [];
    // the launch gate's configuration, accepted (the fake's own answers are void, which its schemas refuse: no other test
    // of it reaches a launch)
    host.answer('engine.configure', () => ({ path: '/usr/local/bin/claude', testedVersion: '2.1.0', version: '2.1.0', ok: true, error: null }));
    host.answer('engine.policy.set', () => ({ enabled: false, limitKiB: 0, totalKiB: 0, sampledAt: null, over: false, overWithoutCandidate: false, candidates: 0, settling: 0, releasing: null, blocked: [], lastRelease: null }));
    // the launch's input is the schema's parse, wider than LaunchSpec's type; the test reads only the spec it built
    host.answer('session.launch', (({ spec }: { spec: LaunchSpec }) => {
      launched.push(spec);
      const proofFile = spec.launchedBy?.proofFile;
      proofs.push(proofFile === undefined ? null : existsSync(proofFile) ? { mode: statSync(proofFile).mode & 0o777, text: readFileSync(proofFile, 'utf8') } : 'missing');
      // an attested launch records trust (a trust bootstrap's answer)
      const ready = { ...status(spec.appSessionId), trust: { attested: spec.trust !== null, recorded: spec.trust === null ? null : true } };
      setTimeout(() => host.emit('session.status', { appSessionId: spec.appSessionId, status: ready }), 5);
      return { status: 'launching', session: status(spec.appSessionId, { process: 'starting' }) };
    }) as never);
    host.answer('session.send', ({ content }: { content: unknown }) => {
      sent.push(content);
      return { messageUuid: null, disposition: 'sent', queueId: 'q-1' };
    });
    // P5 O12 M11: a resume's handoff from the transcript, the trust bootstrap's stop and forget, and a delete's forget
    host.answer('fs.unfollow', () => undefined);
    host.answer('session.stop', () => ({ exited: true, code: 0, signal: null }));
    host.answer('session.forget', () => undefined);
    let woken = false;
    const need = vi.fn(() => {
      if (woken) return;
      woken = true;
      void host.ready();
    });
    if (parked) Object.assign(host, { need });
    if (capabilities !== undefined) Object.assign(host, { peer: () => ({ capabilities }) });
    const bus = fakeBus();
    const spine = startSpine({
      profile, machine: MACHINE, data, hosts: host, bus, clientPort: noClientPort, interest: () => new Set(), browserSocket: () => null,
      trash: async () => {}, shell: knownShell({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: config }), env: { SMINOS_HOME: sminos },
      packaged: false, appPath: dir.path, devRoot: dir.path, home: join(dir.path, 'home'),
      ...(aboveCeiling === undefined ? {} : { aboveCeiling }), // U9 (M2): the machine's ceiling, as mawsd hands it
    });
    held.push({ data, spine });
    if (!parked) await host.ready();
    return { bus, host, launched, proofs, sent, need };
  };

  const record = async (bus: FakeBus, appSessionId: string) => {
    const got = await bus.invoke('session.get', { appSessionId });
    if (!got.ok) throw new Error(got.error.message);
    return got.value;
  };

  it('creates a session on the checkout’s project, with the mode as sent, on the machine’s route, and starts it with the brief', async () => {
    trust(checkout);
    const { bus, launched, sent } = await composed();
    const spawned = await bus.invoke('session.spawn', { checkout, brief: 'look at the tests', model: 'claude-opus-4', effort: 'high', permission_mode: 'acceptEdits' });
    expect(spawned).toEqual({ ok: true, value: { status: 'ok', appSessionId: expect.any(String) } });
    const appSessionId = (spawned as { value: { appSessionId: AppSessionId } }).value.appSessionId;
    await expect.poll(() => launched).toEqual([expect.objectContaining({ appSessionId, cwd: checkout, model: 'claude-opus-4', effort: 'high', permissionMode: 'acceptEdits', gateway: 'direct' })]);
    expect(await record(bus, appSessionId)).toMatchObject({ appId: appSessionId, directory: checkout });
    expect((await record(bus, appSessionId))?.launchedBy).toBeUndefined(); // a local client's own command claims nothing
    await expect.poll(() => sent).toEqual(['look at the tests']); // the brief, once the engine is ready
  });

  it('writes the claim and its sealed action as launchedBy, and answers a replayed op id with the first spawn', async () => {
    trust(checkout);
    const { bus, launched } = await composed();
    const op = {
      opId: '9b8f3a52-0000-4000-8000-0000000000b1', opCreated: new Date().toISOString(), claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' },
      name: 'session.spawn', input: { checkout, permission_mode: 'plan' }, action: ACTION,
    };
    const first = await bus.main('machine.op', op);
    expect(first).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { status: 'ok' } } } });
    const appSessionId = (first as { value: { result: { value: { appSessionId: string } } } }).value.result.value.appSessionId;
    expect((await record(bus, appSessionId))?.launchedBy).toEqual({ member: 'mem-a', device: 'dev-1', opId: op.opId, action: ACTION });
    expect(await bus.main('machine.op', op)).toEqual(first);
    await expect.poll(() => launched.map((spec) => spec.appSessionId)).toEqual([appSessionId]); // one session, launched once
  });

  // launchedBy write-once (O12 M11 reads it as a trust input): only session.spawn's handler writes it, from machine.op's
  // claim. session.create's, session.intent.patch's and session.update's inputs are strict, so one carrying launchedBy
  // is refused `invalid_input` before any handler; a spawned session's later updates keep the original.
  it('writes launchedBy through the spawn alone: create, the intent patch and an update carrying one are refused, and updates keep it', async () => {
    trust(checkout);
    const { bus } = await composed();
    const forged = { member: 'mallory', device: 'dev-x', opId: 'op-x', action: null };
    const projectId = ((await bus.invoke('session.projects.list', undefined)) as { value: { projects: { id: string; directory: string }[] } }).value.projects.find((p) => p.directory === checkout)!.id;
    expect(await bus.invoke('session.create', { projectId, location: null, launchedBy: forged })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    const created = await bus.invoke('session.create', { projectId, location: null });
    if (!created.ok) throw new Error(created.error.message);
    const id = created.value.appSessionId;
    expect(created.value.intent.launchedBy).toBeUndefined();
    expect(await bus.invoke('session.intent.patch', { appSessionId: id, patch: { launchedBy: forged } })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await bus.invoke('session.intent.get', { appSessionId: id })).toMatchObject({ ok: true, value: { appSessionId: id } });
    expect(((await bus.invoke('session.intent.get', { appSessionId: id })) as { value: { launchedBy?: unknown } }).value.launchedBy).toBeUndefined();

    const op = {
      opId: '9b8f3a52-0000-4000-8000-0000000000b2', opCreated: new Date().toISOString(), claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' },
      name: 'session.spawn', input: { checkout, permission_mode: 'default' }, action: ACTION,
    };
    const spawned = await bus.main('machine.op', op);
    const appSessionId = (spawned as { value: { result: { value: { appSessionId: string } } } }).value.result.value.appSessionId;
    const launchedBy = { member: 'mem-a', device: 'dev-1', opId: op.opId, action: ACTION };
    expect(await bus.invoke('session.update', { appSessionId, patch: { launchedBy: forged } })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await bus.invoke('session.update', { appSessionId, patch: { pinned: true, title: { text: 'Renamed', source: 'user' } } })).toMatchObject({ ok: true });
    expect(await bus.invoke('session.update', { appSessionId, patch: { archived: true } })).toMatchObject({ ok: true });
    expect(await record(bus, appSessionId)).toMatchObject({ pinned: true, archived: true, launchedBy });
  });

  // The milestone review's finding (orphaned claims), as the spine composes it: a spawn the last process claimed and
  // never kept answers the session it launched, read back by its launchedBy.opId; one that left no record answers
  // `expired` (its outcome unknown). Neither runs again.
  it('reads back an orphaned spawn claim from the record it launched, and says of one that left none that nothing was started', async () => {
    const opCreated = new Date().toISOString();
    const claim = (opId: string) => OpLedger.open(profile, 'spine-ops.jsonl').begin(opId, opCreated, { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1', target: null, name: 'session.spawn' }, () => null);
    expect(claim('9b8f3a52-0000-4000-8000-0000000000c1')).toEqual({ kind: 'claimed' });
    expect(claim('9b8f3a52-0000-4000-8000-0000000000c2')).toEqual({ kind: 'claimed' });
    const launchedBy = { member: 'mem-a', device: 'dev-1', opId: '9b8f3a52-0000-4000-8000-0000000000c1', action: ACTION };
    let launchedId = '';
    const { bus, launched } = await composed({
      seed: (index) => {
        launchedId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null }, launchedBy }).record.appId;
      },
    });
    const query = (opId: string) => bus.main('machine.opQuery', { opId, opCreated, tombstoneIfAbsent: true });
    expect(await query('9b8f3a52-0000-4000-8000-0000000000c1')).toMatchObject({ ok: true, value: { state: 'done', outcome: { ok: true, value: { status: 'ok', appSessionId: launchedId } } } });
    // RW9 F6: the record is written before an engine is started, so a start that left none is known not to have been
    const cutOff = { state: 'done', outcome: { ok: true, value: { status: 'refused', reason: 'the start was cut off as the machine’s MAWS ended' } } };
    expect(await query('9b8f3a52-0000-4000-8000-0000000000c2')).toMatchObject({ ok: true, value: cutOff });
    const replay = { opId: '9b8f3a52-0000-4000-8000-0000000000c2', opCreated, claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' }, name: 'session.spawn', input: { checkout, permission_mode: 'default' } };
    expect(await bus.main('machine.op', replay)).toMatchObject({ ok: true, value: { state: 'done', result: cutOff.outcome } });
    expect(launched).toEqual([]);
  });

  // #411's rule: the spawn's create waits on the session service's boot, which is a need for a parked engine host, and
  // nothing before the command wakes it
  it('wakes a parked engine host through its need, and spawns once the host is up', async () => {
    trust(checkout);
    const { bus, launched, need } = await composed({ parked: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(need).not.toHaveBeenCalled(); // composing and its events load nothing that wakes the host
    const spawned = await bus.invoke('session.spawn', { checkout, permission_mode: 'default' });
    expect(spawned).toMatchObject({ ok: true, value: { status: 'ok' } });
    expect(need).toHaveBeenCalled();
    await expect.poll(() => launched).toEqual([expect.objectContaining({ cwd: checkout, permissionMode: 'default' })]);
  });

  it('spawns in a new worktree of the requested name, on a new branch of exactly that name from HEAD', async () => {
    trust(checkout);
    const { bus, launched } = await composed();
    const head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const spawned = await bus.invoke('session.spawn', { checkout, worktree: 'feature-x', permission_mode: 'default' });
    expect(spawned).toMatchObject({ ok: true, value: { status: 'ok' } });
    const appSessionId = (spawned as { value: { appSessionId: string } }).value.appSessionId;
    const created = await record(bus, appSessionId);
    expect(created?.worktree).toEqual({ path: expect.stringContaining(join(checkout, '.claude', 'worktrees')), branch: 'feature-x' });
    const path = created!.worktree!.path;
    expect(execFileSync('git', ['-C', checkout, 'rev-parse', 'refs/heads/feature-x'], { encoding: 'utf8' }).trim()).toBe(head);
    expect(execFileSync('git', ['-C', path, 'symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).trim()).toBe('feature-x');
    await expect.poll(() => launched).toEqual([expect.objectContaining({ appSessionId, cwd: path })]);
  });

  // ---- P5 O12 M11: the spawner's launch ------------------------------------------------------------------------------

  const proofOf = (appSessionId: string) => join(profile, 'sessions', 'launched-by', `${appSessionId}.json`);
  // A spawn action as a device seals it (org-protocol's Action: device and opId, no member), its step-up signed
  const sealed = async (opId: string, args: Record<string, unknown>): Promise<Action> => {
    const created = new Date().toISOString();
    const action = { v: 1 as const, org: 'org-m11', machine: MACHINE, device: 'dev-1', opId, opCreated: created, action: 'session.spawn', args, nonce: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), created };
    return signStepUp(action, await generateSigningKey());
  };
  const phases = (bus: FakeBus, appSessionId: string) => bus.emittedOf('session.setup').filter((event) => event.appSessionId === appSessionId).map((event) => event.phase);
  // the variable the engine host gives the launch, over a capture that holds another
  const variableOf = (spec: LaunchSpec | undefined) => buildEnvironment(spec!, { MAWS_LAUNCHED_BY: '{"member":"captured"}' }, 'http://127.0.0.1:9', 4242, null, (spec!.sessionId ?? spec!.resume?.sessionId) as SessionId).MAWS_LAUNCHED_BY;

  it('starts a spawned session naming its spawner, the genuine sealed action’s proof written 0600 before the launch', async () => {
    trust(checkout);
    const { bus, launched, proofs } = await composed();
    const opId = '9b8f3a52-0000-4000-8000-0000000000d1';
    const input = { checkout, permission_mode: 'default', brief: 'look at the tests' };
    const action = await sealed(opId, input);
    expect(isAction(action)).toBe(true);
    const spawned = await bus.main('machine.op', { opId, opCreated: action.opCreated, claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' }, name: 'session.spawn', input, action });
    const appSessionId = (spawned as { value: { result: { value: { appSessionId: string } } } }).value.result.value.appSessionId;
    await expect.poll(() => launched.length).toBe(1);
    expect(launched[0]!.launchedBy).toEqual({ appSessionId, member: 'mem-a', device: 'dev-1', opId, proofFile: proofOf(appSessionId) });
    expect(variableOf(launched[0])).toBe(canonicalize(launched[0]!.launchedBy));
    // as the launch found it: whole, private, the envelope sminos's record checks (its member, device and opId the
    // variable's, the action's own device and opId the same), the action unchanged
    const proof = proofs[0];
    if (proof === null || proof === 'missing' || proof === undefined) throw new Error(`no proof at the launch: ${String(proof)}`);
    expect(proof.mode).toBe(0o600);
    expect(proof.text).toBe(canonicalize({ member: 'mem-a', device: 'dev-1', opId, action }));
    const envelope = JSON.parse(proof.text) as { member: string; device: string; opId: string; action: Action };
    expect(isAction(envelope.action)).toBe(true);
    expect(envelope.action).not.toHaveProperty('member');
    expect([envelope.action.device, envelope.action.opId]).toEqual([envelope.device, envelope.opId]);
    expect(statSync(dirname(proofOf(appSessionId))).mode & 0o077).toBe(0);
    await expect.poll(() => phases(bus, appSessionId)).toContain('ready');
  });

  // The UX wave (U9, M2): a fork another machine asks for, claimed by `machine.op`, is held to the ceiling the daemon hands
  // the spine (mawsd's endpoint's policy), answered `starting` once its record exists, and names no starter.
  it('holds a fork another machine asks for to the ceiling the daemon hands the spine, and runs one within it with no starter', async () => {
    trust(checkout);
    const engine = 'e0000000-0000-4000-8000-0000000000f1' as SessionId;
    const permissionMode = { requested: 'acceptEdits' as const, effective: 'acceptEdits' as const, refusal: null };
    let source = '' as AppSessionId;
    const above = new Set(['acceptEdits']);
    const { bus, launched } = await composed({
      aboveCeiling: (mode) => above.has(mode),
      seed: (index) => {
        source = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode }).record.appId;
        index.sessions.bindEngineId(source, engine);
      },
    });
    const transcript = await transcriptPathOf({ CLAUDE_CONFIG_DIR: config, HOME: join(dir.path, 'home') }, checkout, engine);
    mkdirSync(dirname(transcript), { recursive: true });
    writeFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: engine, uuid: 'u1', message: { role: 'user', content: 'hi' } })}\n`);
    const op = (n: number) => ({
      opId: `9b8f3a52-0000-4000-8000-0000000000f${n}`, opCreated: new Date().toISOString(), claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' },
      name: 'session.fork', input: { appSessionId: source, target: { kind: 'inPlace' }, message: null, rewindTo: null },
    });
    expect(await bus.main('machine.op', op(1))).toMatchObject({ ok: true, value: { state: 'done', result: { ok: false, error: { issues: { refusal: 'ceiling', mode: 'acceptEdits' } } } } });
    expect(launched).toEqual([]);
    above.clear();
    const ran = await bus.main('machine.op', op(2));
    expect(ran).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { status: 'starting' } } } });
    const forkId = (ran as { value: { result: { value: { appSessionId: string } } } }).value.result.value.appSessionId;
    expect(await record(bus, forkId)).toMatchObject({ appId: forkId, directory: checkout, permissionMode });
    expect((await record(bus, forkId))?.launchedBy).toBeUndefined();
    await expect.poll(() => launched.map((spec) => spec.appSessionId)).toEqual([forkId]);
    expect(launched[0]).not.toHaveProperty('launchedBy');
  });

  // Observation set 4's review: every launch admits Bypass permissions later (engine-host/launch.ts), so a session in auto
  // started or asked from another machine falls back, where the engine refuses auto, to no mode above the machine's
  // ceiling: a spawn, a fork and an acquisition another machine asks for, and every launch of a record a remote member
  // spawned; a fork or a start in this machine's own window keeps the machine's fallback.
  it('holds the auto fallback of a session started or asked from another machine to the ceiling, and no session of this machine’s own', async () => {
    trust(checkout);
    const engine = 'e0000000-0000-4000-8000-0000000000c1' as SessionId;
    const owned = 'e0000000-0000-4000-8000-0000000000c2' as SessionId;
    const permissionMode = { requested: 'auto' as const, effective: 'auto' as const, refusal: null };
    const above = new Set(['dontAsk', 'bypassPermissions']); // the ceiling auto
    let spawnedId = '' as AppSessionId;
    let localId = '' as AppSessionId;
    const { bus, launched } = await composed({
      autoFallback: 'bypassPermissions',
      aboveCeiling: (mode) => above.has(mode),
      seed: (index) => {
        const launchedBy = { member: 'mem-a', device: 'dev-1', opId: '9b8f3a52-0000-4000-8000-0000000000c0', action: ACTION as never };
        spawnedId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode, launchedBy }).record.appId;
        index.sessions.bindEngineId(spawnedId, engine);
        localId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode }).record.appId;
        index.sessions.bindEngineId(localId, owned);
      },
    });
    for (const id of [engine, owned]) {
      const transcript = await transcriptPathOf({ CLAUDE_CONFIG_DIR: config, HOME: join(dir.path, 'home') }, checkout, id);
      mkdirSync(dirname(transcript), { recursive: true });
      writeFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: id, uuid: 'u1', message: { role: 'user', content: 'hi' } })}\n`);
    }
    const claim = { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' };
    const fallbackOf = async (appSessionId: string) => {
      await expect.poll(() => launched.some((spec) => spec.appSessionId === appSessionId)).toBe(true);
      return launched.filter((spec) => spec.appSessionId === appSessionId).at(-1)!.permissionFallback;
    };
    const resultId = (outcome: unknown) => (outcome as { value: { result: { value: { appSessionId: string } } } }).value.result.value.appSessionId;

    // a spawn another machine asks for, in auto
    const spawn = await bus.main('machine.op', { opId: '9b8f3a52-0000-4000-8000-0000000000c3', opCreated: new Date().toISOString(), claim, name: 'session.spawn', input: { checkout, permission_mode: 'auto' }, action: ACTION });
    expect(spawn).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { status: 'ok' } } } });
    expect(await fallbackOf(resultId(spawn))).toBe('acceptEdits');
    // a fork another machine asks for, of a session of this machine's own
    const fork = await bus.main('machine.op', { opId: '9b8f3a52-0000-4000-8000-0000000000c4', opCreated: new Date().toISOString(), claim, name: 'session.fork', input: { appSessionId: localId, target: { kind: 'inPlace' }, message: null, rewindTo: null } });
    expect(fork).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { status: 'starting' } } } });
    expect(await fallbackOf(resultId(fork))).toBe('acceptEdits');
    // a fork in this machine's own window of the session a remote member spawned is this machine's own
    const localFork = await bus.invoke('session.fork', { appSessionId: spawnedId, target: { kind: 'inPlace' }, message: null, rewindTo: null });
    expect(localFork).toMatchObject({ ok: true, value: { status: 'starting' } });
    expect(await fallbackOf((localFork as { value: { appSessionId: string } }).value.appSessionId)).toBe('bypassPermissions');
    // the resume of the record a remote member spawned, asked here
    expect(await bus.invoke('session.start', { appSessionId: spawnedId, message: null, options: {} })).toMatchObject({ ok: true, value: { status: 'starting' } });
    expect(await fallbackOf(spawnedId)).toBe('acceptEdits');
    // an acquisition another machine asks for, of a session of this machine's own
    const acquired = await bus.main('machine.op', { opId: '9b8f3a52-0000-4000-8000-0000000000c5', opCreated: new Date().toISOString(), claim, name: 'session.acquire', input: { appSessionId: localId, reason: 'resume', options: {}, pressed: { conversation: owned } } });
    expect(acquired).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true } } });
    expect(await fallbackOf(localId)).toBe('acceptEdits');
    // a spawn asked in this machine's own window
    const local = await bus.invoke('session.spawn', { checkout, permission_mode: 'auto' });
    expect(await fallbackOf((local as { value: { appSessionId: string } }).value.appSessionId)).toBe('bypassPermissions');
  });

  // The ceiling travels with the acquisition that launches, not with the session's id: a second acquisition from another
  // machine, queued behind a first that answers a trust card, launches held to it after the first has ended.
  it('holds the auto fallback of a remote acquisition queued behind another remote one that answered a trust card', async () => {
    const owned = 'e0000000-0000-4000-8000-0000000000c6' as SessionId;
    const permissionMode = { requested: 'auto' as const, effective: 'auto' as const, refusal: null };
    let localId = '' as AppSessionId;
    const { bus, launched } = await composed({
      autoFallback: 'bypassPermissions',
      aboveCeiling: (mode) => mode === 'dontAsk' || mode === 'bypassPermissions', // the ceiling auto
      seed: (index) => {
        localId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode }).record.appId;
        index.sessions.bindEngineId(localId, owned);
      },
    });
    const transcript = await transcriptPathOf({ CLAUDE_CONFIG_DIR: config, HOME: join(dir.path, 'home') }, checkout, owned);
    mkdirSync(dirname(transcript), { recursive: true });
    writeFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: owned, uuid: 'u1', message: { role: 'user', content: 'hi' } })}\n`);
    const claim = { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' };
    const acquire = (n: number, options: Record<string, unknown>) =>
      bus.main('machine.op', { opId: `9b8f3a52-0000-4000-8000-0000000000d${n}`, opCreated: new Date().toISOString(), claim, name: 'session.acquire', input: { appSessionId: localId, reason: 'resume', options, pressed: { conversation: owned } } });
    const [card, accepted] = await Promise.all([acquire(1, {}), acquire(2, { trust: 'accepted' })]); // the checkout is not trusted
    expect(card).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { status: 'needs_trust' } } } });
    expect(accepted).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { status: 'ready', launched: true } } } });
    expect(launched.filter((spec) => spec.appSessionId === localId).map((spec) => spec.permissionFallback)).toEqual(['acceptEdits']);
  });

  it('resumes a spawned record naming its spawner, a lost proof written again first; its fork, the trust bootstrap and a session nobody spawned name nobody; the delete takes the proof', async () => {
    trust(checkout);
    const engine = 'e0000000-0000-4000-8000-0000000000e1' as SessionId;
    const action = await sealed('9b8f3a52-0000-4000-8000-0000000000d2', { checkout, permission_mode: 'default' });
    const launchedBy = { member: 'mem-a', device: 'dev-1', opId: action.opId, action };
    const permissionMode = { requested: 'default' as const, effective: 'default' as const, refusal: null };
    let spawnedId = '' as AppSessionId;
    let localId = '' as AppSessionId;
    const { bus, launched, proofs } = await composed({
      seed: (index) => {
        spawnedId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode, launchedBy }).record.appId;
        index.sessions.bindEngineId(spawnedId, engine);
        localId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode }).record.appId;
      },
    });
    const transcript = await transcriptPathOf({ CLAUDE_CONFIG_DIR: config, HOME: join(dir.path, 'home') }, checkout, engine);
    mkdirSync(dirname(transcript), { recursive: true });
    writeFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: engine, uuid: 'u1', message: { role: 'user', content: 'hi' } })}\n`);
    const named = { appSessionId: spawnedId, member: 'mem-a', device: 'dev-1', opId: action.opId, proofFile: proofOf(spawnedId) };
    const resumed = async (options: Record<string, unknown>, count: number) => {
      expect(await bus.invoke('session.start', { appSessionId: spawnedId, message: null, options })).toEqual({ ok: true, value: { status: 'starting', appSessionId: spawnedId } });
      await expect.poll(() => phases(bus, spawnedId).filter((phase) => phase === 'ready').length).toBe(count);
    };

    // its fork is a session of its own, whose record carries no spawner
    const forked = await bus.invoke('session.fork', { appSessionId: spawnedId, target: { kind: 'inPlace' }, message: null, rewindTo: null });
    expect(forked).toMatchObject({ ok: true, value: { status: 'starting' } });
    const forkId = (forked as { value: { appSessionId: AppSessionId } }).value.appSessionId;
    await expect.poll(() => phases(bus, forkId)).toContain('ready');
    expect(launched).toEqual([expect.objectContaining({ appSessionId: forkId, resume: { sessionId: engine, fork: true } })]);
    expect(launched[0]).not.toHaveProperty('launchedBy');
    expect(variableOf(launched[0])).toBeUndefined();
    expect(existsSync(proofOf(forkId))).toBe(false);

    // the resume, with no proof on disk: written before the launch, from the record
    expect(existsSync(proofOf(spawnedId))).toBe(false);
    await resumed({}, 1);
    expect(launched[1]).toMatchObject({ appSessionId: spawnedId, launchedBy: named });
    expect(variableOf(launched[1])).toBe(canonicalize(named));
    expect(proofs[1]).toEqual({ mode: 0o600, text: canonicalize({ member: 'mem-a', device: 'dev-1', opId: action.opId, action }) });

    // a resume whose trust bootstrap runs first: the bootstrap, under an id of its own, names nobody; the resume does
    writeFileSync(join(config, '.claude.json'), JSON.stringify({ projects: {} }));
    await resumed({ trust: 'accepted' }, 2);
    const [, , bootstrap, resume] = launched;
    expect(bootstrap).toMatchObject({ trust: { accepted: true }, resume: null });
    expect(bootstrap!.appSessionId).not.toBe(spawnedId);
    expect(bootstrap).not.toHaveProperty('launchedBy');
    expect(variableOf(bootstrap)).toBeUndefined();
    expect(proofs[2]).toBeNull();
    expect(resume).toMatchObject({ appSessionId: spawnedId, launchedBy: named });
    expect(variableOf(resume)).toBe(canonicalize(named));
    trust(checkout);

    // a session nobody spawned names nobody and leaves no proof
    expect(await bus.invoke('session.start', { appSessionId: localId, message: null, options: {} })).toMatchObject({ ok: true, value: { status: 'starting' } });
    await expect.poll(() => phases(bus, localId)).toContain('ready');
    expect(launched.at(-1)).toMatchObject({ appSessionId: localId });
    expect(launched.at(-1)).not.toHaveProperty('launchedBy');
    expect(variableOf(launched.at(-1))).toBeUndefined();
    expect(existsSync(proofOf(localId))).toBe(false);

    // the delete takes the proof with the record
    expect(existsSync(proofOf(spawnedId))).toBe(true);
    expect(await bus.invoke('session.delete', { appSessionId: spawnedId, stopIfLive: false })).toMatchObject({ ok: true, value: { status: 'deleted' } });
    expect(await record(bus, spawnedId)).toBeNull();
    expect(existsSync(proofOf(spawnedId))).toBe(false);
  });

  it('refuses an untrusted checkout, an unknown one, an existing branch and a mode that is none, leaving no intent', async () => {
    const { bus, launched } = await composed();
    expect(await bus.invoke('session.spawn', { checkout, permission_mode: 'default' })).toEqual({ ok: true, value: { status: 'refused', reason: 'untrusted' } });
    trust(checkout);
    expect(await bus.invoke('session.spawn', { checkout: join(checkout, 'sub'), permission_mode: 'default' })).toEqual({ ok: true, value: { status: 'refused', reason: 'unknown-checkout' } });
    execFileSync('git', ['-C', checkout, 'branch', 'existing'], { stdio: 'ignore' });
    expect(await bus.invoke('session.spawn', { checkout, worktree: 'existing', permission_mode: 'default' })).toEqual({ ok: true, value: { status: 'refused', reason: 'worktree-exists' } });
    expect(await bus.invoke('session.spawn', { checkout, permission_mode: 'yolo' })).toEqual({ ok: true, value: { status: 'refused', reason: 'permission_mode: yolo is not a permission mode' } });
    expect(await bus.invoke('session.intent.list', undefined)).toEqual({ ok: true, value: { intents: [] } });
    expect(launched).toEqual([]);
  });

  // 2026-11-06 (the New chat's machine first): `~` is a chat in this machine's home with no project, the home being the one
  // the home-root rule reads (machineHome, the realpath of os.homedir()), never `$HOME`; no worktree without a project.
  it('starts a `~` spawn in the machine’s home (machineHome) with no project, and refuses a worktree there', async () => {
    const home = machineHome();
    expect(home).toBe(realpathSync.native(homedir()));
    trust(home);
    const { bus, launched } = await composed();
    expect(await bus.invoke('session.spawn', { checkout: HOME_CHECKOUT, worktree: 'feature-x', permission_mode: 'default' })).toEqual({ ok: true, value: { status: 'refused', reason: 'worktree: a new worktree needs a project’s checkout' } });
    const spawned = await bus.invoke('session.spawn', { checkout: HOME_CHECKOUT, permission_mode: 'default' });
    expect(spawned).toEqual({ ok: true, value: { status: 'ok', appSessionId: expect.any(String) } });
    const appSessionId = (spawned as { value: { appSessionId: AppSessionId } }).value.appSessionId;
    await expect.poll(() => launched).toEqual([expect.objectContaining({ appSessionId, cwd: home })]);
    expect(await record(bus, appSessionId)).toMatchObject({ appId: appSessionId, directory: home, projectId: null });
  });

  // P5 O7 M9 ("Remote setup"): the trust card answered on the asking device (the endpoint admits `trust` from a machine
  // owner alone) runs the attested bootstrap the local start runs, then the session's own launch.
  it('runs the trust bootstrap for an untrusted checkout when the spawn carries `trust: accepted`, then launches the session', async () => {
    const { bus, launched } = await composed();
    const spawned = await bus.invoke('session.spawn', { checkout, permission_mode: 'default', trust: 'accepted' });
    expect(spawned).toMatchObject({ ok: true, value: { status: 'ok' } });
    const appSessionId = (spawned as { value: { appSessionId: AppSessionId } }).value.appSessionId;
    await expect.poll(() => launched.length).toBe(2);
    const [bootstrap, session] = launched;
    expect(bootstrap).toMatchObject({ cwd: checkout, trust: { accepted: true } });
    expect(bootstrap!.appSessionId).not.toBe(appSessionId);
    expect(session).toMatchObject({ appSessionId, cwd: checkout });
  });

  // RW9 F6 (docs/protocol/folder-binding.md, "A chat's start"): the folder the person opened, by the word the host gave it.
  describe('in a folder opened from another machine', () => {
    const ME = { enrollment: 'word-1', opened: [] };
    const OPENED = { capabilities: ['engine.enter'] };
    const folderIn = (name: string) => {
      const path = join(realpathSync(join(dir.path, 'home')), name);
      mkdirSync(path);
      return path;
    };
    const wordOf = async (bus: FakeBus, path: string, by = ME) => {
      const ask = async (command: string, input: unknown) => {
        const answer = await bus.main('folder.asked', { command, input, by });
        if (!answer.ok) throw new Error(answer.error.message);
        return answer.value as Record<string, string>;
      };
      const { binding } = await ask('folder.open', { path });
      return (await ask('folder.entry', { binding })).word!;
    };
    const spawnIn = async (bus: FakeBus, path: string, folder: string, more = {}) => {
      const answer = await bus.invoke('session.spawn', { checkout: path, folder, by: ME, permission_mode: 'default', until: 'ready', ...more });
      if (!answer.ok) throw new Error(answer.error.message);
      return answer.value as { status: 'ok'; appSessionId: AppSessionId } | { status: 'refused'; reason: string; folder?: true };
    };
    const swap = (path: string) => {
      renameSync(path, `${path}.was`);
      mkdirSync(path);
    };
    /** Where the launch's own words run the program that follows them, and its exit. */
    const runs = (spec: LaunchSpec) => {
      const [file, ...args] = [...(spec.enter ?? []), '/bin/pwd', '-P'];
      const { status: exit, stdout } = spawnSync(file!, args, { cwd: spec.cwd, encoding: 'utf8' });
      return { exit, at: stdout.trim() };
    };
    const projects = async (bus: FakeBus) => {
      const listed = await bus.invoke('session.projects.list', undefined);
      if (!listed.ok) throw new Error(listed.error.message);
      return (listed.value as unknown as { projects: { directory: string }[] }).projects.map((row) => row.directory);
    };

    it('starts in that folder, one no project knows and a linked worktree alike, and registers nothing', async () => {
      const { bus, launched, sent } = await composed(OPENED);
      const linked = join(realpathSync(join(dir.path, 'home')), 'linked');
      execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'other', linked], { stdio: 'ignore' });
      const before = await projects(bus);
      for (const path of [folderIn('plain'), linked]) {
        trust(path === linked ? checkout : path);
        const answer = await spawnIn(bus, path, await wordOf(bus, path));
        expect(answer).toEqual({ status: 'ok', appSessionId: expect.any(String) });
        const spec = launched.at(-1)!;
        expect(spec.cwd).toBe(path);
        expect(runs(spec)).toEqual({ exit: 0, at: path });
        const { appSessionId } = answer as { appSessionId: AppSessionId };
        expect((await record(bus, appSessionId))!.directory).toBe(path);
        // answered once the engine is ready
        expect(await bus.invoke('session.intent.list', undefined)).toEqual({ ok: true, value: { intents: [] } });
      }
      expect(await projects(bus)).toEqual(before);
      expect(sent).toEqual([]); // the first message comes by itself
    });

    // what a member who isn't the owner reads of a machine: its projects, which are its known checkouts too, and its sessions
    it('leaves others what a chat started in the folder by hand leaves them, before its first message and after', async () => {
      const { bus } = await composed(OPENED);
      const index = new Index(join(profile, 'index.sqlite')); // the engine's transcripts, as the spine's own index takes them in
      const read = async (path: string, id: AppSessionId) => {
        const listed = await bus.invoke('session.projects.list', undefined);
        const { projects: rows } = (listed as unknown as { value: { projects: Record<string, unknown>[] } }).value;
        const its = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(path, '<folder>').replaceAll(path.split('/').at(-1)!, '<name>').replaceAll(id, '<id>')) as Record<string, unknown>;
        const project = rows.find((row) => row.directory === path);
        const row = its((await record(bus, id))!);
        for (const at of [row, project === undefined ? {} : its(project)]) for (const key of Object.keys(at)) if (/At$/.test(key)) delete at[key];
        const { projectId, engineSessionId: _engine, ...rest } = row;
        void _engine;
        return { rows: rows.length, project: project === undefined ? null : Object.keys(its(project)).sort(), known: project !== undefined, filed: projectId !== null, row: rest };
      };
      const seen: Record<string, unknown[]> = {};
      for (const how of ['by-hand', 'from-elsewhere']) {
        const path = folderIn(how);
        trust(path);
        let id: AppSessionId;
        if (how === 'by-hand') {
          const created = await bus.invoke('session.create', { projectId: null, location: { kind: 'directory', path } });
          id = (created as unknown as { value: { appSessionId: AppSessionId } }).value.appSessionId;
          await bus.invoke('session.intent.patch', { appSessionId: id, patch: { permissionMode: 'default' } });
          expect(await bus.invoke('session.start', { appSessionId: id, message: null, options: {} })).toMatchObject({ value: { status: 'starting' } });
          await expect.poll(async () => (await bus.invoke('session.intent.list', undefined)) as unknown).toEqual({ ok: true, value: { intents: [] } });
        } else id = (await spawnIn(bus, path, await wordOf(bus, path)) as { appSessionId: AppSessionId }).appSessionId;
        const before = await read(path, id);
        // the first message: the engine writes the transcript
        const sessionId = `0000000${how.length}-0000-4000-8000-000000000001` as SessionId;
        index.sessions.bindEngineId(id, sessionId);
        index.sessions.upsertFromSummary(summary({ sessionId, directory: path, transcriptPath: join(config, 'projects', `${how}.jsonl`) }));
        seen[how] = [before, await read(path, id)];
      }
      index.close();
      const [before, after] = seen['by-hand'] as { known: boolean; rows: number }[];
      expect([before!.known, after!.known]).toEqual([false, true]); // its first message's transcript makes the folder one, as ever
      expect(seen['from-elsewhere']!.map((at) => ({ ...(at as object), rows: 0 }))).toEqual(seen['by-hand']!.map((at) => ({ ...(at as object), rows: 0 })));
    });

    it('starts nothing in another folder put in its place before the start, or as the engine starts', async () => {
      const { bus, host, launched } = await composed(OPENED);
      const path = folderIn('site');
      trust(path);
      const word = await wordOf(bus, path);
      swap(path);
      expect(await spawnIn(bus, path, word)).toEqual({ status: 'refused', reason: 'replaced', folder: true });
      expect(launched).toEqual([]);

      const again = await wordOf(bus, path);
      host.answer('session.launch', (({ spec }: { spec: LaunchSpec }) => {
        launched.push(spec);
        renameSync(path, `${path}.second`);
        mkdirSync(path);
        expect(runs(spec).exit).toBe(111);
        setTimeout(() => host.emit('session.status', { appSessionId: spec.appSessionId, status: status(spec.appSessionId, { process: 'exited' }) }), 5);
        return { status: 'launching', session: status(spec.appSessionId, { process: 'starting' }) };
      }) as never);
      expect(await spawnIn(bus, path, again)).toEqual({ status: 'refused', reason: 'replaced', folder: true });
      expect(launched).toHaveLength(1);
      // and nothing is left of it
      expect(await bus.invoke('session.intent.list', undefined)).toEqual({ ok: true, value: { intents: [] } });
      expect(await bus.invoke('session.get', { appSessionId: launched[0]!.appSessionId })).toEqual({ ok: true, value: null });
    });

    it('with an engine host that has no `enter`, takes the start back where the folder is another once the engine is ready', async () => {
      const { bus, host, launched } = await composed({ capabilities: [] });
      const path = folderIn('site');
      trust(path);
      expect(await spawnIn(bus, path, await wordOf(bus, path))).toMatchObject({ status: 'ok' });
      expect(launched[0]!.enter).toBeUndefined();
      const word = await wordOf(bus, path);
      host.answer('engine.sessions', () => launched.map((spec) => status(spec.appSessionId)));
      const answer = host['answers' as never]['session.launch' as never] as (input: { spec: LaunchSpec }) => unknown;
      host.answer('session.launch', ((input: { spec: LaunchSpec }) => (swap(path), answer(input))) as never);
      expect(await spawnIn(bus, path, word)).toEqual({ status: 'refused', reason: 'replaced', folder: true });
      expect(host.calls.filter((call) => call.name === 'session.stop')).toHaveLength(1);
    });

    it('reviews a registered checkout outside home through its binding before the accepted start', { timeout: 20_000 }, async () => {
      const { bus, launched } = await composed(OPENED);
      writeFileSync(join(checkout, '.mcp.json'), JSON.stringify({ mcpServers: { build: {} } }));
      const opened = await bus.main('folder.asked', { command: 'folder.open', input: { path: checkout }, by: ME });
      if (!opened.ok || opened.value?.status !== 'open') throw new Error(JSON.stringify(opened));
      const { binding } = opened.value;
      const entry = await bus.main('folder.asked', { command: 'folder.entry', input: { binding }, by: ME });
      if (!entry.ok || entry.value?.status !== 'stands') throw new Error(JSON.stringify(entry));
      const { word } = entry.value;
      expect(await spawnIn(bus, checkout, word)).toEqual({ status: 'refused', reason: 'untrusted' });
      expect(await bus.main('machine.setupTrust', { directory: checkout })).toMatchObject({ ok: false, error: { message: expect.stringContaining('outside-home') } });
      const review = () => bus.main('folder.asked', { command: 'folder.trust', input: { binding }, by: ME });
      const trust = { directory: checkout, trustKey: checkout, keyKind: 'repo', trusted: false, found: [{ file: '.mcp.json', summary: '1 MCP server: build' }] };
      expect(await review()).toMatchObject({ ok: true, value: { status: 'read', trust } });
      expect(launched).toEqual([]);
      expect(await spawnIn(bus, checkout, word, { trust: 'accepted' })).toMatchObject({ status: 'ok' });
      expect(launched).toHaveLength(2);
      for (const spec of launched) expect(runs(spec)).toEqual({ exit: 0, at: checkout });
      swap(checkout);
      expect(await review()).toEqual({ ok: true, value: { status: 'refused', reason: 'replaced' } });
    });

    it('asks for trust before anything starts, and the bootstrap runs in that folder too', async () => {
      const { bus, launched } = await composed(OPENED);
      const path = folderIn('site');
      const word = await wordOf(bus, path);
      expect(await spawnIn(bus, path, word)).toEqual({ status: 'refused', reason: 'untrusted' });
      expect(launched).toEqual([]);
      expect(await spawnIn(bus, path, word, { trust: 'accepted' })).toMatchObject({ status: 'ok' });
      expect(launched).toHaveLength(2);
      for (const spec of launched) expect(runs(spec)).toEqual({ exit: 0, at: path });
    });

    // its engine ended before the first message: until the conversation has a transcript, it is still that start
    it.each(['opened folder', 'older sender', 'new worktree', ...(process.platform === 'darwin' ? ['decomposed name'] : [])])('keeps the first attachment in the folder the host started in: %s', async (kind) => {
      const { bus, launched } = await composed(OPENED);
      const at = kind === 'opened folder' ? folderIn('site') : kind === 'decomposed name' ? folderIn('cafe\u0301') : checkout;
      trust(at.normalize('NFC'));
      const args = {
        checkout: at, permission_mode: 'default',
        ...(kind !== 'older sender' && { folder: await wordOf(bus, at), until: 'ready' }),
        ...(kind === 'new worktree' && { worktree: 'side' }),
      };
      const opId = '9b8f3a52-0000-4000-8000-0000000000e2';
      const action = await sealed(opId, args);
      const answer = await bus.main('machine.op', { opId, opCreated: action.opCreated, claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' }, action, name: 'session.spawn', input: { ...args, by: ME } });
      expect(answer).toMatchObject({ ok: true, value: { result: { value: { status: 'ok' } } } });
      const { appSessionId } = (answer as { value: { result: { value: { appSessionId: AppSessionId } } } }).value.result.value;
      await expect.poll(() => launched.length).toBe(1);
      const path = launched[0]!.cwd;
      const files = [{ name: 'doc.pdf', bytes: Buffer.from('%PDF-1.4\noriginal').toString('base64') }];
      const first = await bus.invoke('files.upload', { appSessionId, files });
      if (!first.ok || first.value.status !== 'ok') throw new Error(JSON.stringify(first));
      const saved = first.value.paths[0]!;
      expect(dirname(saved)).toBe(join(path, '.claude', 'desk-uploads', appSessionId));
      const read = () => bus.main('files.readUploads', { appSessionId, uploads: [{ uploadId: basename(saved), as: 'document' }] });
      expect(await read()).toMatchObject({ ok: true, value: { status: 'ok' } });

      swap(path);
      const refused = { ok: true, value: { status: 'refused', reason: expect.stringContaining('folder') } };
      expect(await bus.invoke('files.upload', { appSessionId, files })).toMatchObject(refused);
      expect(await bus.invoke('files.upload', { appSessionId, files, part: { upload: 'remoteUpload000000000A', index: 0, last: true } })).toMatchObject(refused);
      expect(existsSync(join(path, '.claude'))).toBe(false);
      mkdirSync(dirname(saved), { recursive: true });
      writeFileSync(saved, '%PDF-1.4\nreplacement');
      expect(await read()).toMatchObject(refused);
    });

    it('does not treat /clear as a return to an old path-only start, even before the next transcript', async () => {
      const launchedBy = { member: 'mem-a', device: 'dev-1', opId: 'op-1', action: ACTION };
      let appSessionId!: AppSessionId;
      const { bus } = await composed({ seed: (index) => {
        appSessionId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null }, launchedBy }).record.appId;
        const first = summary({ directory: checkout });
        index.sessions.bindEngineId(appSessionId, first.sessionId);
        index.sessions.upsertFromSummary(first);
        index.sessions.bindEngineId(appSessionId, '00000002-0000-4000-8000-000000000001' as SessionId);
      } });
      expect(await bus.invoke('files.upload', { appSessionId, files: [{ name: 'a.txt', bytes: 'YQ==' }] })).toMatchObject({ ok: true, value: { status: 'ok' } });
    });

    it('starts a chat that never got a message again in that folder, and not in another put in its place', async () => {
      const { bus, launched, sent } = await composed(OPENED);
      const path = folderIn('site');
      trust(path);
      const word = await wordOf(bus, path);
      const args = { checkout: path, folder: word, permission_mode: 'default', until: 'ready' };
      const answer = await bus.main('machine.op', { opId: '9b8f3a52-0000-4000-8000-0000000000e1', opCreated: new Date().toISOString(), claim: { member: 'mem-a', device: 'dev-1', fingerprint: 'fp-1' }, action: { action: 'session.spawn', args, signature: 'sig-1' }, name: 'session.spawn', input: { ...args, by: ME } });
      const { appSessionId } = (answer as { value: { result: { value: { appSessionId: AppSessionId } } } }).value.result.value;
      await expect.poll(async () => (await record(bus, appSessionId))?.engineSessionId ?? null).not.toBeNull();
      const start = () => bus.invoke('session.start', { appSessionId, message: { content: 'hello', display: 'hello' }, options: {} } as never);
      expect(await start()).toMatchObject({ ok: true, value: { status: 'starting' } });
      await expect.poll(() => launched.length).toBe(2);
      expect(runs(launched[1]!)).toEqual({ exit: 0, at: path });
      await expect.poll(() => sent.length).toBe(1);

      swap(path);
      await expect.poll(async () => (await start()) as unknown).toMatchObject({ ok: true, value: { status: 'starting' } });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(launched).toHaveLength(2);
      expect(sent).toHaveLength(1);
    });

    it('is refused without the member the endpoint judged, and for another’s word', async () => {
      const { bus } = await composed(OPENED);
      const path = folderIn('site');
      trust(path);
      const word = await wordOf(bus, path);
      expect(await spawnIn(bus, path, word, { by: undefined })).toMatchObject({ status: 'refused', folder: true });
      expect(await spawnIn(bus, path, word, { by: { ...ME, enrollment: 'word-2' } })).toEqual({ status: 'refused', reason: 'enrollment', folder: true });
    });
  });

  it('answers a start `until: ready` with what stopped it, and leaves nothing of it', async () => {
    const { bus, host } = await composed();
    trust(checkout);
    host.answer('session.launch', () => ({ status: 'refused', reason: 'settings_conflict', message: 'no' }) as never);
    expect(await bus.invoke('session.spawn', { checkout, permission_mode: 'default', until: 'ready' })).toEqual({ ok: true, value: { status: 'refused', reason: 'settings_conflict: no' } });
    expect(await bus.invoke('session.intent.list', undefined)).toEqual({ ok: true, value: { intents: [] } });
  });

  // RW9 F6: the rollback's own failure says `kept` of a session nobody has looked for
  it('says a start is there only where its session is, when its rollback failed', async () => {
    const id = 'app-x' as AppSessionId;
    for (const there of [true, false]) {
      let handler!: (input: unknown, context: unknown) => Promise<unknown>;
      const ended = { status: 'failed', appSessionId: id, message: 'rollback failed', resources: { worktree: null, record: 'kept', transcript: 'none' } };
      registerSpawn({ register: ((_: string, run: typeof handler) => void (handler = run)) as never, onEmitted: (() => () => {}) as never }, {
        recorded: () => there,
        projects: () => [{ id: 'p', directory: checkout }],
        sessions: { create: async () => ({ appSessionId: id }), patch: async () => ({}), startSession: async () => ({ status: 'starting' }), startEnd: () => Promise.resolve(ended), discard: async () => ({ leftover: null }) } as never,
      });
      expect(await handler({ checkout, permission_mode: 'default', until: 'ready' }, {})).toEqual(there ? { status: 'ok', appSessionId: id } : { status: 'refused', reason: 'rollback failed' });
    }
  });

  // RW9 F6: started, its engine gone before the first message came: there is no conversation for the engine to resume.
  it('starts a chat that never got a message anew under its own id, and one that did by resuming it', async () => {
    const { bus, launched } = await composed();
    trust(checkout);
    const spawned = await bus.invoke('session.spawn', { checkout, permission_mode: 'default', until: 'ready' });
    const { appSessionId } = (spawned as { value: { appSessionId: AppSessionId } }).value;
    await expect.poll(async () => (await record(bus, appSessionId))?.engineSessionId ?? null).not.toBeNull();
    const { engineSessionId } = (await record(bus, appSessionId))!;
    const start = () => bus.invoke('session.start', { appSessionId, message: { content: 'hello', display: 'hello' }, options: {} } as never);
    expect(await start()).toMatchObject({ ok: true, value: { status: 'starting' } });
    await expect.poll(() => launched.length).toBe(2);
    expect(launched[1]).toMatchObject({ appSessionId, resume: null, sessionId: engineSessionId });

    const transcript = await transcriptPathOf({ CLAUDE_CONFIG_DIR: config, HOME: join(dir.path, 'home') }, checkout, engineSessionId as SessionId);
    mkdirSync(dirname(transcript), { recursive: true });
    writeFileSync(transcript, '');
    await expect.poll(async () => (await start()) as unknown).toMatchObject({ ok: true, value: { status: 'starting' } });
    await expect.poll(() => launched.length).toBe(3);
    expect(launched[2]).toMatchObject({ resume: { sessionId: engineSessionId, fork: false }, sessionId: null });
  });

  it('keeps a chat whose start was answered by the ledger alone, its engine gone with the host', async () => {
    const launchedBy = { member: 'mem-a', device: 'dev-1', opId: '9b8f3a52-0000-4000-8000-0000000000d1', action: ACTION };
    let appSessionId = '' as AppSessionId;
    let kept = () => true;
    const { bus } = await composed({
      seed: (index) => {
        appSessionId = index.sessions.createForLaunch({ directory: checkout, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null }, launchedBy }).record.appId;
        const intent = (id: string) => ({
          appSessionId: id, projectId: null, createdAt: '2026-12-30T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z', kind: 'create', source: null, location: { kind: 'directory', path: checkout },
          additionalDirectories: [], model: null, effort: null, permissionMode: 'default', gateway: 'direct', trust: 'unanswered', trustKey: null, message: null, draft: null, launchedBy,
          progress: { engineSessionId: null, bootstrap: null, trustRecorded: false, worktree: null, launch: null, send: null, lastFailure: null },
        });
        const never = '9b8f3a52-0000-4000-8000-0000000000d2'; // another start, cut off before it had a record
        mkdirSync(join(profile, 'sessions', 'intents'), { recursive: true });
        for (const id of [appSessionId, never]) writeFileSync(join(profile, 'sessions', 'intents', `${id}.json`), JSON.stringify(intent(id)));
        kept = () => existsSync(join(profile, 'sessions', 'intents', `${appSessionId}.json`)) || existsSync(join(profile, 'sessions', 'intents', `${never}.json`));
      },
    });
    await expect.poll(async () => await bus.invoke('session.intent.list', undefined)).toEqual({ ok: true, value: { intents: [] } });
    expect(kept()).toBe(false);
    // with an engine session, by which another machine's request for it is placed (src/endpoint/targets.ts)
    expect(await record(bus, appSessionId)).toMatchObject({ appId: appSessionId, directory: checkout, engineSessionId: expect.any(String) });
  });
});
