// What stands between a machine that answers and work on it (RW11 H2): each fact of X12 with its row, what is missing
// first, and nothing said of what nobody told.
import { describe, expect, it } from 'vitest';
import type { MachineSaid, MachineState } from '../ipc/schema/machines';
import { conditionOf } from './condition';
import { readyOf } from './ready';
import type { MachineRef } from './ref';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts, type MachineMay, type Part, type PartSays } from './says';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const looked = new Date(NOW - 1_000).toISOString();
const MAY: MachineMay = { chat: true, terminal: true, folder: true, manage: true };
type Given = Partial<Record<Part, PartSays | undefined>>;
const facts = (given: Given): MachineFacts => ({
  platform: 'linux', needs: NEEDS,
  parts: { maws: { is: 'ok', version: '1.24.0' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', version: '2.9.4', looked }, sminos: { is: 'ok', version: '1.163.0', can: [] }, ...given },
});
const machine = (given: Given = {}, more: Partial<MachineState> = {}, may: MachineMay = MAY): MachineState => ({
  ref: 'MiniLinuxMachineRef000' as MachineRef, name: 'mini-linux', local: false, state: 'up', since: looked, generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'],
  capabilities: [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'],
  said: { heard: { at: looked, live: true, may, facts: facts(given) } } as MachineSaid, ...more,
});
const of = (entry: MachineState, added = true) => readyOf(entry, conditionOf(entry, NOW), NOW, { added });
const rows = (entry: MachineState) => of(entry).steps.map(({ state, title, words, press }) => [state, title, words, press?.label ?? null]);

describe('a machine that was just added', () => {
  it('says one can work there, with what is there', () => {
    const ready = of(machine());
    expect(ready).toMatchObject({ head: 'You can work on mini-linux.', chat: 'yes', note: null, works: null });
    expect(rows(machine())).toEqual([
      ['done', 'Claude Code', '2.9.4, signed in', null],
      ['done', 'Terminal sessions', 'sminos 1.163.0, connected', null],
    ]);
  });

  it('claims nothing of a look whose next one failed, and says how old it is', () => {
    const entry = machine();
    entry.said = { ...entry.said, check: 'failed' } as MachineSaid;
    expect(of(entry)).toMatchObject({ head: 'Added. It answers this Mac, and MAWS 1.24.0 runs there.', chat: 'unknown' });
    expect(of(entry).note).toMatch(/^What is below is from .*; mini-linux answers, but not the last check\.$/);
    expect(rows(entry)[0]).toEqual(['unknown', 'Claude Code', '2.9.4. Whether it is signed in isn’t known yet.', null]);
  });

  it('believes a chat that was answered there over an older look', () => {
    const entry = machine({ claude: { is: 'signed-out', version: '2.9.4', looked } });
    entry.said = { ...entry.said, signIn: { is: 'answered', at: new Date(NOW).toISOString() } } as MachineSaid;
    expect(of(entry).chat).toBe('yes');
    expect(rows(entry)[0]).toEqual(['done', 'Claude Code', '2.9.4, signed in', null]);
  });

  it('without anything on it: what a chat needs first, one after the other, then what can wait, and what works already', () => {
    const bare = machine({ claude: { is: 'missing', looked }, sminos: { is: 'missing', looked } });
    expect(of(bare)).toMatchObject({ head: 'Added. It answers this Mac, and MAWS 1.24.0 runs there.', chat: 'no', works: 'Files, folders and terminals on mini-linux work already.' });
    expect(rows(bare)).toEqual([
      ['do', 'Install Claude Code', 'It runs the chats, and isn’t on mini-linux yet.', 'Install…'],
      ['later', 'Sign in to Claude Code', 'On mini-linux, once it is installed.', 'Sign in…'],
      ['later', 'Set up terminal sessions', 'To answer and stop them from here. It needs Claude Code, and can wait.', 'Set up…'],
    ]);
  });

  it('with Claude Code there and nobody signed in', () => {
    expect(rows(machine({ claude: { is: 'signed-out', version: '2.1.358', looked } })).slice(0, 2)).toEqual([
      ['done', 'Claude Code', '2.1.358', null],
      ['do', 'Sign in to Claude Code', 'With the account its chats are to run on. The link it gives opens on this Mac.', 'Sign in…'],
    ]);
  });

  it('whose chats go through the gateway needs no sign-in', () => {
    expect(rows(machine({ claude: { is: 'ok', version: '2.9.4', why: 'gateway', looked } }))[0]).toEqual(['done', 'Claude Code', '2.9.4, through the gateway', null]);
  });

  it('with sminos there: started where it stopped, and given its time where it comes', () => {
    expect(rows(machine({ sminos: { is: 'missing', looked } }))[1]).toEqual(['do', 'Set up terminal sessions', 'To answer and stop them from here. It can wait.', 'Set up…']);
    expect(rows(machine({ sminos: { is: 'down', why: 'not-running', looked } }))[1]).toEqual(['do', 'Terminal sessions', 'sminos isn’t running on mini-linux. It can wait.', 'Start…']);
    expect(rows(machine({ sminos: { is: 'down', why: 'not-connected' } }))[1]).toEqual(['do', 'Terminal sessions', 'sminos on mini-linux isn’t connected to MAWS there. It can wait.', 'Restart…']);
  });

  it('says what isn’t known as that, with nothing to press', () => {
    const unknown = machine({ claude: undefined, sminos: { is: 'unknown' } });
    expect(of(unknown)).toMatchObject({ head: 'Added. It answers this Mac, and MAWS 1.24.0 runs there.', chat: 'unknown' });
    expect(rows(unknown)).toEqual([
      ['unknown', 'Claude Code', 'Whether it is there isn’t known yet.', null],
      ['unknown', 'Terminal sessions', 'Whether sminos is there isn’t known yet.', null],
    ]);
  });

  it('says what else is in a chat’s way, in the words every place has for it', () => {
    const ready = of(machine({ chats: { is: 'down', why: 'stopped' } }));
    expect(ready).toMatchObject({ chat: 'no', note: 'The part of MAWS that runs chats on mini-linux has stopped.' });
  });

  it('whose MAWS is too old to say claims nothing', () => {
    const old = machine({}, { capabilities: ['rl2.streams'], said: undefined, build: '1.21.3' });
    expect(of(old)).toMatchObject({ head: 'Added. It answers this Mac.', chat: 'unknown', steps: [], note: 'What works there isn’t known: the MAWS on mini-linux is too old to say.' });
  });

  it('that isn’t this person’s to work on says so, and offers nothing', () => {
    const none = machine({}, { owner: false, rights: [], said: { heard: { at: looked, live: true, may: { chat: false, terminal: false, folder: false, manage: false } } } as MachineSaid });
    expect(of(none)).toMatchObject({ steps: [], note: 'You can’t start work on mini-linux.' });
  });
});

it('opened later, it doesn’t say that the machine was added', () => {
  const bare = machine({ claude: { is: 'missing', looked } });
  expect(of(bare, false).head).toBe('mini-linux answers, and MAWS 1.24.0 runs there.');
});
