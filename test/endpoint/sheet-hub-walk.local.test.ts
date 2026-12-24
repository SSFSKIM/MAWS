// What the hub holds of a sheet's text (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M4; B15's hub half), against desk-hub's Worker in Miniflare (hub-scene.ts): a phone (`web-cards`) on a channel the hub's
// relay carries reads a reference whose body holds a random marker, and a question whose text holds another, from a real
// sheet service, while sminos uploads that question's `question` event to the project log (the parent's §11: a question's
// text reaches the hub there already; a body does not). Both markers reach the phone. The body's is in no frame the endpoint
// sent the hub, no line the hub's runtime logged, no push it sent (decrypted), no frame an app socket received and no byte
// of the directory its storage is persisted in. The question's is in the endpoint's `events` frames alone and, at the hub,
// in the project log's storage alone. The count is fed by the spine's seam (sheet-push.local.test.ts' kind).
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryOrgView, type ChannelMessage } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { CommandName } from '@shared/ipc/schema';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import type { EndpointOptions, SheetWaiting, SheetWaitingSource } from '../../src/endpoint';
import { registerSheetRemote } from '../../src/services/sheet/remote';
import { createSheetService, registerSheet } from '../../src/services/sheet/service';
import { fakeBus } from '../support/fake-bus';
import { FAKE_SMINOS, rewriteState, seedRecord } from '../support/sheet-records';
import { SheetDevice } from '../support/sheet-device';
import { RelayDialer } from './carriers';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, credentials, ORG, persisted, sleep, startHubScene, terminalMember, until, uuid, type HubScene } from './hub-scene';
import { knownShell } from '../support/known-shell';

let scene: HubScene;
/** How long the case waits to see that nothing more arrives. */
const QUIET_MS = 1200;
const AT = '2026-11-30T10:00:00.000Z';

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
 * The spine's sheet service as the endpoint's seam sees it (sheet-push.local.test.ts' `sheetSeam`): `scan` is a load's first
 * scan, `set` a later read of one record. The records the resolver places a sheet by are sminos's, through the endpoint's
 * RL10 link; the index's bindings place none.
 */
function sheetsSeam() {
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
    options: { sheets, sheetBindings: { ready: () => true, of: () => null } } satisfies EndpointOptions,
    scan(next: Map<string, SheetWaiting>) {
      records = new Map(next);
      for (const listener of [...inventories]) listener();
    },
    set: (session: string, waiting: SheetWaiting) => void records?.set(session, waiting),
  };
}

const waiting = (ids: string[], stamp: string): SheetWaiting => ({ ids, live: ids, stamp });

/**
 * A machine with the spine's real sheet service over a scratch sminos home (sheet-world.ts' composition, its door
 * stand-in and ledger left out: nothing here is put), the endpoint's reads of the bindings finding no binding.
 */
function sheetMachine(): { services: FakeServices; home: string; cleanup(): void } {
  const services = fakeServices();
  const home = fs.mkdtempSync(join(tmpdir(), 'hub-walk-home-'));
  const bus = fakeBus();
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: knownShell({ PATH: process.env.PATH ?? '' }),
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
    home,
    cleanup() {
      service.stop();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

describe('B15: a sheet’s text over the hub’s relay', () => {
  it('reaches the phone in a reference’s body, and is in nothing the hub logged, pushed or stored but the question’s text in its project log', { timeout: 120_000 }, async () => {
    const bodyMarker = `walk-body-${uuid()}`;
    const questionMarker = `walk-question-${uuid()}`;
    const session = uuid();
    const project = uuid();
    const machine = sheetMachine();
    const spine = sheetsSeam();
    const from = { up: scene.up.length, pushes: scene.hub.pushes.length };
    const endpoint = await scene.enrolled(machine.services, 'hub-walk-b15', spine.options, () => machine.cleanup());
    const ref = machine.services.machine.ref;
    const sminos = await scene.sminos(machine.services);
    sminos.send({ t: 'hello', project, name: 'walk-log', have: {} }); // sminos relays the project's log
    sminos.send(terminalMember(session, project));
    sminos.send({ t: 'restated' });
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
    const writer = `hub-walk-b15/${session}`;
    sminos.send({ t: 'events', project, events: [{ ts: new Date().toISOString(), writer, seq: 1, kind: 'question', from: 'asker', text: [question], choices: [], src: `sheet:${session}:q3` }] });
    spine.set(session, waiting(['q1', 'q2', 'q3'], 'stamp-1'));
    endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 3 } } });
    await until(async () => (await scene.pushedSince(from.pushes)).length > 0, 'the push');
    await until(() => scene.sentBy(ref, from.up).some((f) => f.t === 'events'), 'the question’s event uploaded');

    // A's device, on a channel the hub's relay carries
    const relayed = await RelayDialer.open(scene.hub.url, ref, credentials(ADMIN));
    try {
      const device = new Device({
        identity: { org: ORG, member: scene.A, device: scene.aw.device.id, clientClass: 'web-cards', channelKey: scene.aw.channel, build: 'hub-walk', capabilities: ['rl2.sheet-cards'] },
        org: memoryOrgView({ chain: [...scene.chain] }),
        authenticator: scene.passkey,
      });
      const reader = new SheetDevice(device, await device.open(() => relayed.dial(), ref), ref, new URL(scene.hub.url).origin);
      const read = await until(async () => {
        const answer = await reader.body(session, { ref: sha });
        return answer.ok ? answer : null;
      }, 'the body served');
      expect(read).toMatchObject({ ok: true, output: { kind: 'text', text: body } });
      await reader.channel.send({ t: 'sub', sub: 'cards', session: { lane: 'A', id: session }, view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
      await until(() => JSON.stringify(reader.part('cards').whole ?? null).includes(question), 'the question’s text on the phone');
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
