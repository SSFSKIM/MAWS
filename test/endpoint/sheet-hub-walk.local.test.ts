// The walk at the hub (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M4; B14,
// B15's hub half): what the endpoint tells desk-hub's Worker (in Miniflare, hub-scene.ts), and what the hub then holds,
// sends and pushes, in two worlds that differ only in the sheets of a machine's sessions. Each world is a real endpoint,
// enrolled and listed in the suite's org, with sminos on its RL10 socket (fake-sminos.ts) relaying one project and
// reporting three sessions: one listed, one private, and one listed in a project sminos does not relay. sminos uploads
// the same log events in both worlds (the listed session's snapshot and a question), refuses one the hub sent
// (`rejected`), and the hub plays the endpoint a forged one, which the endpoint refuses up (`rejected`). The count is fed
// by the spine's seam (sheet-push.local.test.ts' kind): in one world no session has a sheet; in the other each has one,
// whose questions are asked, answered and whose records go. Every text frame the endpoint sends the hub is read off its
// socket; the two worlds' frames are equal but for the listed session's `notify` frames, which carry no field beyond
// today's (the project log's `hello`, `events` and `rejected` among the equal: they are sminos's, not the sheet's); the
// hub pushes only to that session's owner, keeps no count of the other two, and a member who does not own it is sent
// nothing but the one `presence` frame each of those `notify` frames makes, holding exactly what that frame told.
//
// B15: a phone (`web-cards`) on a channel the hub's relay carries reads a reference whose body holds a random marker,
// and a question whose text holds another, from a real sheet service, while sminos uploads that question's `question`
// event to the project log (the parent's §11: a question's text reaches the hub there already; a body does not). Both
// markers reach the phone. The body's is in no frame the endpoint sent the hub, no line the hub's runtime logged, no push
// it sent (decrypted), no frame an app socket received and no byte of the directory its storage is persisted in. The
// question's is in the endpoint's `events` frames alone and, at the hub, in the project log's storage alone. The walk is
// run again for the MAWS app's device (`native-mac`, its `sheet.body` as C6.1 built it), with the same absences asserted.
//
// A quiet machine's MAWS-run session (the composite's §6): a stopped session (lane B, its engine session held by sminos,
// the engine host running it not) whose sheet is empty at first is not joined and not listed; a question arriving on it
// joins its member to its app session, lists it, counts it and pushes it to its owner once.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4, H15; its fix
// round): a terminal session X whose record Y comes to keep, read by the owner's phone over the hub's relay. While sminos
// lists X alone, the phone's standing is on X alone, and once Y keeps the record it is refused the body under either
// address; once sminos lists Y, owned as X is, the phone reads it under either.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64urlEncode, memoryOrgView, signEvent, type ChannelMessage, type DeviceClass } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { CommandName } from '@shared/ipc/schema';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import type { EndpointOptions, SheetBindingSource, SheetWaiting, SheetWaitingSource } from '../../src/endpoint';
import { registerSheetRemote } from '../../src/services/sheet/remote';
import { createSheetService, registerSheet, type SheetService } from '../../src/services/sheet/service';
import { fakeBus } from '../support/fake-bus';
import { FAKE_SMINOS, rewriteState, seedRecord } from '../support/sheet-records';
import { SheetDevice } from '../support/sheet-device';
import { RelayDialer } from './carriers';
import type { TestDevice } from './org-fixtures';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, credentials, ORG, persisted, sleep, startHubScene, terminalMember, until, uuid, type Frame, type HubScene, type Presence, type Pushed } from './hub-scene';
import type { FakeSminos } from './rl10/fake-sminos';

let scene: HubScene;
/** How long a step waits to see that nothing more arrives. */
const QUIET_MS = 1200;
const AT = '2026-11-30T10:00:00.000Z';
const CARDS = ['rl2.sheet-cards'];
/** The name sminos's log-plane hello gives each project it relays. */
const LOG_NAME = 'walk-log';

beforeAll(async () => {
  scene = await startHubScene();
}, 120_000);

afterAll(async () => {
  await scene?.stop();
});

type Counted = { listing: string | null; told: number; ids: string[] };
function counted(services: FakeServices, session: string): Counted | null {
  const path = join(services.machine.stateDir, 'sheet-counted.json');
  if (!fs.existsSync(path)) return null;
  return (JSON.parse(fs.readFileSync(path, 'utf8')) as { sheets: Record<string, Counted> | null }).sheets?.[session] ?? null;
}

