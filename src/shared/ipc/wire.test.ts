// P5 O1 M6 (OX1): the committed wire manifest holds the code to the compatibility rule. A change to the wire between
// builds is additive (WIRE_MINOR bumped by one and the manifest rewritten) or breaking (a major). `pnpm wire:manifest`
// runs this file with MAWS_WIRE_MANIFEST_WRITE=1 to rewrite the manifest when the change allows it (and
// wire-fingerprint.test.ts, which rewrites the wire fingerprint beside it);
// MAWS_WIRE_MANIFEST_WRITE=rebase rewrites a rendering-only difference (a zod upgrade, an annotation) at the same minor.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_CAPABILITY, BROWSER_ENGINE_CAPABILITY, ClientHelloV2Schema, CONNECTORS_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY, ENGINE_MAWS_TOOLS_CAPABILITY, ENGINE_PRESTART_CAPABILITY, ENGINE_PROVISIONAL_WINDOW_CAPABILITY, ENGINE_QUESTION_SHEET_CAPABILITY, ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY, ENGINE_ROUTE_MACHINE_CAPABILITY, ENGINE_TURN_BOUND_STOP_CAPABILITY, FOLLOW_OWNERS_CAPABILITY, HOLDER_CAPABILITY, HOST_BROWSER_WORK_CAPABILITY, HOST_RENDER_CAPABILITY, MACHINE_ARTIFACTS_CAPABILITY, MACHINE_DELIVERY_CAPABILITY, MACHINE_PROJECT_ACTS_CAPABILITY, MACHINE_RENDER_CAPABILITY, MACHINE_SPINE_CAPABILITY, PEER_CAPABILITIES, PTY_FRAMES_CAPABILITY, RENDER_CLIENT_CAPABILITY, SESSION_FACTS_CAPABILITY, ServerWelcomeV2Schema, SOCKET_PROTOCOL } from '../host/socket-protocol';
import { HostRequestSchema, HostRequestV2Schema } from './host-protocol';
import { REGISTRY, type WireRegistry } from './registry';
import { classifyWireChange, WIRE_CAPABILITIES, WIRE_MAJOR, WIRE_MINOR, wireManifestOf, type WireManifest } from './wire';
import type { AppSessionId, SessionId } from '../graph/ids';
import { SessionRecordSchema } from '../graph/session';
import { TranscriptSummarySchema } from '../wire/store';
import { FsBindingSchema, FsScanKnownSchema } from './schema/fs';
import { LaneADeliverySchema, LaneAStateSchema } from './schema/lane-a';
import { record } from '../../../test/support/builders';

const MANIFEST_PATH = fileURLToPath(new URL('./wire-manifest.json', import.meta.url));
const MODE = process.env.MAWS_WIRE_MANIFEST_WRITE;

// One minified entry per line, so a diff of the manifest shows which entries changed.
function formatManifest(manifest: WireManifest): string {
  const lines = Object.entries(manifest.entries).map(([name, entry]) => `${JSON.stringify(name)}:${JSON.stringify(entry)}`);
  return `{"major":${manifest.major},"minor":${manifest.minor},"capabilities":${JSON.stringify(manifest.capabilities)},"entries":{\n${lines.join(',\n')}\n}}\n`;
}

type Verdict = { ok: true; write: WireManifest | null } | { ok: false; message: string };
const RUN = 'run pnpm wire:manifest';

// What the gate says of `current` (at WIRE_MAJOR and WIRE_MINOR) against the committed manifest, in `mode`.
function verdict(committed: WireManifest | null, current: WireManifest, mode: string | undefined): Verdict {
  const fail = (message: string): Verdict => ({ ok: false, message });
  const write: Verdict = { ok: true, write: current };
  if (committed === null) return mode === '1' && current.minor === 0 ? write : fail(`no wire manifest is committed: set WIRE_MINOR to 0 and ${RUN}`);
  if (current.major !== committed.major) {
    if (current.major < committed.major) return fail(`WIRE_MAJOR ${current.major} is below the manifest’s ${committed.major}`);
    if (current.minor !== 0) return fail(`WIRE_MAJOR was raised to ${current.major}: a new major starts at WIRE_MINOR 0`);
    return mode === '1' ? write : fail(`WIRE_MAJOR was raised to ${current.major}: ${RUN} to record its wire`);
  }
  const { additive, breaking } = classifyWireChange(committed, current);
  if (breaking.length > 0) return fail(`breaking change to the wire at ${breaking.join(', ')}: it takes a major (raise WIRE_MAJOR with SOCKET_PROTOCOL); no minor can carry it`);
  if (additive.length > 0) {
    const at = `additive change to the wire at ${additive.join(', ')}`;
    if (current.minor === committed.minor) return fail(`${at}: bump WIRE_MINOR to ${committed.minor + 1} and ${RUN}`);
    if (current.minor !== committed.minor + 1) return fail(`${at}: WIRE_MINOR must be ${committed.minor + 1}, one past the manifest’s ${committed.minor}, not ${current.minor}`);
    return mode === '1' ? write : fail(`${at}, at WIRE_MINOR ${current.minor}: ${RUN} to record it`);
  }
  if (current.minor !== committed.minor) return fail(`WIRE_MINOR is ${current.minor}, but the wire has not changed since the manifest’s minor ${committed.minor}`);
  if (formatManifest(current) !== formatManifest(committed)) {
    return mode === 'rebase' ? write : fail('the wire manifest’s rendering differs with no change of shape (a zod upgrade, or an annotation): rewrite it with MAWS_WIRE_MANIFEST_WRITE=rebase pnpm wire:manifest');
  }
  return { ok: true, write: null };
}

