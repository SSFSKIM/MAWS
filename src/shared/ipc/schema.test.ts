// What the registry's schemas hold that neither the type checker nor the committed wire manifest (wire.test.ts) says: the
// runtime name lists, the checks written as code, and the stored values an earlier build left.
import { describe, expect, it } from 'vitest';
import type { MachineRef } from '../machine/ref'; // P5 O6 M2
import { NAMES, MAIN_ONLY_COMMANDS, MAIN_ONLY_EVENTS } from './names';
import { NAMESPACES, type Namespace } from './schema';
import * as attention from './schema/attention';
import * as engine from './schema/engine';
import * as fs from './schema/fs';
import * as git from './schema/git';
import * as layout from './schema/layout';
import * as pty from './schema/pty';
import * as session from './schema/session';
import * as settings from './schema/settings';
import { isCommandName, isEventName, validateCommandInput } from './validate';
import * as files from './schema/files';
import * as plugins from './schema/plugins';
import * as marketplaces from './schema/marketplaces';
import * as maws from './schema/maws';
import * as side from './schema/side';
import * as voice from './schema/voice';
import * as scm from './schema/scm';
import * as host from './schema/host';
import * as browser from './schema/browser';
import * as mods from './schema/mods';
import * as ownerChannel from './schema/owner-channel'; // M4
import * as artifacts from './schema/artifacts';
import * as spaces from './schema/spaces';
import * as library from './schema/library'; // P3-L M1
import * as designSystems from './schema/design-systems'; // P3-D (the P3 spec's Decision Log 61)
import * as presentations from './schema/presentations'; // P3-C M6
import * as connectors from './schema/connectors'; // P3-H H3b
import * as delivery from './schema/delivery'; // P4-B5
import * as customization from './schema/customization'; // UX2-K
import * as catalog from './schema/catalog'; // P4-AGG M2
import * as daemon from './schema/daemon'; // P5 O2 M5
import * as machine from './schema/machine'; // P5 O6 M1
import * as machines from './schema/machines'; // P5 O6 M3
import * as org from './schema/org'; // P5 O8 M1
import * as laneA from './schema/lane-a'; // P5 O9 M2
import * as machineSettings from './schema/machine-settings'; // P5 O3-D
import * as clientPort from './schema/client-port'; // P5 O3-D
import * as render from './schema/render'; // P5 O5 M3
import * as remote from './schema/remote'; // P5 O7 M2
import * as intent from './schema/intent'; // RW6
import * as browserEngine from './schema/browser-engine'; // P5 O17
import * as channel from './schema/channel'; // P5 O8 M7b
import * as endpoint from './schema/endpoint'; // P5 O8 M6b
import * as projects from './schema/projects'; // the project registry's M12
import * as sheet from './schema/sheet'; // the question sheet's C3 M2
import * as taskBoard from './schema/task-board'; // the Task Board's B3 M1
import * as peers from './schema/peers'; // the Peers spec's M1
import * as triage from './schema/triage'; // the attention sidebar
import * as fleet from './schema/fleet'; // the Fleet page
import * as history from './schema/history';
import * as folder from './schema/folder'; // RW9 F1
import * as messages from './schema/messages'; // the Inbox
import * as pulls from './schema/pulls'; // pull requests
import * as ssh from './schema/ssh'; // board ticket 934, Add machine over SSH