/**
 * The spine's sheet service as the endpoint's seam sees it, over several sessions (sheet-push.local.test.ts' `sheetSeam`,
 * widened): `scan` is a load's scan (its inventory told when it is the first or its set of records changed, as the seam's
 * contract says), `set` a later read of one record. The records the resolver places a sheet by are sminos's, through
 * the endpoint's RL10 link; `bindings` the index's (none places anywhere unless given).
 */
function sheetsSeam(bindings: SheetBindingSource = { ready: () => true, of: () => null }) {
  let records: Map<string, SheetWaiting> | null = null;
  const inventories = new Set<() => void>();
  const sheets: SheetWaitingSource = {
    all: () => (records === null ? null : { complete: true, records: new Map(records) }),
    of: (id) => (records === null ? null : records.get(id)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: () => () => {},
    load: () => {},
  };
  return {
    options: { sheets, sheetBindings: bindings } satisfies EndpointOptions,
    scan(next: Map<string, SheetWaiting>) {
      const changed = records === null || [...records.keys()].sort().join() !== [...next.keys()].sort().join();
      records = new Map(next);
      if (changed) for (const listener of [...inventories]) listener();
    },
    set: (session: string, waiting: SheetWaiting) => void records?.set(session, waiting),
  };
}

const waiting = (ids: string[], stamp: string): SheetWaiting => ({ ids, live: ids, stamp });

/** sminos relaying `project` to the hub (its log-plane hello), then its members, restated. */
function report(sminos: FakeSminos, project: string, members: Frame[]): void {
  sminos.send({ t: 'hello', project, name: LOG_NAME, have: {} });
  for (const member of members) sminos.send(member);
  sminos.send({ t: 'restated' });
}

/** An event of member B's device in `project`'s log as the hub would serve it, its words changed after b1 signed them. */
async function forgedWords(project: string, seq: number, session: string): Promise<Record<string, unknown>> {
  const at = new Date().toISOString();
  const draft = { kind: 'human', from: 'human', member: scene.B, to: [{ session, alias: 'asker' }], text: 'from b1', created: at, nonce: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))) };
  const signed = await signEvent({ org: ORG, project }, draft, scene.b1.channel.privateKey, scene.b1.channel.pub);
  return { ...signed, writer: `hub/${scene.B}`, seq, ts: at, text: 'words b1 never signed' };
}

/** A frame with each world's names put as their roles, and what a signature, a clock or a lease makes of it as one word. */
const VOLATILE = new Set(['sig', 'issued', 'revision', 'generation', 'leaseGeneration', 'at', 'ts', 'created', 'stateVersion']);
function normalized(value: unknown, names: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    let out = value;
    for (const [name, role] of names) out = out.split(name).join(role);
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => normalized(item, names));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, VOLATILE.has(key) ? '<volatile>' : normalized(item, names)]));
  }
  return value;
}

const isPresence = (frame: Frame): frame is Frame & Presence => frame.t === 'presence';
/** The project log's frames up (RL10's relay through the hub link, uplink.ts' `events` and log-relay.ts' `rejected`). */
const LOG_FRAMES = new Set(['events', 'rejected']);

type Seen = {
  hidden: boolean;
  names: Map<string, string>;
  ref: string;
  sessions: { L: string; V: string; U: string };
  projects: { P1: string; P2: string };
  /** Every text frame but `hb` the endpoint sent the hub, from its enrollment. */
  frames: Frame[];
  pushes: Pushed[];
  /** What the owner's and B's app sockets received once the sheets began, and the last presence each had before. */
  owner: Frame[];
  other: Frame[];
  before: { owner: Presence; other: Presence };
  /** What sminos was refused (none, as the hub takes its events). */
  refused: Frame[];
  listings: unknown;
};