// The production gate: this build's wire against the committed manifest. An authorized write (pnpm wire:manifest) comes
// first; the assertion after it is against what is committed then, so a valid minor or major rewrite passes as it is.
describe('the committed wire manifest', () => {
  it('holds this build’s wire: WIRE_MAJOR (the socket protocol), WIRE_MINOR, WIRE_CAPABILITIES and every entry', () => {
    expect(WIRE_MAJOR).toBe(SOCKET_PROTOCOL);
    const current = wireManifestOf(REGISTRY);
    const committed = existsSync(MANIFEST_PATH) ? (JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as WireManifest) : null;
    const answer = verdict(committed, current, MODE);
    if (!answer.ok) throw new Error(answer.message);
    if (answer.write) writeFileSync(MANIFEST_PATH, formatManifest(answer.write));
    expect(readFileSync(MANIFEST_PATH, 'utf8')).toBe(formatManifest(current));
  });
});

// The gate's verdicts on a manifest changed by hand, since a test cannot edit the registry's source.
describe('the manifest gate', () => {
  const base: WireManifest = { major: 3, minor: 4, capabilities: ['area.kept'], entries: { 'events.a': { type: 'object', properties: { x: { type: 'string' } }, required: ['x'], additionalProperties: false } } };
  const withEntry = (minor: number, entry: unknown, major = 3): WireManifest => ({ major, minor, capabilities: base.capabilities, entries: { 'events.a': entry } });
  const withCapabilities = (minor: number, capabilities: string[]): WireManifest => ({ ...base, minor, capabilities });
  const optionalAdded = { type: 'object', properties: { x: { type: 'string' }, y: { type: 'number' } }, required: ['x'], additionalProperties: false };

  it('passes an unchanged wire at the manifest’s minor, and refuses a minor bumped with nothing to record', () => {
    expect(verdict(base, base, undefined)).toEqual({ ok: true, write: null });
    expect(verdict(base, { ...base, minor: 5 }, undefined)).toMatchObject({ ok: false, message: expect.stringContaining('has not changed since the manifest’s minor 4') });
  });

  it('fails an additive change until WIRE_MINOR is one past the manifest’s and the manifest is rewritten', () => {
    expect(verdict(base, withEntry(4, optionalAdded), undefined)).toEqual({ ok: false, message: 'additive change to the wire at events.a.properties.y: bump WIRE_MINOR to 5 and run pnpm wire:manifest' });
    expect(verdict(base, withEntry(4, optionalAdded), '1')).toMatchObject({ ok: false });
    expect(verdict(base, withEntry(6, optionalAdded), '1')).toMatchObject({ ok: false, message: expect.stringContaining('WIRE_MINOR must be 5') });
    expect(verdict(base, withEntry(5, optionalAdded), undefined)).toMatchObject({ ok: false, message: expect.stringContaining('run pnpm wire:manifest to record it') });
    expect(verdict(base, withEntry(5, optionalAdded), '1')).toEqual({ ok: true, write: withEntry(5, optionalAdded) });
    expect(verdict(base, withEntry(5, optionalAdded), 'rebase')).toMatchObject({ ok: false });
  });

  it('fails a breaking change in every mode, naming each path and saying it takes a major', () => {
    const removed = { type: 'object', properties: {}, additionalProperties: false };
    for (const mode of [undefined, '1', 'rebase']) {
      expect(verdict(base, withEntry(5, removed), mode)).toEqual({ ok: false, message: 'breaking change to the wire at events.a.properties.x: it takes a major (raise WIRE_MAJOR with SOCKET_PROTOCOL); no minor can carry it' });
    }
  });

  it('records a raised major only at minor 0, whatever changed', () => {
    const removed = { type: 'object', properties: {}, additionalProperties: false };
    expect(verdict(base, withEntry(0, removed, 4), '1')).toEqual({ ok: true, write: withEntry(0, removed, 4) });
    expect(verdict(base, withEntry(1, removed, 4), '1')).toMatchObject({ ok: false, message: expect.stringContaining('starts at WIRE_MINOR 0') });
    expect(verdict(base, withEntry(0, removed, 4), undefined)).toMatchObject({ ok: false });
    expect(verdict(base, withEntry(0, removed, 2), '1')).toMatchObject({ ok: false, message: expect.stringContaining('below') });
  });

  it('writes a first manifest only at minor 0', () => {
    const first: WireManifest = { ...base, minor: 0, capabilities: [] };
    expect(verdict(null, first, '1')).toEqual({ ok: true, write: first });
    expect(verdict(null, first, undefined)).toMatchObject({ ok: false, message: expect.stringContaining('no wire manifest is committed') });
    expect(verdict(null, { ...first, minor: 1 }, '1')).toMatchObject({ ok: false, message: expect.stringContaining('set WIRE_MINOR to 0') });
  });

  it('takes an added capability as additive, a minor bump like any other; a removed one is breaking', () => {
    expect(verdict(base, withCapabilities(4, ['area.kept', 'area.added']), undefined)).toEqual({ ok: false, message: 'additive change to the wire at capabilities.area.added: bump WIRE_MINOR to 5 and run pnpm wire:manifest' });
    expect(verdict(base, withCapabilities(5, ['area.kept', 'area.added']), undefined)).toMatchObject({ ok: false, message: expect.stringContaining('run pnpm wire:manifest to record it') });
    expect(verdict(base, withCapabilities(5, ['area.kept', 'area.added']), '1')).toEqual({ ok: true, write: withCapabilities(5, ['area.kept', 'area.added']) });
    expect(verdict(base, withCapabilities(5, []), '1')).toEqual({ ok: false, message: 'breaking change to the wire at capabilities.area.kept: it takes a major (raise WIRE_MAJOR with SOCKET_PROTOCOL); no minor can carry it' });
  });

  it('rewrites a rendering-only difference only under rebase, at the same minor', () => {
    const described = { ...(base.entries['events.a'] as object), description: 'now described' };
    expect(verdict(base, withEntry(4, described), undefined)).toMatchObject({ ok: false, message: expect.stringContaining('MAWS_WIRE_MANIFEST_WRITE=rebase') });
    expect(verdict(base, withEntry(4, described), 'rebase')).toEqual({ ok: true, write: withEntry(4, described) });
    expect(verdict(base, withEntry(5, described), 'rebase')).toMatchObject({ ok: false });
  });
});