// One entry per namespace, checked against NAMESPACES at compile time and at run time.
const modules = { history, folder /* RW9 F1 */, session, engine, fs, git, pty, layout, attention, settings, files /* C8c */, plugins, marketplaces /* E8 */, voice /* E9 */, maws /* E1 */, scm /* E6 */, side /* E3 */, host /* E10 */, browser /* E4a */, mods /* P2-C */, ownerChannel /* P2-C M4 */, artifacts, spaces /* P3-A M4 */, library /* P3-L M1 */, designSystems /* P3-D */, presentations /* P3-C M6 */, connectors /* P3-H H3b */, delivery /* P4-B5 */, customization /* UX2-K */, catalog /* P4-AGG M2 */, daemon /* P5 O2 M5 */, machine /* P5 O6 M1 */, machines /* P5 O6 M3 */, org /* P5 O8 M1 */, laneA /* P5 O9 M2 */, machineSettings, clientPort /* P5 O3-D */, render /* P5 O5 M3 */, remote /* P5 O7 M2 */, intent /* RW6 */, browserEngine /* P5 O17 */, channel /* P5 O8 M7b */, endpoint /* P5 O8 M6b */, projects /* the project registry's M12 */, sheet /* the question sheet's C3 M2 */, taskBoard /* the Task Board's B3 M1 */, ssh /* board ticket 934 */, peers /* the Peers spec's M1 */, triage /* the attention sidebar */, pulls /* pull requests */, messages /* the Inbox */, fleet /* the Fleet page */ } satisfies Record<
  Namespace,
  { commands: object; events: object }
>;