/** One world walked: `hidden`, each session has a sheet whose questions are asked, answered and whose record goes; else none has one. */
async function walkHub(hidden: boolean): Promise<Seen> {
  const sessions = { L: uuid(), V: uuid(), U: uuid() };
  const projects = { P1: uuid(), P2: uuid() };
  const spine = sheetsSeam();
  const services = fakeServices();
  const ref = services.machine.ref;
  const name = `hub-walk-${hidden ? 'sheet' : 'none'}`;
  const from = { up: scene.up.length, pushes: scene.hub.pushes.length };
  const endpoint = await scene.enrolled(services, name, spine.options);
  const sminos = await scene.sminos(services);
  report(sminos, projects.P1, [
    terminalMember(sessions.L, projects.P1),
    terminalMember(sessions.V, projects.P1, { access: 'private' }),
    terminalMember(sessions.U, projects.P2), // a project sminos opened no log of: not relayed
  ]);
  await until(async () => (await scene.listingsOf(ref)).some((l) => l.body.session === sessions.L), 'the listing stored');
  await until(() => endpoint.listings.listed(sessions.L) !== null, 'the listing current for notify');

  // the project log, alike in both worlds: sminos's own events up, its refusal of an event the hub sent, and the
  // endpoint's of a forged one the hub plays it
  const writer = `${name}/${sessions.L}`;
  const ts = new Date().toISOString();
  sminos.send({
    t: 'events',
    project: projects.P1,
    events: [
      { ts, writer, seq: 1, kind: 'joined', session: sessions.L, alias: 'asker' },
      { ts, writer, seq: 2, kind: 'question', from: 'asker', text: ['Which way?'], choices: ['left', 'right'], src: `sheet:${sessions.L}:q1` },
    ],
  });
  await until(() => scene.sentBy(ref, from.up).some((f) => f.t === 'events' && (f.events as Array<{ seq: number }>).some((e) => e.seq === 2)), 'the events uploaded');
  sminos.send({ t: 'rejected', project: projects.P1, event: { writer: `hub/${scene.B}`, seq: 1 }, reason: 'bad-code', message: 'its signature did not verify on import' });
  await endpoint.rl10.relay.fromHub({ t: 'events', project: projects.P1, events: [await forgedWords(projects.P1, 2, sessions.L)] });
  await until(() => scene.sentBy(ref, from.up).filter((f) => f.t === 'rejected').length === 2, 'both rejections up');

  const owner = await scene.appSocket(ref, ADMIN);
  const other = await scene.appSocket(ref, scene.MEMBER_B);
  await sleep(QUIET_MS);
  const mark = { owner: owner.length, other: other.length };
  const lastPresence = (frames: Frame[]) => frames.filter(isPresence).at(-1)!;
  const before = { owner: lastPresence(owner), other: lastPresence(other) };

  const all = Object.values(sessions);
  const each = (ids: string[], stamp: string) => new Map(all.map((session) => [session, waiting(ids, stamp)]));
  const hint = () => {
    for (const session of all) endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 1 } } });
  };
  // the spine's first scan: a question waits on each session's sheet, or there is no sheet
  spine.scan(hidden ? each(['q1'], 'stamp-0') : new Map());
  if (hidden) await until(() => counted(services, sessions.L)?.told === 1, 'the baseline confirmed');
  await sleep(QUIET_MS);
  // a question asked on each: the hint comes in both worlds, a sheet to read behind it in one
  if (hidden) for (const session of all) spine.set(session, waiting(['q1', 'q2'], 'stamp-1'));
  hint();
  if (hidden) await until(() => counted(services, sessions.L)?.ids.includes('q2') === true, 'q2 counted');
  await sleep(QUIET_MS);
  // the first answered
  if (hidden) for (const session of all) spine.set(session, waiting(['q2'], 'stamp-2'));
  hint();
  if (hidden) await until(() => counted(services, sessions.L)?.told === 1, 'the answered question settled');
  await sleep(QUIET_MS);
  // the records go
  spine.scan(new Map());
  await sleep(2 * QUIET_MS);

  const frames = scene.sentBy(ref, from.up);
  // each presence B is sent is made by one of the listed session's notify frames: wait for as many as there are
  const notified = frames.filter((frame) => frame.t === 'notify' && frame.session === sessions.L).length;
  await until(() => other.slice(mark.other).length >= notified, 'a presence per notify', 10_000);
  await sleep(QUIET_MS);
  const names = new Map<string, string>([
    [ref, '<ref>'],
    [name, '<name>'],
    [sessions.L, '<listed>'],
    [sessions.V, '<private>'],
    [sessions.U, '<unrelayed>'],
    [projects.P1, '<relayed project>'],
    [projects.P2, '<unrelayed project>'],
  ]);
  return {
    hidden,
    names,
    ref,
    sessions,
    projects,
    frames,
    pushes: await scene.pushedSince(from.pushes),
    owner: owner.slice(mark.owner),
    other: other.slice(mark.other),
    before,
    refused: sminos.received.filter((frame) => frame.t === 'refused'),
    listings: normalized(await scene.listingsOf(ref), names),
  };
}

const NOTIFY_FIELDS = ['kind', 'pending', 'project', 'session', 't'];