describe('wireManifestOf', () => {
  const fixture = {
    commands: {
      'probe.host': { input: z.strictObject({ a: z.string() }), output: z.void(), owner: 'engine-host' },
      'probe.machine': { input: z.void(), output: z.strictObject({ b: z.number() }), owner: 'machine' },
      'probe.main': { input: z.void(), output: z.void(), owner: 'main' },
      'probe.pty': { input: z.void(), output: z.void(), owner: 'pty-host' },
    },
    events: { 'probe.hostEvent': z.strictObject({ c: z.boolean() }), 'probe.mainEvent': z.strictObject({}), 'probe.ptyEvent': z.strictObject({}), 'probe.machineEvent': z.strictObject({ d: z.string() }) },
    hostEvents: ['probe.hostEvent'],
    ptyHostEvents: ['probe.ptyEvent'], // P5 O2 M4
    machineEvents: ['probe.machineEvent', 'probe.hostEvent'], // P5 O3-D M1: one name in two lists is one entry
    mainOnly: new Set<string>(),
  } satisfies WireRegistry;

  // P5 O2 M4: the pty host's commands and events joined the scope, since under the daemon shape it is mawsd's build
  it('covers the engine host’s, the pty host’s and machine’s commands, the host, pty host and machine events, the envelope and the socket layer, and nothing else', () => {
    const manifest = wireManifestOf(fixture);
    expect(manifest).toMatchObject({ major: WIRE_MAJOR, minor: WIRE_MINOR, capabilities: [...WIRE_CAPABILITIES].sort() });
    expect(wireManifestOf(fixture, ['b.second', 'a.first']).capabilities).toEqual(['a.first', 'b.second']);
    expect(Object.keys(manifest.entries)).toEqual(
      [
        'commands.probe.host',
        'commands.probe.machine',
        'commands.probe.pty',
        'events.probe.hostEvent',
        'events.probe.machineEvent',
        'events.probe.ptyEvent',
        ...['clientGone', 'doc', 'evt', 'ready', 'req', 'res'].map((t) => `envelope.${t}`),
        ...['documents.close', 'documents.closed', 'documents.open', 'exit', 'hello', 'refuse', 'welcome'].map((t) => `socket.${t}`),
        ...['documents.close', 'documents.closed', 'documents.open', 'evt', 'exit', 'hello', 'ready', 'refuse', 'req', 'res', 'welcome'].map((t) => `socket.v2.${t}`),
      ].sort(),
    );
    expect(manifest.entries['commands.probe.host']).toEqual({ owner: 'engine-host', input: z.toJSONSchema(fixture.commands['probe.host'].input, { unrepresentable: 'any' }), output: { $schema: 'https://json-schema.org/draft/2020-12/schema' } });
  });
});

// P5 O2 M4 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): the production manifest's pty host entries and capability
describe('the pty host on the wire (P5 O2 M4)', () => {
  const manifest = wireManifestOf(REGISTRY);
  it('lists every pty-host-owned command and the events it emits, and none of main’s pty commands', () => {
    const ptyCommands = Object.keys(REGISTRY.commands).filter((name) => REGISTRY.commands[name as keyof typeof REGISTRY.commands].owner === 'pty-host');
    expect(ptyCommands.length).toBeGreaterThan(0);
    for (const name of ptyCommands) expect(manifest.entries).toHaveProperty([`commands.${name}`]);
    expect(manifest.entries).toHaveProperty(['commands.pty.recaptureEnv']); // main's and mawsd's, additive under M2's minor
    expect(manifest.entries).not.toHaveProperty(['commands.pty.hostState']);
    expect(manifest.entries).not.toHaveProperty(['commands.pty.openLink']);
    expect(REGISTRY.ptyHostEvents).toEqual(['pty.data', 'pty.exit']);
    for (const name of REGISTRY.ptyHostEvents) expect(manifest.entries).toHaveProperty([`events.${name}`]);
    expect(manifest.entries).not.toHaveProperty(['events.pty.hostState']); // main's
  });
  it('lists the pty frames capability', () => {
    expect(manifest.capabilities).toContain('socket.ptyFrames');
  });
});

