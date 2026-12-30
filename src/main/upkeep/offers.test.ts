// Which machines are older than this app, and which way an update of one goes.
import { describe, expect, it } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_SAYS_CAPABILITY, type MachineFacts } from '@shared/machine/says';
import type { LinkRecord } from '../ssh-add/links';
import { buildNamed, isOlder, offerOf, wayOf, type AppBuild } from './offers';

const M = 'MiniMachineRef00000000' as MachineRef;
const APP: AppBuild = { version: '0.26.0', sha: 'a'.repeat(40), order: 200, builtAt: '2026-12-30T00:00:00.000Z' };
const link = (over: Partial<LinkRecord> = {}): LinkRecord => ({ ref: M, host: { alias: 'mini' }, platform: 'linux', arch: 'x64', mawsd: null, ...over });
const facts = (built?: string, platform: MachineFacts['platform'] = 'linux'): MachineFacts => ({ ...(platform && { platform }), parts: { maws: { is: 'ok', ...(built && { built }) } }, needs: {} });
const machine = (over: Partial<MachineState> = {}): MachineState => ({
  ref: M, name: 'mini', local: false, state: 'up', since: '', generation: 1, capabilities: [MACHINE_SAYS_CAPABILITY], owner: true, build: `0.25.0+${'b'.repeat(12)}`,
  said: { heard: { at: '', live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: facts('2026-12-01T00:00:00.000Z') } }, ...over,
});
const compared = (stands: NonNullable<LinkRecord['mawsd']>['stands'], against = APP.sha!) => link({ mawsd: { sha: `${'b'.repeat(12)}${'0'.repeat(28)}`, stands, against } });

describe('older', () => {
  it.each<[string, Partial<MachineState>, LinkRecord | null, boolean]>([
    ['one that was built before', {}, null, true],
    ['one that can’t say what it is, by that alone', { capabilities: ['rl2.streams'], build: '0.25.0+abcdef0123' }, null, true],
    ['one of this very commit, whenever it was built', { build: `0.26.0+${'a'.repeat(12)}` }, null, false],
    ['one that was built later', { said: { heard: { at: '', live: true, facts: facts('2026-12-31T00:00:00.000Z') } } }, null, false],
    ['one that doesn’t say when it was built', { said: { heard: { at: '', live: true, facts: facts() } } }, null, false],
    ['one a run found to be newer, though it was built before', {}, compared('newer'), false],
    ['one a run couldn’t compare', {}, compared('incomparable'), false],
    ['the same, compared with an earlier build of this app', {}, compared('newer', 'c'.repeat(40)), true],
    ['one that names no commit, whatever a run found', { build: '0.25.0+main' }, compared('newer'), true],
    ['a silent one', { state: 'down' }, null, false],
    ['one whose channel hasn’t said what it can', { capabilities: undefined }, null, false],
  ])('%s', (_name, over, record, is) => expect(isOlder(machine(over), record, APP)).toBe(is));
  it('nothing is, for an app that has no release to give', () => expect(isOlder(machine(), null, { ...APP, sha: null })).toBe(false));
});

describe('the build it names', () => {
  const says = (version?: string, live = true) => ({ heard: { at: '', live, facts: { parts: { maws: { is: 'ok' as const, ...(version && { version }) } }, needs: {} } } });
  it.each<[string, Partial<MachineState>, object | null]>([
    ['is its handshake’s, both the version and the commit, whatever it said before that', { build: '0.26.0+aaaaaaaaaaaa', said: says('0.25.0', false) }, { version: '0.26.0', commit: 'aaaaaaaaaaaa' }],
    ['the same, also while its last word stands', { build: '0.26.0+aaaaaaaaaaaa', said: says('0.25.0') }, { version: '0.26.0', commit: 'aaaaaaaaaaaa' }],
    ['a commit without a version', { build: 'x+aaaaaaaaaaaa', said: says('0.25.0') }, { version: null, commit: 'aaaaaaaaaaaa' }],
    ['its own word’s version, where the handshake names no build', { build: undefined, said: says('0.25.0') }, { version: '0.25.0', commit: null }],
    ['but not a word of an earlier channel', { build: undefined, said: says('0.25.0', false) }, null],
    ['of one from before it speaks of itself, the version alone', { capabilities: [], build: '0.24.0+aaaaaaaaaaaa', said: undefined }, { version: '0.24.0', commit: null }],
  ])('%s', (_name, over, build) => expect(buildNamed(machine(over))).toEqual(build));
});

describe('the way', () => {
  const shell = { capabilities: [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams'] };
  it.each<[string, Partial<MachineState>, LinkRecord | null, string | null, object]>([
    ['over the link', {}, link(), 'line', { by: 'ssh', host: 'mini' }],
    ['at the Mac, link or not', { said: { heard: { at: '', live: true, facts: facts(undefined, 'darwin') } } }, link({ platform: 'darwin' }), 'line', { by: 'there' }],
    ['a line in a terminal there', shell, null, 'curl …', { by: 'line', line: 'curl …', terminal: true }],
    ['a line to copy, without the right to a terminal', { ...shell, said: { heard: { at: '', live: true, may: { chat: true, terminal: false, folder: true, manage: true }, facts: facts() } } }, null, 'curl …', { by: 'line', line: 'curl …', terminal: false }],
    ['a line to copy, from a machine with no terminals', {}, null, null, { by: 'line', line: null, terminal: false }],
    ['none that is known', { said: undefined }, null, 'curl …', { by: 'unsaid' }],
  ])('%s', (_name, over, record, line, way) => expect(wayOf(machine(over), record, line)).toEqual(way));
});

describe('an offer', () => {
  const given = { link: link(), app: APP, line: null, certified: false };
  it('is an update for an older one, a look for a silent one, and nothing for the rest', () => {
    expect(offerOf(machine(), given)).toEqual({ machine: M, update: { from: { version: '0.25.0', commit: 'b'.repeat(12) }, to: { version: '0.26.0', commit: APP.sha }, way: { by: 'ssh', host: 'mini' } }, look: null });
    expect(offerOf(machine({ state: 'down' }), given)).toEqual({ machine: M, update: null, look: { host: 'mini' } });
    expect(offerOf(machine({ state: 'connecting' }), given)).toBeNull();
    expect(offerOf(machine({ state: 'down' }), { ...given, link: null })).toBeNull();
  });
  it('is none of this Mac, of one that removed this device, of one without the right, and of one whose certificate speaks for it', () => {
    expect(offerOf(machine({ local: true }), given)).toBeNull();
    expect(offerOf(machine({ state: 'down', refusal: 'removed' }), given)).toBeNull();
    expect(offerOf(machine({ said: { heard: { at: '', live: true, may: { chat: true, terminal: true, folder: true, manage: false }, facts: facts('2026-12-01T00:00:00.000Z') } } }), given)).toBeNull();
    expect(offerOf(machine({ rights: ['spawn'] }), given)).toBeNull(); // the channel knows it before the machine says it
    expect(offerOf(machine(), { ...given, certified: true })).toBeNull();
    expect(offerOf(machine({ capabilities: [], said: undefined, owner: false }), given)).toBeNull();
  });
});