describe('the walk at the hub (B14)', () => {
  it('tells the hub the same with a sheet as without, but for the listed session’s notify frames; pushes only to its owner; counts nothing of a private or unrelayed session; a non-owner sees one presence per notify', { timeout: 180_000 }, async () => {
    const worlds: Seen[] = [];
    onTestFailed(() => {
      for (const w of worlds) console.log(`world ${w.hidden ? 'with sheets' : 'without'}:\n${w.frames.map((frame) => JSON.stringify(normalized(frame, w.names))).join('\n')}\nB saw:\n${w.other.map((f) => JSON.stringify(normalized(f, w.names))).join('\n')}`);
    });
    worlds.push(await walkHub(false));
    worlds.push(await walkHub(true));
    const [none, sheet] = worlds as [Seen, Seen];

    // the endpoint's frames: equal in every field but the listed session's notify frames, which carry today's fields alone
    const isNotify = (s: Seen) => (frame: Frame) => frame.t === 'notify' && frame.session === s.sessions.L;
    expect(none.frames.filter((frame) => frame.t === 'notify')).toEqual([]);
    const notifies = sheet.frames.filter(isNotify(sheet));
    // the walk's own sequence, pinned: the baseline's one question, a second asked, one answered, the last answered
    const told: Array<[string, number]> = [['settled', 1], ['waiting', 2], ['settled', 1], ['settled', 0]];
    expect(notifies).toEqual(told.map(([kind, pending]) => ({ t: 'notify', session: sheet.sessions.L, project: sheet.projects.P1, kind, pending })));
    for (const frame of notifies) expect(Object.keys(frame).sort()).toEqual(NOTIFY_FIELDS);
    expect(sheet.frames.filter((frame) => frame.t === 'notify' && !isNotify(sheet)(frame))).toEqual([]); // nothing of the private or unrelayed session
    const rest = (s: Seen) => s.frames.filter((frame) => !isNotify(s)(frame)).map((frame) => JSON.stringify(normalized(frame, s.names))).sort();
    expect(rest(sheet)).toEqual(rest(none));
    // among them the project log's, which the sheet moves nothing of: sminos's events and both refusals, the hub taking every event
    const log = (s: Seen) => rest(s).filter((text) => LOG_FRAMES.has((JSON.parse(text) as Frame).t));
    expect(log(none).filter((text) => text.startsWith('{"t":"events"')).length).toBeGreaterThan(0);
    expect(log(none).filter((text) => text.startsWith('{"t":"rejected"'))).toHaveLength(2);
    expect(log(sheet)).toEqual(log(none));
    expect(none.refused).toEqual([]);
    expect(sheet.refused).toEqual([]);
    // what the hub holds of the machine's sessions: the same listings
    expect(sheet.listings).toEqual(none.listings);

    // pushes: none without a sheet; with one, to the listed session's owner alone, for the question asked after the
    // baseline, the whole notice the v2 push carries
    expect(none.pushes).toEqual([]);
    expect(sheet.pushes.map(({ to, notice }) => ({ to, notice }))).toEqual([{ to: 'A', notice: { project: sheet.projects.P1, machine: sheet.ref, session: sheet.sessions.L, kind: 'waiting' } }]);

    // B, who does not own the session: nothing without a sheet; with one, one presence frame per notify, in today's shape,
    // holding what it held before with the listed session's entry as that notify told it (none once it tells 0)
    for (const s of worlds) expect(s.before.other.pending, `${s.hidden ? 'with' : 'without'} sheets, before`).toEqual({});
    expect(none.other).toEqual([]);
    expect(sheet.other).toHaveLength(told.length);
    sheet.other.forEach((frame, i) => {
      const [kind, count] = told[i]!;
      const pending: Presence['pending'] = Object.fromEntries(Object.entries(sheet.before.other.pending).filter(([session]) => session !== sheet.sessions.L));
      if (count > 0) pending[sheet.sessions.L] = { project: sheet.projects.P1, kind, pending: count };
      expect(frame, `B's presence ${i}`).toEqual({ t: 'presence', online: true, pending });
    });
    // the owner's count at the hub: the same frames, of the listed session alone
    expect(none.owner.filter(isPresence)).toEqual([]);
    expect(sheet.owner.filter(isPresence)).toEqual(sheet.other);
  });
});

/**
 * A machine with the spine's real sheet service over a scratch sminos home (sheet-world.ts' composition, its door
 * stand-in and ledger left out: nothing here is put), the endpoint's reads of the bindings finding no binding.
 */