// P5 O3-D M1 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §I): the spine's commands retagged
// `machine`, the machine host's event list beside the other two, and the capabilities: the manifest's list the union of
// every name a peer of this major may list, each peer listing only what it implements.
describe('the machine host on the wire (P5 O3-D M1)', () => {
  const manifest = wireManifestOf(REGISTRY);
  const ownerOf = (name: string) => REGISTRY.commands[name as keyof typeof REGISTRY.commands]?.owner;

  it('lists every machine-owned command, the spine’s retagged ones and the additions among them', () => {
    const machineCommands = Object.keys(REGISTRY.commands).filter((name) => ownerOf(name) === 'machine');
    for (const name of machineCommands) expect(manifest.entries, name).toHaveProperty([`commands.${name}`]);
    for (const name of ['session.list', 'attention.acknowledge', 'laneA.send', 'git.worktree.add', 'library.list', 'settings.engineApplied', 'machineSettings.get', 'machineSettings.set', 'session.follow', 'session.visible', 'library.fileLinkedPaths', 'machine.client', 'machine.op', 'machine.opQuery', 'clientPort.answer']) {
      expect(ownerOf(name), name).toBe('machine');
    }
    expect(ownerOf('host.attachment')).toBe('engine-host');
    expect(manifest.entries).toHaveProperty(['commands.host.attachment']);
    // the client's commands stay main's, out of the manifest (the checkouts' moved at O3-E, below; P5 O4 M3: the
    // library's reads of a stored file moved, its export formats and Save as stay)
    for (const name of ['attention.viewing', 'attention.pendingNavigate', 'settings.get', 'library.exportFormats', 'library.saveAs', 'catalog.home']) {
      expect(ownerOf(name), name).toBe('main');
      expect(manifest.entries, name).not.toHaveProperty([`commands.${name}`]);
    }
  });

  it('lists the machine host’s events beside the engine host’s and the pty host’s, a name in two lists once', () => {
    expect(REGISTRY.machineEvents.length).toBeGreaterThan(0);
    for (const name of REGISTRY.machineEvents) expect(manifest.entries, name).toHaveProperty([`events.${name}`]);
    for (const name of ['machineSettings.changed', 'session.visibleChanged', 'clientPort.request']) expect(REGISTRY.machineEvents, name).toContain(name);
    const shared = REGISTRY.machineEvents.filter((name) => (REGISTRY.hostEvents as readonly string[]).includes(name));
    expect(shared).toEqual(expect.arrayContaining(['session.eventBatch', 'session.status', 'engine.budget']));
    expect(new Set(REGISTRY.machineEvents).size).toBe(REGISTRY.machineEvents.length);
  });

  it('lists the union of every capability as the manifest’s, and each peer only what it implements at this milestone', () => {
    expect([ATTACHMENT_CAPABILITY, MACHINE_SPINE_CAPABILITY]).toEqual(['host.attachment', 'machine.spine']);
    expect(MACHINE_ARTIFACTS_CAPABILITY).toBe('machine.artifacts'); // P5 O5 M2
    expect(RENDER_CLIENT_CAPABILITY).toBe('render.client'); // P5 O5 M3
    expect([MACHINE_RENDER_CAPABILITY, HOST_RENDER_CAPABILITY]).toEqual(['machine.render', 'host.render']); // P5 O5 M4
    expect(MACHINE_DELIVERY_CAPABILITY).toBe('machine.delivery'); // P5 O7 M5c
    expect(ENGINE_ROUTE_MACHINE_CAPABILITY).toBe('engine.route-machine'); // P5 O7 M9: in the union; the engine host lists it with the machine launch
    expect(ENGINE_MAWS_TOOLS_CAPABILITY).toBe('engine.mawsTools'); // board ticket 421: in the union; the engine host lists it with the set it serves
    expect(ENGINE_PRESTART_CAPABILITY).toBe('engine.prestart'); // ticket 851, M2: the engine host lists it with the prestarts it serves
    expect(ENGINE_QUESTION_SHEET_CAPABILITY).toBe('engine.questionSheet'); // the question sheet's C5, M3: the engine host lists it with the sheet launch it makes
    expect(ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY).toBe('engine.requestBoundAnswer'); // RL2's request-bound answer: the engine host lists it with the claim's check of an answer's presented event
    expect(MACHINE_PROJECT_ACTS_CAPABILITY).toBe('machine.project-acts'); // the project registry's M12: the app's hello lists it, and mawsd asks only such an app
    expect(manifest.capabilities).toEqual(expect.arrayContaining(['host.attachment', 'host.render', 'machine.artifacts', 'machine.render', 'machine.spine', 'render.client', 'socket.ptyFrames']));
    expect([...WIRE_CAPABILITIES].sort()).toEqual(manifest.capabilities);
    // D4: the engine host lists host.attachment from M3, when it serves the command, and mawsd's hello to it from M3
    // (under its permanent-client option, which drops the name otherwise); main's hellos list machine.spine from M5b,
    // when main stops composing the spine on the daemon shape; P5 O5 M2: mawsd's welcome lists machine.artifacts, the
    // artifact endpoint on artifacts.sock; P5 O5 M3: the render host's hello lists render.client; P5 O5 M4: the engine
    // host's welcome lists host.render (it reads host.attachment's render), mawsd's machine.render (its render seam)
    // (O4's additions, and every peer's whole list, pinned below)
    expect(PEER_CAPABILITIES.engineHost).toEqual(expect.arrayContaining([PTY_FRAMES_CAPABILITY, ATTACHMENT_CAPABILITY, HOST_RENDER_CAPABILITY]));
    expect(PEER_CAPABILITIES.app).toEqual(expect.arrayContaining([PTY_FRAMES_CAPABILITY, MACHINE_SPINE_CAPABILITY]));
    expect(PEER_CAPABILITIES.daemonToEngineHost).toEqual(expect.arrayContaining([PTY_FRAMES_CAPABILITY, ATTACHMENT_CAPABILITY]));
    expect(PEER_CAPABILITIES.daemon).toEqual([PTY_FRAMES_CAPABILITY, MACHINE_ARTIFACTS_CAPABILITY, MACHINE_RENDER_CAPABILITY, MACHINE_DELIVERY_CAPABILITY]); // P5 O7 M5c: delivery.send on the machine
    expect(PEER_CAPABILITIES.renderClient).toEqual([RENDER_CLIENT_CAPABILITY, BROWSER_ENGINE_CAPABILITY]); // P5 O17 M4: a tab engine
    for (const list of Object.values(PEER_CAPABILITIES)) for (const name of list) expect(WIRE_CAPABILITIES).toContain(name);
  });
});

// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C, §D; D10, D11): one capability per
// direction for the connectors' new owner. The engine host's welcome and mawsd's hello to it list `host.connectors`
// (mawsd's beside `host.attachment`, under the same option); main's hellos list `machine.connectors`, which a post-O4
// mawsd requires of an app's hello. The CLI, the link, the render host and the pty host list neither.
describe('the connectors’ capabilities on the wire (P5 O4 M2)', () => {
  const manifest = wireManifestOf(REGISTRY);

  it('names both, and lists them in the manifest’s union', () => {
    expect([CONNECTORS_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY]).toEqual(['host.connectors', 'machine.connectors']);
    expect(manifest.capabilities).toEqual(['browser.engine' /* P5 O17 M4 */, 'engine.mawsTools' /* board ticket 421 */, 'engine.prestart' /* ticket 851 */, 'engine.provisionalWindow' /* tail-first */, 'engine.questionSheet' /* the question sheet's C5 */, 'engine.requestBoundAnswer', 'engine.route-machine' /* P5 O7 M9 */, 'engine.turnBoundStop' /* RW1 */, 'host.attachment', 'host.browserWork' /* P5 O17 M3 */, 'host.connectors', 'host.followOwners' /* P5 O7 M8 */, 'host.holder' /* P5 O16 M3b */, 'host.render', 'host.sessionFacts' /* the attention sidebar */, 'machine.artifacts', 'machine.connectors', 'machine.delivery' /* P5 O7 M5c */, 'machine.project-acts' /* the project registry's M12 */, 'machine.render', 'machine.spine', 'render.client', 'socket.ptyFrames']);
  });

  // P5 O16 M3b: the engine host's welcome and both its clients' hellos list host.holder too (the handover, and the
  // adoption through a successor), mawsd's whatever its permanent-client option
  it('has each peer list only what it implements', () => {
    expect(PEER_CAPABILITIES).toEqual({
      engineHost: [PTY_FRAMES_CAPABILITY, ATTACHMENT_CAPABILITY, HOST_RENDER_CAPABILITY, CONNECTORS_CAPABILITY, HOLDER_CAPABILITY, HOST_BROWSER_WORK_CAPABILITY, FOLLOW_OWNERS_CAPABILITY, ENGINE_ROUTE_MACHINE_CAPABILITY, ENGINE_MAWS_TOOLS_CAPABILITY, ENGINE_PROVISIONAL_WINDOW_CAPABILITY, ENGINE_PRESTART_CAPABILITY, ENGINE_QUESTION_SHEET_CAPABILITY, ENGINE_TURN_BOUND_STOP_CAPABILITY, ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY, SESSION_FACTS_CAPABILITY], // P5 O17 M7; P5 O7 M8: host.followOwners; P5 O7 M9: engine.route-machine; board ticket 421: engine.mawsTools; tail-first: engine.provisionalWindow; ticket 851: engine.prestart; the question sheet's C5: engine.questionSheet
      ptyHost: [PTY_FRAMES_CAPABILITY],
      app: [PTY_FRAMES_CAPABILITY, MACHINE_SPINE_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY, HOLDER_CAPABILITY, BROWSER_ENGINE_CAPABILITY, MACHINE_PROJECT_ACTS_CAPABILITY], // P5 O17 M9b: a tab engine of its agent tabs; the project registry's M12: it answers projects.act.request
      daemonToEngineHost: [PTY_FRAMES_CAPABILITY, ATTACHMENT_CAPABILITY, CONNECTORS_CAPABILITY, HOLDER_CAPABILITY, HOST_BROWSER_WORK_CAPABILITY], // P5 O17 M7 fix 2: it tells browser work
      daemonToPtyHost: [PTY_FRAMES_CAPABILITY],
      daemon: [PTY_FRAMES_CAPABILITY, MACHINE_ARTIFACTS_CAPABILITY, MACHINE_RENDER_CAPABILITY, MACHINE_DELIVERY_CAPABILITY],
      link: [PTY_FRAMES_CAPABILITY],
      renderClient: [RENDER_CLIENT_CAPABILITY, BROWSER_ENGINE_CAPABILITY], // P5 O17 M4
    });
  });
});

// P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §C): the checkouts' commands retagged
// `machine` and their events joining the machine host's list, with the two new commands, all additive
describe('the checkouts on the wire (P5 O3-E M2)', () => {
  const manifest = wireManifestOf(REGISTRY);
  const ownerOf = (name: string) => REGISTRY.commands[name as keyof typeof REGISTRY.commands]?.owner;
  const RETAGGED = [
    'git.status', 'git.branches', 'git.diff', 'git.log', 'git.watch', 'git.unwatch', 'git.lsFiles',
    'scm.status', 'scm.stage', 'scm.unstage', 'scm.discard', 'scm.commit', 'scm.push.plan', 'scm.push', 'scm.pr.plan', 'scm.pr.create', 'scm.remote.cancel', 'scm.remote.last', 'scm.pr.state',
    'files.list', 'files.read', 'files.watch', 'files.unwatch', 'files.openExternal', 'files.write', 'files.reveal',
  ];

  it('owns by machine the 26 retagged commands and the two new ones, each in the manifest', () => {
    expect(RETAGGED).toHaveLength(26);
    for (const name of [...RETAGGED, 'files.readResolved', 'files.upload']) {
      expect(ownerOf(name), name).toBe('machine');
      expect(manifest.entries, name).toHaveProperty([`commands.${name}`]);
    }
    expect(REGISTRY.mainOnly.has('files.readResolved')).toBe(true);
    expect(REGISTRY.mainOnly.has('files.upload')).toBe(false); // bridged; O7 M4's drag and drop calls it
  });

  it('lists the checkouts’ three events among the machine host’s', () => {
    for (const name of ['git.changed', 'scm.remote.output', 'files.changed']) {
      expect(REGISTRY.machineEvents, name).toContain(name);
      expect(manifest.entries, name).toHaveProperty([`events.${name}`]);
    }
  });
});

// P5 O4 M3 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C; D16, D19): the library's reads of a stored
// file retagged `machine`, the catalog's machine half's two commands and its event, all additive under M2's minor
describe('the library’s reads and the catalog’s machine half on the wire (P5 O4 M3)', () => {
  const manifest = wireManifestOf(REGISTRY);
  const ownerOf = (name: string) => REGISTRY.commands[name as keyof typeof REGISTRY.commands]?.owner;

  it('owns by machine the four retagged reads and the two new catalog commands, each in the manifest and bridged', () => {
    for (const name of ['library.content', 'library.read', 'library.openExternally', 'library.reveal', 'catalog.engine', 'catalog.engineRefresh']) {
      expect(ownerOf(name), name).toBe('machine');
      expect(manifest.entries, name).toHaveProperty([`commands.${name}`]);
      expect(REGISTRY.mainOnly.has(name as never), name).toBe(false);
    }
  });

  it('lists catalog.engineChanged among the machine host’s events', () => {
    expect(REGISTRY.machineEvents).toContain('catalog.engineChanged');
    expect(manifest.entries).toHaveProperty(['events.catalog.engineChanged']);
  });
});

