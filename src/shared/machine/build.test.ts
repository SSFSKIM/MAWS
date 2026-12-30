// Which build a machine names itself.
import { describe, expect, it } from 'vitest';
import type { MachineState } from '../ipc/schema/machines';
import { buildNamed } from './build';
import type { MachineRef } from './ref';
import { MACHINE_SAYS_CAPABILITY } from './says';

const machine = (over: Partial<MachineState>): MachineState => ({ ref: 'MiniMachineRef00000000' as MachineRef, name: 'mini', local: false, state: 'up', since: '', generation: 1, capabilities: [MACHINE_SAYS_CAPABILITY], ...over });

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