function sheetMachine(): { services: FakeServices; service: SheetService; home: string; cleanup(): void } {
  const services = fakeServices();
  const home = fs.mkdtempSync(join(tmpdir(), 'hub-walk-home-'));
  const bus = fakeBus();
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '' }),
    env: { MAWS_SMINOS_CLI: FAKE_SMINOS },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: (name, payload) => void bus.emit(name, payload),
    timing: { pollMs: 40, debounceMs: 10 },
  });
  registerSheet(service, bus.register);
  registerSheetRemote(service, bus.register, { bindings: { ready: () => true, of: () => null } });
  const client = endableClientRef('endpoint');
  services.dispatch = async (owner, name, input, from): Promise<HostResponse> => {
    if (owner !== 'machine') return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: `no ${owner} here (${name})` } };
    return { t: 'res', id: '0', ...(await bus.main(name as CommandName, input, { client: from ?? client, remote: true })) } as HostResponse;
  };
  return {
    services,
    service,
    home,
    cleanup() {
      service.stop();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

// The same walk for each device class that reads a body: the phone's (`sheet.cardsBody` behind its `sheet.body`) and the
// MAWS app's (`sheet.body` as C6.1 built it). Only the phone subscribes to `cards`, so only it is shown the question's text.
const READERS: Array<{ clientClass: DeviceClass; device: () => TestDevice; capabilities: string[]; origin: () => string | undefined }> = [
  { clientClass: 'web-cards', device: () => scene.aw, capabilities: CARDS, origin: () => new URL(scene.hub.url).origin },
  { clientClass: 'native-mac', device: () => scene.a1, capabilities: ['rl2.sheet'], origin: () => undefined },
];

describe.each(READERS)('B15: a sheet’s text over the hub’s relay ($clientClass)', ({ clientClass, device: deviceOf, capabilities, origin }) => {
  it('reaches the device in a reference’s body, and is in nothing the hub logged, pushed or stored but the question’s text in its project log', { timeout: 120_000 }, async () => {
    const bodyMarker = `walk-body-${uuid()}`;
    const questionMarker = `walk-question-${uuid()}`;
    const session = uuid();
    const project = uuid();
    const machine = sheetMachine();
    const spine = sheetsSeam();
    const from = { up: scene.up.length, pushes: scene.hub.pushes.length };
    const endpoint = await scene.enrolled(machine.services, `hub-walk-b15-${clientClass}`, spine.options, () => machine.cleanup());
    const ref = machine.services.machine.ref;
    const sminos = await scene.sminos(machine.services);
    report(sminos, project, [terminalMember(session, project)]);
    await until(async () => (await scene.listingsOf(ref)).some((l) => l.body.session === session), 'the listing stored');
    await until(() => endpoint.listings.listed(session) !== null, 'the listing current for notify');
    const owner = await scene.appSocket(ref, ADMIN);
    const other = await scene.appSocket(ref, scene.MEMBER_B);

    // the record: the references fixture's, and a question asked whose text holds one marker and whose reference's body the other
    seedRecord(machine.home, 'references', 'before', session);
    const body = `# Notes\nThe expiry check: ${bodyMarker}\n`;
    const sha = createHash('sha256').update(body).digest('hex');
    fs.writeFileSync(join(machine.home, 'sheet', session, 'refs', sha), body);
    spine.scan(new Map([[session, waiting(['q1', 'q2'], 'stamp-0')]]));
    await until(() => counted(machine.services, session)?.told === 2, 'the baseline confirmed');
    const question = `Does the note keep ${questionMarker}?`;
    rewriteState(machine.home, session, (state) => ({
      ...state,
      nextId: state.nextId + 1,
      questions: [
        ...state.questions,
        {
          ...state.questions.at(-1),
          id: `q${state.nextId}`,
          revision: 1,
          question,
          askedAt: AT,
          callId: 'toolu_01Marker001',
          references: [{ abs: '/work/proj/notes.md', bytes: body.length, kind: 'text', mtimeMs: 1764496800000, numLines: 2, path: 'notes.md', sha256: sha, size: body.length, startLine: 1, totalLines: 2 }],
        },
      ],
    }));
    // the project log's `question` event of it, as sminos writes it from the record
    const writer = `hub-walk-b15-${clientClass}/${session}`;
    sminos.send({ t: 'events', project, events: [{ ts: new Date().toISOString(), writer, seq: 1, kind: 'question', from: 'asker', text: [question], choices: [], src: `sheet:${session}:q3` }] });
    spine.set(session, waiting(['q1', 'q2', 'q3'], 'stamp-1'));
    endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 3 } } });
    await until(async () => (await scene.pushedSince(from.pushes)).length > 0, 'the push');
    await until(() => scene.sentBy(ref, from.up).some((f) => f.t === 'events'), 'the question’s event uploaded');

    // A's device, on a channel the hub's relay carries
    const relayed = await RelayDialer.open(scene.hub.url, ref, credentials(ADMIN));
    try {
      const own = deviceOf();
      const device = new Device({
        identity: { org: ORG, member: scene.A, device: own.device.id, clientClass, channelKey: own.channel, build: 'hub-walk', capabilities },
        org: memoryOrgView({ chain: [...scene.chain] }),
        ...(clientClass === 'web-cards' ? { authenticator: scene.passkey } : {}),
      });
      const reader = new SheetDevice(device, await device.open(() => relayed.dial(), ref), ref, origin());
      const read = await until(async () => {
        const answer = await reader.body(session, { ref: sha });
        return answer.ok ? answer : null;
      }, 'the body served');
      expect(read).toMatchObject({ ok: true, output: { kind: 'text', text: body } });
      if (clientClass === 'web-cards') {
        await reader.channel.send({ t: 'sub', sub: 'cards', session: { lane: 'A', id: session }, view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
        await until(() => JSON.stringify(reader.part('cards').whole ?? null).includes(question), 'the question’s text on the phone');
      }
      await sleep(QUIET_MS);
    } finally {
      relayed.close();
    }

    // the push, whole, holds neither marker
    const pushes = await scene.pushedSince(from.pushes);
    expect(pushes.map(({ to, notice }) => ({ to, notice }))).toEqual([{ to: 'A', notice: { project, machine: ref, session, kind: 'waiting' } }]);
    for (const push of pushes) for (const marker of [bodyMarker, questionMarker]) expect(push.text).not.toContain(marker);
    // the hub's runtime logged neither
    for (const line of scene.hub.runtimeLogs) for (const marker of [bodyMarker, questionMarker]) expect(line.message).not.toContain(marker);
    // what the endpoint sent the hub: the body in no frame; the question's text in the project log's `events` alone, never
    // in this child's frames (`listing`, `notify`) nor any other
    const sent = scene.sentBy(ref, from.up).map((frame) => ({ t: frame.t, text: JSON.stringify(frame) }));
    expect(sent.filter((f) => f.text.includes(bodyMarker)).map((f) => f.t)).toEqual([]);
    expect(sent.some((f) => f.t === 'events' && f.text.includes(questionMarker))).toBe(true);
    expect(sent.filter((f) => f.text.includes(questionMarker) && f.t !== 'events').map((f) => f.t)).toEqual([]);
    // what the app sockets of the owner and of B received: neither
    for (const frame of [...owner, ...other]) for (const marker of [bodyMarker, questionMarker]) expect(JSON.stringify(frame)).not.toContain(marker);
    // what the hub stores (the read is the hub's: it holds the listing): the body nowhere; the question's text only in the
    // project log's storage (the Project object's), which holds it
    const stored = persisted(scene.hub.persist);
    expect(stored.some((file) => file.bytes.includes(session))).toBe(true);
    for (const file of stored) expect(file.bytes.includes(bodyMarker), file.path).toBe(false);
    const holding = stored.filter((file) => file.bytes.includes(questionMarker)).map((file) => file.path);
    expect(holding.length, 'the project log holds the question’s text').toBeGreaterThan(0);
    for (const path of holding) expect(path, `stored where: ${holding.join(', ')}`).toMatch(/(^|[\\/])[^\\/]*Project[\\/]/);
  });
});