// P5 O5 M3 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §A, §K): the render host's work over
// machine.sock, the request and the exit among the machine host's events and the answer a machine-owned main-only command
// P5 O17 M3 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §A, §E, §F): mawsd's browser-work snapshot to
// the engine host and its capability, the engine host's idle notice, and a tab engine's report to mawsd. Every name is
// main-only; the engine host lists the capability from M7, when it serves the command, and no other peer lists it.
describe('browser work on the wire (P5 O17 M3)', () => {
  const manifest = wireManifestOf(REGISTRY);

  it('carries host.browserWork and browserEngine.work as main-only commands and host.browserIdle among the engine host’s events', () => {
    expect(HOST_BROWSER_WORK_CAPABILITY).toBe('host.browserWork');
    expect(WIRE_CAPABILITIES).toContain(HOST_BROWSER_WORK_CAPABILITY);
    // P5 O17 M7: the engine host's welcome; fix 2: and mawsd's hello to it (the client that tells browser work), as
    // host.connectors and host.holder are listed both ways
    for (const [peer, list] of Object.entries(PEER_CAPABILITIES)) expect((list as readonly string[]).includes(HOST_BROWSER_WORK_CAPABILITY), peer).toBe(peer === 'engineHost' || peer === 'daemonToEngineHost');
    expect(REGISTRY.commands['host.browserWork'].owner).toBe('engine-host');
    expect(REGISTRY.commands['browserEngine.work'].owner).toBe('machine');
    for (const name of ['host.browserWork', 'browserEngine.work']) {
      expect(REGISTRY.mainOnly.has(name), name).toBe(true);
      expect(manifest.entries, name).toHaveProperty([`commands.${name}`]);
    }
    expect(REGISTRY.hostEvents).toContain('host.browserIdle');
    expect(manifest.entries).toHaveProperty(['events.host.browserIdle']);
  });
});

// P5 O17 M4 (Interfaces §A, §F): mawsd's request to a tab engine, an event to that connection alone as render.request is,
// and the engine's answer and inventory, main-only; the render host's hello lists `browser.engine`
describe('the tab engine’s wire (P5 O17 M4)', () => {
  const manifest = wireManifestOf(REGISTRY);

  it('carries browserEngine.request as a machine event, browserEngine.answer and .state as main-only machine commands, and the capability', () => {
    expect(BROWSER_ENGINE_CAPABILITY).toBe('browser.engine');
    expect(WIRE_CAPABILITIES).toContain(BROWSER_ENGINE_CAPABILITY);
    expect(REGISTRY.machineEvents).toContain('browserEngine.request');
    expect(manifest.entries).toHaveProperty(['events.browserEngine.request']);
    for (const name of ['browserEngine.answer', 'browserEngine.state'] as const) {
      expect(REGISTRY.commands[name].owner, name).toBe('machine');
      expect(REGISTRY.mainOnly.has(name), name).toBe(true);
      expect(manifest.entries, name).toHaveProperty([`commands.${name}`]);
    }
  });
});

describe('the render host on the wire (P5 O5 M3)', () => {
  const manifest = wireManifestOf(REGISTRY);

  it('carries render.request and render.exit as machine events and render.answer as a main-only machine command', () => {
    for (const name of ['render.request', 'render.exit']) {
      expect(REGISTRY.machineEvents, name).toContain(name);
      expect(manifest.entries, name).toHaveProperty([`events.${name}`]);
    }
    expect(REGISTRY.commands['render.answer'].owner).toBe('machine');
    expect(REGISTRY.mainOnly.has('render.answer')).toBe(true);
    expect(manifest.entries).toHaveProperty(['commands.render.answer']);
  });
});

// UX wave U11a M8 (docs/doperpowers/plans/2026-11-12-ux-wave-U11a-settings-connectors-org.md, §A, §H): the dynamic
// sign-in adds one command and one optional property, the configuration's revision on an endpoint the engine host
// answers. Its progress rides the existing event, whose name lost only the configured-name rule, which the manifest
// cannot render: its entry is unchanged, the bound of 128 included.
describe('the dynamic sign-in on the wire (UX wave U11a M8)', () => {
  const current = wireManifestOf(REGISTRY);
  const REVISION = 'commands.customization.serverEndpoints.output.properties.servers.items.properties.revision';

  it('adds one command and one optional property, and nothing else', () => {
    const before = structuredClone(current) as WireManifest & { entries: Record<string, { output: { properties: { servers: { items: { properties: Record<string, unknown> } } } } }> };
    delete before.entries['commands.connectors.signInDynamicServer'];
    delete before.entries['commands.customization.serverEndpoints']!.output.properties.servers.items.properties.revision;
    expect(classifyWireChange(before, current)).toEqual({ additive: ['commands.connectors.signInDynamicServer', REVISION], breaking: [] });
    expect((current.entries['commands.connectors.signInDynamicServer'] as { owner: string }).owner).toBe('machine');
  });

  it('leaves the progress event’s name as it was: a string of at most 128 characters', () => {
    const event = current.entries['events.connectors.signInChanged'] as { properties: { name: unknown } };
    expect(event.properties.name).toEqual({ type: 'string', maxLength: 128 });
  });
});