describe('ipc schema', () => {
  // Debt wave 4: the preload bridges these zod-free lists, not the registries.
  it.each(NAMESPACES)('names/%s.ts lists exactly schema/%s.ts’s keys, once each', (ns) => {
    expect([...NAMES[ns].commands]).toEqual(Object.keys(modules[ns].commands).filter((name) => !MAIN_ONLY_COMMANDS.includes(name as never)));
    expect([...NAMES[ns].events]).toEqual(Object.keys(modules[ns].events).filter((name) => !MAIN_ONLY_EVENTS.includes(name as never)));
  });

  it('accepts a bounded place or an edge of that branch, never a path or an unbound edge', () => {
    expect(isCommandName('history.window')).toBe(true);
    const ask = (maxBytes: number, from: unknown, of: unknown = { conversation: 'e' }) => validateCommandInput('history.window', { of, from, maxBytes }).ok;
    const place = { around: { message: 'm', words: 'first' } };
    expect(ask(8192, place)).toBe(true);
    expect(validateCommandInput('history.window', { of: { conversation: 'e' }, agent: 'worker', from: { end: true }, maxBytes: 8192 }).ok).toBe(true);
    expect(ask(8191, place)).toBe(false);
    expect(ask(1048576, { after: 'edge', branch: 'b' }, { appSessionId: 'app' })).toBe(true);
    expect(ask(1048577, place)).toBe(false);
    expect(ask(8192, { before: 'edge' })).toBe(false);
    expect(ask(8192, place, { path: '/tmp/log' })).toBe(false);
  });

  it('Find can resume inside a message, but only on that branch', () => {
    const of = { conversation: 'e' };
    const ask = (from: unknown) => validateCommandInput('history.find', { of, words: 'needle', direction: 'earlier', from }).ok;
    expect(ask({ end: true })).toBe(true);
    expect(ask({ place: { message: 'm', block: 0 }, branch: 'b' })).toBe(true);
    expect(ask({ edge: 'cursor' })).toBe(false);
    expect(ask({ branch: 'b', edge: 'cursor' })).toBe(true);
    expect(validateCommandInput('history.window', { of, maxBytes: 8192, from: { on: 'hit', branch: 'b' } }).ok).toBe(true);
  });

  it('knows registered names only, never prototype keys', () => {
    expect(isCommandName('settings.get')).toBe(true);
    expect(isCommandName('nope.thing')).toBe(false);
    expect(isCommandName('constructor')).toBe(false);
    expect(isCommandName(42)).toBe(false);
    expect(isEventName('pty.data')).toBe(true);
    expect(isEventName('settings.get')).toBe(false);
    expect(isEventName('toString')).toBe(false);
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §F): the upload's bounds are its schema's,
  // so an oversized call is invalid_input before it reaches a socket
  it('bounds files.upload in its schema: 1 to 8 files, 32 MiB decoded each and in all', () => {
    const file = (bytes: string, name = 'a.png') => ({ name, bytes });
    const upload = (files: unknown[]) => validateCommandInput('files.upload', { appSessionId: 'a', files });
    expect(upload([file('iVBORw0KGgo=')]).ok).toBe(true);
    expect(upload([]).ok).toBe(false);
    expect(upload(Array.from({ length: files.UPLOAD_FILES_MAX }, () => file('YQ=='))).ok).toBe(true);
    expect(upload(Array.from({ length: files.UPLOAD_FILES_MAX + 1 }, () => file('YQ=='))).ok).toBe(false);
    expect(upload([file('not base64!')]).ok).toBe(false);
    // base64 of exactly `bytes` decoded bytes, padded as encoded: a length that is no multiple of three ends in a pad
    // group, so two strings of one length decode to lengths that differ by up to two (fix round 1: the bound is the
    // decoded length, the encoded one only a pre-cap)
    const encoded = (bytes: number) => 'A'.repeat(4 * Math.floor(bytes / 3)) + ['', 'AA==', 'AAA='][bytes % 3];
    const MAX = files.UPLOAD_FILE_MAX_BYTES;
    expect(Buffer.from(encoded(MAX), 'base64').length).toBe(MAX);
    expect(upload([file(encoded(MAX))]).ok).toBe(true); // exactly the bound, padded
    expect(upload([file(encoded(MAX + 1))]).ok).toBe(false); // one byte past it, unpadded at the same encoded length
    expect(encoded(MAX + 1)).toHaveLength(encoded(MAX).length);
    expect(upload([file('A'.repeat(encoded(MAX).length + 4))]).ok).toBe(false); // past the encoded pre-cap
    // together: 16 MiB + 1 padded once and 16 MiB - 1 unpadded is exactly the call's bound; one byte more is past it
    const half = files.UPLOAD_CALL_MAX_BYTES / 2;
    expect(upload([file(encoded(half + 1)), file(encoded(half - 1))]).ok).toBe(true);
    expect(upload([file(encoded(half + 1)), file(encoded(half)), file('YQ==')]).ok).toBe(false);
    const together = upload([file(encoded(half + 1)), file(encoded(half))]);
    expect(together.ok).toBe(false); // each within, together one byte past it
    expect(together.ok ? null : together.error.code).toBe('invalid_input');
  });

  // E8 (the E8 execution document, Interfaces "X2")
  it('takes an absolute cwd, the binary the sheet named, a scope from the three, a sha256 to accept, and no value the CLI would read as an option', () => {
    const cwd = '/r';
    const binary = '/opt/claude/2.1.291';
    expect(validateCommandInput('plugins.install', { cwd, plugin: 'p@m' }).ok).toBe(false); // a mutation names the binary its sheet showed
    expect(validateCommandInput('marketplaces.remove', { cwd, binary: 'claude', name: 'm' }).ok).toBe(false);
    expect(validateCommandInput('plugins.install', { cwd, binary, plugin: 'p@m' }).ok).toBe(true);
    expect(validateCommandInput('plugins.install', { cwd, binary, plugin: 'p@m', scope: 'project', acceptCommand: 'a'.repeat(64) }).ok).toBe(true);
    expect(validateCommandInput('plugins.install', { cwd, binary, plugin: 'p@m', acceptCommand: 'A'.repeat(64) }).ok).toBe(false);
    expect(validateCommandInput('plugins.install', { cwd, binary, plugin: 'p@m', scope: 'managed' }).ok).toBe(false);
    expect(validateCommandInput('plugins.install', { cwd, binary, plugin: '-y' }).ok).toBe(false);
    expect(validateCommandInput('plugins.install', { cwd: 'relative', binary, plugin: 'p@m' }).ok).toBe(false);
    expect(validateCommandInput('plugins.uninstall', { cwd, binary, plugin: 'p@m', keepData: true }).ok).toBe(true);
    expect(validateCommandInput('plugins.enable', { cwd, binary, plugin: 'p@m', acceptCommand: 'a'.repeat(64) }).ok).toBe(false);
    expect(validateCommandInput('marketplaces.add', { cwd, binary, source: 'owner/repo', scope: 'user' }).ok).toBe(true);
    expect(validateCommandInput('marketplaces.add', { cwd, binary, source: '--yes' }).ok).toBe(false);
    expect(validateCommandInput('marketplaces.update', { cwd, binary, name: 'm', scope: 'user' }).ok).toBe(false); // update takes no scope
    expect(validateCommandInput('marketplaces.remove', { cwd, binary, name: 'm', scope: 'local' }).ok).toBe(true);
    expect(validateCommandInput('plugins.env', {}).ok).toBe(true);
  });

  // E4a (the E4a execution document, Interfaces "IPC")
  it('opens and navigates a browser tab only at an http or https URL with no whitespace', () => {
    const open = { appSessionId: 'a', url: 'https://example.com/', select: true };
    const navigate = (to: unknown) => validateCommandInput('browser.tabs.navigate', { tabId: 'b_0123456789ab', to }).ok;
    expect(validateCommandInput('browser.tabs.open', open).ok).toBe(true);
    expect(validateCommandInput('browser.tabs.open', { ...open, url: 'http://localhost:3000/x' }).ok).toBe(true);
    expect(navigate({ url: 'https://a.b/', typed: true })).toBe(true);
    for (const url of ['http://example.com/a b', ' http://example.com/', 'file:///etc/hosts', 'javascript:1', 'about:blank']) {
      expect(validateCommandInput('browser.tabs.open', { ...open, url }).ok, url).toBe(false);
      expect(navigate({ url }), url).toBe(false);
    }
  });

  // P3-L M6b: a value stored before the cutover reads its collapsed Deliverables section as the Artifacts section
  it('reads a stored summary.sections naming the Deliverables section as the Artifacts one', () => {
    expect(layout.SummarySectionsSchema.parse({ version: 1, collapsed: ['deliverables', 'push'] })).toEqual({ version: 1, collapsed: ['artifacts', 'push'] });
  });

  // P5 O6 M2: version 2 holds addresses; version 1, from before O6, reads lifted with the local machine
  it('reads a stored sessions.attachTabs of version 1 lifted to version 2, and version 2 as it is', () => {
    const local = 'LocalMachineRef0000000' as MachineRef;
    const bare = { tabId: 'terminal:abc', appSessionId: 'a1111111-1111-4111-8111-111111111111', jobId: 'e6dcd828' };
    const value = { version: 2, tabs: [{ ...bare, appSessionId: `${local}/${bare.appSessionId}` }] };
    expect(layout.storedAttachTabsSchema(local).parse({ version: 1, tabs: [bare] })).toEqual(value);
    expect(layout.storedAttachTabsSchema(local).parse(value)).toEqual(value);
  });
});

it('a first answer is opt-in; going back binds both the launch and the build that placed its events', () => {
  const ask = { appSessionId: 's' };
  const before = { seq: 10, idx: 1 };
  const legacy = { launchId: 'L', events: [], light: [], lightThrough: null, lastSeq: 10 };
  const read = session.commands['session.opening'];
  expect(read.input.parse(ask)).toEqual(ask);
  expect(read.output.parse({ opening: legacy })).toEqual({ opening: legacy });
  expect(read.input.parse({ ...ask, first: true })).toMatchObject({ first: true });
  const first = { ...legacy, kind: 'first', build: 'b', from: before, short: { work: 513 }, olderMessageKnown: false };
  expect(read.output.parse({ opening: first })).toEqual({ opening: first });
  const page = { ...ask, launchId: 'L', before, maxBytes: 4096 };
  expect(session.commands['session.earlier'].input.safeParse(page).success).toBe(false);
  expect(session.commands['session.earlier'].input.parse({ ...page, build: 'b' })).toMatchObject(page);
});