describe('a moved conversation’s sheet over the hub’s relay (the question sheet’s C8, M4: H15)', () => {
  it('refuses the phone standing on X alone the body under either address once Y keeps the record, and serves it under either once it stands on Y', { timeout: 120_000 }, async () => {
    const [X, Y] = [uuid(), uuid()];
    const project = uuid();
    const machine = sheetMachine();
    // the endpoint's step reads the record's keeper as the real sheet service resolves it
    const spine = sheetsSeam({
      ready: () => true,
      of: () => null,
      record: (session) => {
        const resolved = machine.service.resolve(session);
        return resolved === null ? null : { storage: resolved.storage, keeper: resolved.keeper, keeperGen: resolved.keeperGen, ...(resolved.unreadable === true ? { unreadable: true as const } : {}) };
      },
    });
    const endpoint = await scene.enrolled(machine.services, 'hub-walk-moved', spine.options, () => machine.cleanup());
    const ref = machine.services.machine.ref;
    const sminos = await scene.sminos(machine.services);
    report(sminos, project, [terminalMember(X, project)]);
    await until(() => endpoint.rl10.members.get(X) !== null, 'X’s member held');
    seedRecord(machine.home, 'references', 'before', X);
    const readme = await until(async () => (await machine.service.read(X))?.open.find((q) => q.id === 'q1')?.references.find((r) => r.path === 'README.md')?.sha256, 'the README’s reference');

    const relayed = await RelayDialer.open(scene.hub.url, ref, credentials(ADMIN));
    try {
      const device = new Device({
        identity: { org: ORG, member: scene.A, device: scene.aw.device.id, clientClass: 'web-cards', channelKey: scene.aw.channel, build: 'hub-walk', capabilities: CARDS },
        org: memoryOrgView({ chain: [...scene.chain] }),
        authenticator: scene.passkey,
      });
      const phone = new SheetDevice(device, await device.open(() => relayed.dial(), ref), ref, new URL(scene.hub.url).origin);
      // before the move: X's own record, read on X's standing
      await until(async () => ((await phone.body(X, { ref: readme })).ok ? true : null), 'X’s body served');

      // Y keeps the record (sminos's adoption), and sminos lists X alone: nothing of the record on X's standing
      rewriteState(machine.home, X, (state) => ({ ...state, keeper: Y, keeperGen: 1 }));
      await until(() => machine.service.resolve(Y)?.storage === X, 'the service holds the record as kept by Y');
      for (const address of [X, Y]) expect(await phone.body(address, { ref: readme }), address).toEqual({ ok: false, code: 'class' });

      // sminos lists Y, owned as X is: the phone stands on the keeper, and reads the record under either address
      sminos.send(terminalMember(Y, project));
      sminos.send({ t: 'restated' });
      await until(() => endpoint.rl10.members.get(Y) !== null, 'Y’s member held');
      for (const address of [X, Y]) {
        const read = await until(async () => {
          const answer = await phone.body(address, { ref: readme });
          return answer.ok ? answer : null;
        }, `the body under ${address === X ? 'X' : 'Y'}`);
        expect(read).toMatchObject({ ok: true, output: { kind: 'text' } });
        expect(JSON.stringify(read), 'the provenance is the endpoint’s, never the phone’s').not.toContain('keeperGen');
      }
    } finally {
      relayed.close();
    }
  });
});