// UX wave U11h (docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md, §A, §H): a plugin's connectors in
// Customize's two reads of the engine host are three optional properties, one minor: no enum gains a member, no bound moves.
describe('a plugin’s connectors on the wire (UX wave U11h)', () => {
  const current = wireManifestOf(REGISTRY);
  const INVENTORY = 'commands.customization.inventory.output.properties';
  const ENDPOINTS = 'commands.customization.serverEndpoints.output.properties';
  type Output = { output: { properties: Record<string, unknown> } };

  it('adds three optional properties to the two answers, and nothing else', () => {
    const before = structuredClone(current) as WireManifest & { entries: Record<string, Output> };
    delete before.entries['commands.customization.inventory']!.output.properties.pluginServers;
    delete before.entries['commands.customization.inventory']!.output.properties.plugins;
    delete before.entries['commands.customization.serverEndpoints']!.output.properties.pluginServers;
    const change = classifyWireChange(before, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({ additive: [`${ENDPOINTS}.pluginServers`, `${INVENTORY}.pluginServers`, `${INVENTORY}.plugins`].sort(), breaking: [] });
  });
});

describe('classifyWireChange', () => {
  const manifest = (entries: Record<string, unknown>, capabilities: string[] = []): WireManifest => ({ major: 3, minor: 0, capabilities, entries });
  const render = (schema: z.ZodType) => z.toJSONSchema(schema, { unrepresentable: 'any' });
  const event = (schema: z.ZodType) => manifest({ 'events.e': render(schema) });
  const classify = (was: z.ZodType, now: z.ZodType) => classifyWireChange(event(was), event(now));

  it('an added optional key is additive', () => {
    expect(classify(z.strictObject({ a: z.string() }), z.strictObject({ a: z.string(), foo: z.string().optional() }))).toEqual({ additive: ['events.e.properties.foo'], breaking: [] });
  });

  it('an added required key is breaking', () => {
    expect(classify(z.strictObject({ a: z.string() }), z.strictObject({ a: z.string(), foo: z.string() }))).toEqual({ additive: [], breaking: ['events.e.properties.foo'] });
  });

  it('a removed key is breaking', () => {
    expect(classify(z.strictObject({ a: z.string(), b: z.number() }), z.strictObject({ a: z.string() }))).toEqual({ additive: [], breaking: ['events.e.properties.b'] });
  });

  it('a key made optional, or made required, is breaking', () => {
    expect(classify(z.strictObject({ a: z.string() }), z.strictObject({ a: z.string().optional() }))).toEqual({ additive: [], breaking: ['events.e.properties.a'] });
    expect(classify(z.strictObject({ a: z.string().optional() }), z.strictObject({ a: z.string() }))).toEqual({ additive: [], breaking: ['events.e.properties.a'] });
  });

  it('an added enum member is breaking', () => {
    expect(classify(z.strictObject({ k: z.enum(['a', 'b']) }), z.strictObject({ k: z.enum(['a', 'b', 'c']) }))).toEqual({ additive: [], breaking: ['events.e.properties.k.enum'] });
  });

  it('a changed maxLength is breaking', () => {
    expect(classify(z.strictObject({ s: z.string().max(10) }), z.strictObject({ s: z.string().max(11) }))).toEqual({ additive: [], breaking: ['events.e.properties.s.maxLength'] });
  });

  it('a union member added is breaking; an optional key added inside a member is additive', () => {
    const one = z.strictObject({ kind: z.literal('a') });
    const two = z.strictObject({ kind: z.literal('b') });
    expect(classify(z.union([one, two]), z.union([one, two, z.strictObject({ kind: z.literal('c') })]))).toEqual({ additive: [], breaking: ['events.e.anyOf'] });
    expect(classify(z.discriminatedUnion('kind', [one, two]), z.discriminatedUnion('kind', [one, two.extend({ note: z.string().optional() })]))).toEqual({ additive: ['events.e.oneOf.1.properties.note'], breaking: [] });
  });

  it('reaches a nested object two levels down, and an array’s items and a record’s values', () => {
    const was = z.strictObject({ top: z.strictObject({ mid: z.strictObject({ leaf: z.number() }) }), list: z.array(z.strictObject({ a: z.number() })), byId: z.record(z.string(), z.strictObject({ a: z.number() })) });
    const now = z.strictObject({
      top: z.strictObject({ mid: z.strictObject({ leaf: z.number(), added: z.boolean().optional() }) }),
      list: z.array(z.strictObject({ a: z.number(), added: z.boolean().optional() })),
      byId: z.record(z.string(), z.strictObject({ a: z.number(), added: z.boolean().optional() })),
    });
    expect(classify(was, now)).toEqual({ additive: ['events.e.properties.top.properties.mid.properties.added', 'events.e.properties.list.items.properties.added', 'events.e.properties.byId.additionalProperties.properties.added'], breaking: [] });
  });

  it('a changed type, const, bound or additionalProperties is breaking', () => {
    expect(classify(z.strictObject({ a: z.string() }), z.strictObject({ a: z.number() })).breaking).toEqual(['events.e.properties.a.type']);
    expect(classify(z.strictObject({ a: z.literal('x') }), z.strictObject({ a: z.literal('y') })).breaking).toEqual(['events.e.properties.a.const']);
    expect(classify(z.strictObject({ n: z.number().int().max(5) }), z.strictObject({ n: z.number().int().max(6) })).breaking).toEqual(['events.e.properties.n.maximum']);
    expect(classify(z.strictObject({ a: z.string() }), z.looseObject({ a: z.string() })).breaking).toEqual(['events.e.additionalProperties']);
    expect(classify(z.strictObject({ a: z.string() }), z.strictObject({ a: z.string().nullable() })).breaking).toEqual(['events.e.properties.a.type']);
  });

  it('an added command or event is additive; a removed one, or a changed owner, breaking; an annotation is neither', () => {
    const command = (owner: string) => ({ owner, input: render(z.void()), output: render(z.void()) });
    expect(classifyWireChange(manifest({ 'commands.a': command('engine-host') }), manifest({ 'commands.a': command('engine-host'), 'commands.b': command('machine'), 'events.e': render(z.strictObject({})) }))).toEqual({ additive: ['commands.b', 'events.e'], breaking: [] });
    expect(classifyWireChange(manifest({ 'commands.a': command('engine-host'), 'commands.b': command('machine') }), manifest({ 'commands.a': command('machine') }))).toEqual({ additive: [], breaking: ['commands.a.owner', 'commands.b'] });
    expect(classify(z.strictObject({ a: z.string() }), z.strictObject({ a: z.string().describe('the a') }))).toEqual({ additive: [], breaking: [] });
  });

  it('a new socket or envelope message kind is breaking: an older peer closes the connection on a line it cannot read', () => {
    const line = render(z.strictObject({ t: z.literal('x') }));
    expect(classifyWireChange(manifest({}), manifest({ 'socket.documents.reopen': line, 'envelope.ping': line }))).toEqual({ additive: [], breaking: ['envelope.ping', 'socket.documents.reopen'] });
  });

  it('an added capability is additive; a removed one is breaking', () => {
    expect(classifyWireChange(manifest({}, ['a.kept']), manifest({}, ['a.kept', 'b.added']))).toEqual({ additive: ['capabilities.b.added'], breaking: [] });
    expect(classifyWireChange(manifest({}, ['a.kept', 'b.gone']), manifest({}, ['a.kept']))).toEqual({ additive: [], breaking: ['capabilities.b.gone'] });
  });

  it('a protocol-2 form is frozen: an optional field added to v2.hello or v2.welcome is breaking; an annotation is not', () => {
    const frozen = (name: string, was: z.ZodType, now: z.ZodType) => classifyWireChange(manifest({ [name]: render(was) }), manifest({ [name]: render(now) }));
    const extra = { extra: z.string().optional() };
    expect(frozen('socket.v2.hello', ClientHelloV2Schema, ClientHelloV2Schema.extend(extra))).toEqual({ additive: [], breaking: ['socket.v2.hello.properties.extra'] });
    expect(frozen('socket.v2.welcome', ServerWelcomeV2Schema, ServerWelcomeV2Schema.extend(extra))).toEqual({ additive: [], breaking: ['socket.v2.welcome.properties.extra'] });
    expect(frozen('socket.v2.hello', ClientHelloV2Schema, ClientHelloV2Schema.describe('protocol 2’s hello'))).toEqual({ additive: [], breaking: [] });
    expect(frozen('socket.v2.welcome', ServerWelcomeV2Schema, ServerWelcomeV2Schema.describe('protocol 2’s welcome'))).toEqual({ additive: [], breaking: [] });
  });
});

describe('the protocol-2 link’s lines', () => {
  // A v2 form split from its current form (so the current one can grow) is the current form less the fields its writer
  // keeps off a protocol-2 link. A field added to the current form fails this until its writer keeps it off too.
  it('a request differs from its v2 form only in `client`, which main sets only on a `machine` host’s link', () => {
    const current = z.toJSONSchema(HostRequestSchema, { unrepresentable: 'any' }) as { properties: Record<string, unknown> };
    delete current.properties.client;
    expect(current).toEqual(z.toJSONSchema(HostRequestV2Schema, { unrepresentable: 'any' }));
  });
});

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M1): every shape the continued session adds is
// optional, so what a build before it sends still parses, and what this build sends parses with the new keys.
describe('the continued session’s shapes (WIRE_MINOR 73)', () => {
  const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd';
  const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2';
  const key = { writer: 'maws/m1', seq: 3 };

  it('a session record, with and without continuedFrom; an empty list is refused', () => {
    const plain = record('app-1', { engineSessionId: Y as SessionId });
    expect(SessionRecordSchema.safeParse(plain).success).toBe(true);
    expect(SessionRecordSchema.safeParse({ ...plain, continuedFrom: [X] }).success).toBe(true);
    expect(SessionRecordSchema.safeParse({ ...plain, continuedFrom: [] }).success).toBe(false);
  });

  it('a lane A delivery and state, with and without code, resentAs and moving', () => {
    const delivery = { key, at: '2026-12-01T00:00:00.000Z', state: 'refused' as const, reason: 'moved' };
    expect(LaneADeliverySchema.safeParse(delivery).success).toBe(true);
    expect(LaneADeliverySchema.safeParse({ ...delivery, code: 'moved', resentAs: { writer: 'maws/m1', seq: 9 } }).success).toBe(true);
    const state = {
      appSessionId: 'app-1' as AppSessionId, engineSessionId: Y, bridge: 'live', reason: null, launch: null, sminos: null, ops: [], reads: [], controls: {},
      turn: { running: false, unknown: false }, model: null, effort: null, override: null, mode: null, catalog: null, pending: [], settled: [], deliveries: [delivery],
    };
    expect(LaneAStateSchema.safeParse(state).success).toBe(true);
    expect(LaneAStateSchema.safeParse({ ...state, bridge: 'starting', moving: true }).success).toBe(true);
    expect(LaneAStateSchema.safeParse({ ...state, moving: false }).success).toBe(false); // set only while moving
  });

  it('a binding and a scan’s known entry, with and without runsAs and earlier', () => {
    const binding = { sessionId: X, appSessionId: 'app-1' };
    expect(FsBindingSchema.safeParse(binding).success).toBe(true);
    expect(FsBindingSchema.safeParse({ ...binding, runsAs: Y, earlier: [X] }).success).toBe(true);
    const known = { ...binding, size: 10, mtimeMs: 1 };
    expect(FsScanKnownSchema.safeParse(known).success).toBe(true);
    expect(FsScanKnownSchema.safeParse({ ...known, runsAs: Y, earlier: [X] }).success).toBe(true);
  });

  it('a transcript summary with and without the continuation, and fs.continued', () => {
    const summary = {
      sessionId: X, transcriptPath: `/p/${X}.jsonl`, slug: '-p', directory: '/p', relocatedCwd: null, size: 10, mtimeMs: 1, firstRecordAt: null, lastRecordAt: null,
      customTitle: null, aiTitle: null, firstPrompt: null, lastAssistantText: null, gitBranch: null, engineVersion: null, entrypoint: null, sessionKind: null,
      hasMessages: false, leafUuid: null, rootUuid: null, birthtimeMs: 0,
    };
    expect(TranscriptSummarySchema.safeParse(summary).success).toBe(true);
    expect(TranscriptSummarySchema.safeParse({ ...summary, continuedIn: Y, continuedAt: 10, continuedThenWrote: false }).success).toBe(true);
    expect(REGISTRY.events['fs.continued'].safeParse({ sessionId: X, successor: Y, jobId: '37b56526' }).success).toBe(true);
  });
});