describe('a quiet machine’s MAWS-run session at the hub (§6)', () => {
  it('lists, counts and pushes a stopped MAWS-run session once a question arrives on a sheet that was empty, and joins nothing before', { timeout: 120_000 }, async () => {
    const engine = uuid();
    const app = uuid();
    const project = uuid();
    const spine = sheetsSeam({ ready: () => true, of: (session) => (session === engine ? { appSessionId: app } : null) });
    const services = fakeServices();
    const dispatch = services.dispatch;
    // the engine host runs, and runs nothing of this session: its member is held unjoined
    services.dispatch = async (owner, name, input, from): Promise<HostResponse> => (owner === 'engine-host' && name === 'engine.sessions' ? { t: 'res', id: '0', ok: true, value: [] } : dispatch(owner, name, input, from));
    const ref = services.machine.ref;
    const from = { up: scene.up.length, pushes: scene.hub.pushes.length };
    const endpoint = await scene.enrolled(services, 'hub-walk-stopped', spine.options);
    const sminos = await scene.sminos(services);
    report(sminos, project, [{ t: 'member', session: engine, alias: 'stopped', project, lane: 'B', state: 'idle', title: 'Asks while stopped', cwd: '/work/hub-walk', owners: ['@machine'], ownersProof: [], origin: { kind: 'maws' } }]);
    await until(() => endpoint.rl10.members.get(engine) !== null, 'the member held');
    const owner = await scene.appSocket(ref, ADMIN);
    const other = await scene.appSocket(ref, scene.MEMBER_B);
    const listed = () => scene.sentBy(ref, from.up).filter((frame) => frame.t === 'listing' || frame.t === 'notify');

    // the spine's first scan: the sheet is there and empty, so nothing joins and nothing is listed or told
    spine.scan(new Map([[engine, waiting([], 'stamp-0')]]));
    await sleep(2 * QUIET_MS);
    expect(endpoint.rl10.members.listingId(engine)).toBeNull();
    expect(await scene.listingsOf(ref)).toEqual([]);
    expect(listed()).toEqual([]);

    // a question arrives: the member joined to its app session, listed, counted, and its owner pushed
    spine.set(engine, waiting(['q1'], 'stamp-1'));
    endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session: engine, summary: { open: 1 } } });
    await until(async () => (await scene.listingsOf(ref)).some((l) => l.body.session === app), 'the listing under its app session');
    await until(async () => (await scene.pushedSince(from.pushes)).length > 0, 'the push');
    await until(() => counted(services, engine)?.ids.includes('q1') === true, 'q1 counted at the hub’s confirmation');
    await sleep(QUIET_MS);
    expect(endpoint.rl10.members.listingId(engine)).toBe(app);
    expect((await scene.pushedSince(from.pushes)).map(({ to, notice }) => ({ to, notice }))).toEqual([{ to: 'A', notice: { project, machine: ref, session: app, kind: 'waiting' } }]);
    expect(scene.sentBy(ref, from.up).filter((frame) => frame.t === 'notify')).toEqual([{ t: 'notify', session: app, project, kind: 'waiting', pending: 1 }]);
    const count = { t: 'presence', online: true, pending: { [app]: { project, kind: 'waiting', pending: 1 } } };
    expect(owner.filter(isPresence).at(-1)).toEqual(count);
    expect(other.filter(isPresence).at(-1)).toEqual(count);
    expect(counted(services, engine)).toMatchObject({ listing: app, told: 1, ids: ['q1'] });
  });

  it('lists, counts and pushes a stopped MAWS-run session whose question waited before its project relayed, once sminos’s hello arrives (M4’s re-review)', { timeout: 120_000 }, async () => {
    const engine = uuid();
    const app = uuid();
    const project = uuid();
    const spine = sheetsSeam({ ready: () => true, of: (session) => (session === engine ? { appSessionId: app } : null) });
    const services = fakeServices();
    const dispatch = services.dispatch;
    services.dispatch = async (owner, name, input, from): Promise<HostResponse> => (owner === 'engine-host' && name === 'engine.sessions' ? { t: 'res', id: '0', ok: true, value: [] } : dispatch(owner, name, input, from));
    const ref = services.machine.ref;
    const from = { up: scene.up.length, pushes: scene.hub.pushes.length };
    const endpoint = await scene.enrolled(services, 'hub-walk-relayed-late', spine.options);
    const sminos = await scene.sminos(services);
    // the member first, its project not relayed yet
    sminos.send({ t: 'member', session: engine, alias: 'stopped', project, lane: 'B', state: 'idle', title: 'Asks before its project relays', cwd: '/work/hub-walk', owners: ['@machine'], ownersProof: [], origin: { kind: 'maws' } });
    sminos.send({ t: 'restated' });
    await until(() => endpoint.rl10.members.get(engine) !== null, 'the member held');
    const owner = await scene.appSocket(ref, ADMIN);
    const other = await scene.appSocket(ref, scene.MEMBER_B);
    const listed = () => scene.sentBy(ref, from.up).filter((frame) => frame.t === 'listing' || frame.t === 'notify');
    spine.scan(new Map([[engine, waiting([], 'stamp-0')]])); // the baseline
    // then its question: the session would not be listed, so nothing joins, lists, counts or pushes
    spine.set(engine, waiting(['q1'], 'stamp-1'));
    endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session: engine, summary: { open: 1 } } });
    await sleep(2 * QUIET_MS);
    expect(endpoint.rl10.members.listingId(engine)).toBeNull();
    expect(await scene.listingsOf(ref)).toEqual([]);
    expect(listed()).toEqual([]);
    expect(await scene.pushedSince(from.pushes)).toEqual([]);

    // sminos's hello last: the project relays, and the join waiting on it is asked again with nothing else moving
    sminos.send({ t: 'hello', project, name: LOG_NAME, have: {} });
    await until(async () => (await scene.listingsOf(ref)).some((l) => l.body.session === app), 'the listing under its app session');
    await until(async () => (await scene.pushedSince(from.pushes)).length > 0, 'the push');
    await until(() => counted(services, engine)?.ids.includes('q1') === true, 'q1 counted at the hub’s confirmation');
    await sleep(QUIET_MS);
    expect(endpoint.rl10.members.listingId(engine)).toBe(app);
    expect((await scene.pushedSince(from.pushes)).map(({ to, notice }) => ({ to, notice }))).toEqual([{ to: 'A', notice: { project, machine: ref, session: app, kind: 'waiting' } }]);
    expect(scene.sentBy(ref, from.up).filter((frame) => frame.t === 'notify')).toEqual([{ t: 'notify', session: app, project, kind: 'waiting', pending: 1 }]);
    const count = { t: 'presence', online: true, pending: { [app]: { project, kind: 'waiting', pending: 1 } } };
    expect(owner.filter(isPresence).at(-1)).toEqual(count);
    expect(other.filter(isPresence).at(-1)).toEqual(count);
  });
});
