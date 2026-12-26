import { act, cleanup, render, renderHook } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord, SessionDigest } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { RemoteRow } from '@shared/ipc/schema/org';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import type { MachineRef } from '@shared/machine/ref';
import { digest, item, project, record, remoteRow, T0 } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { setDocumentHidden } from '../test-support/document-hidden';
import { resetShellStores } from '../test-support/shell-stores';
import { newSessionOn, openKnownSession, resolveKnown, useKnownMachine, useKnownSession, type KnownSession } from './index';
import { projectKeyOf, readKnown } from './read';

const uuid = (n: number): string => `${n.toString(16).padStart(8, 'a')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACME = at('p-acme' as ProjectId);
const PLATFORM = at('p-platform' as ProjectId);
const id = (name: string) => at(name as AppSessionId);
const there = (session: string) => addressOf(OTHER_MACHINE, session as AppSessionId);
const own = (name: string, title: string, n: number, over: Partial<SessionRecord> = {}) => record(id(name), { title: { text: title, source: 'user' }, engineSessionId: uuid(n) as SessionId, projectId: ACME, ...over });

const machine = (ref: MachineRef, name: string, over: Partial<MachineState> = {}): MachineState => ({ ref, name, local: ref === TEST_MACHINE, state: 'up', since: T0, generation: 1, ...over });
const roster = (studio: Partial<MachineState> = {}) => useMachines.getState().applyRoster([machine(TEST_MACHINE, 'macbook'), machine(OTHER_MACHINE, 'studio', { carrier: 'direct', rights: ['spawn'], ...studio })]);
const orgKey = (name: string) => `remote:example.com/${name}` as OrgKey;
const projectNamed = (key: ProjectId, name: string, order: number): ProjectRecord => project(key, order, { name, directory: `/code/${name}`, org: { key: orgKey(name), name, source: 'remote', smnsId: `${name}-id` } });

function hold(records: SessionRecord[], { listed = [], digests = {} }: { listed?: RemoteRow[]; digests?: Record<string, Partial<SessionDigest>> } = {}) {
  useSessions.setState({
    loaded: true,
    projects: new Map([[ACME, projectNamed(ACME, 'acme', 0)], [PLATFORM, projectNamed(PLATFORM, 'platform', 1)]]),
    records: new Map(records.map((one) => [one.appId, one])),
    digests: new Map(Object.entries(digests).map(([name, over]) => [id(name), digest(id(name), over)])),
  });
  useSessions.getState().applyRows({ machines: [OTHER_MACHINE], rows: listed, complete: true, pending: [], members: [], member: 'member-1' });
}
const tell = (name: string, over: Partial<SessionDigest>) => useSessions.setState((s) => ({ digests: new Map(s.digests).set(id(name), digest(id(name), over)) }));
const find = (address: string, from?: string) => {
  const known = readKnown();
  return resolveKnown(known.index, address, from === undefined ? null : projectKeyOf(known, id(from)));
};
const known = (address: string, from: AppSessionId | null = null): KnownSession | null => {
  const { result, unmount } = renderHook(() => useKnownSession(address, from));
  unmount();
  return result.current;
};

beforeEach(() => {
  resetShellStores();
  roster();
});
afterEach(() => {
  cleanup();
  setDocumentHidden(false);
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
});

describe('whom an address names', () => {
  beforeEach(() =>
    hold(
      [
        own('one', 'planner', 1),
        own('two', 'planner', 2, { projectId: PLATFORM }),
        own('three', 'builder', 3, { projectId: PLATFORM, continuedFrom: [uuid(30) as SessionId, uuid(1) as SessionId] }),
        own('asked', 'reviewer', 4, { title: { text: 'reviewer', source: 'none' } }),
        own('twin', 'tester', 5),
        own('twin-too', 'tester', 6),
        own('fork', 'builder', 7, { projectId: PLATFORM, lineage: { kind: 'fork', parentAppSessionId: id('three'), parentEngineSessionId: null, openedBy: 'fork' } }),
        own('spaced', 'release  notes', 8),
      ],
      { listed: [remoteRow(OTHER_MACHINE, uuid(9), { lane: 'A', title: 'scout', orgKey: orgKey('platform'), project: 'platform-id' })] },
    ),
  );

  it('is the session of that name in the project it names, by the project’s name or id', () => {
    expect(find('@acme/planner')).toBe(id('one'));
    expect(find('@Platform/planner')).toBe(id('two'));
    expect(find('@platform-id/scout')).toBe(there(uuid(9)));
    expect(find('@acme/builder')).toBeNull();
    expect(find('@elsewhere/planner')).toBeNull();
  });

  it('is, for a bare name, the one of the writer’s own project, else the only one there is', () => {
    expect(find('@planner', 'twin')).toBe(id('one'));
    expect(find('planner', 'three')).toBe(id('two'));
    expect(find('@planner')).toBeNull();
    expect(find('@builder', 'one')).toBe(id('three')); // and not its fork, which took the title along
    expect(find('@"release notes"', 'one')).toBe(id('spaced'));
  });

  it('is nobody for a name of two sessions, of none, of a first prompt, or of everyone', () => {
    for (const address of ['@tester', '@acme/tester', '@nobody', '@reviewer', '@all', '@org', 'main', '@', '', 'bridge:abc', 'uds:/tmp/socks/7.sock']) expect(find(address, 'one'), address).toBeNull();
  });

  it('is the session of an id: whole or short, an agent’s of it, one it had before, in any project', () => {
    for (const address of [uuid(2), `@${uuid(2).slice(0, 8)}`, `@platform/${uuid(2)}`, `@platform/${uuid(2)}.a1b2c3`, `@acme/${uuid(2).slice(0, 8)}`, `@planner#${uuid(2).slice(0, 8)}`, uuid(2).toUpperCase(), id('two')]) {
      expect(find(address, 'one'), address).toBe(id('two'));
    }
    expect(find(uuid(30))).toBe(id('three'));
    expect(find(uuid(1))).toBe(id('one')); // its own now, whoever had it before
    expect(find(uuid(9))).toBe(there(uuid(9)));
    expect(find('@0badc0de')).toBeNull();
    expect(find(uuid(2).slice(0, 7))).toBeNull();
  });

  it('is nobody for a short id that two sessions open with', () => {
    const alike = '12345678-0000-4000-8000-00000000000';
    hold([own('one', 'planner', 1, { engineSessionId: `${alike}1` as SessionId }), own('two', 'builder', 2, { engineSessionId: `${alike}2` as SessionId })]);
    expect(find('@12345678', 'one')).toBeNull();
    expect(find(`@acme/${alike}2`)).toBe(id('two'));
  });

  it('counts a session listed by its terminal and held as a record once', () => {
    hold([record(there('app'), { engineSessionId: uuid(9) as SessionId, title: { text: 'scout', source: 'user' } })], { listed: [remoteRow(OTHER_MACHINE, uuid(9), { lane: 'A', title: 'scout' })] });
    expect(find('@scout')).toBe(there('app'));
  });
});

describe('how it stands', () => {
  it('says what a session here does, by its digest', () => {
    hold([own('one', 'planner', 1)], { digests: { one: { phase: 'working', activity: 'Editing plan.md' } } });
    expect(known('@planner')).toEqual({ key: id('one'), name: 'planner', project: 'acme', machine: null, state: 'working', doing: 'Editing plan.md' });
    const states: [Partial<SessionDigest>, KnownSession['state'], string | null][] = [
      [{ phase: 'starting' }, 'working', null],
      [{ phase: 'idle', background: { waiting: 1 } }, 'working', 'Working in the background'],
      [{ phase: 'waiting' }, 'needs', null],
      [{ phase: 'idle' }, 'idle', null],
      [{ phase: 'failed' }, 'idle', null],
      [{ phase: 'failed', availability: 'resumable' }, 'off', null],
      [{ phase: 'idle', availability: 'resumable' }, 'off', null],
      [{ phase: 'idle', released: { at: T0, reason: 'idle', limitKiB: null } }, 'off', null],
      [{ phase: 'exited', availability: 'resumable' }, 'off', null],
    ];
    for (const [over, state, doing] of states) {
      tell('one', over);
      expect(known('@planner'), JSON.stringify(over)).toMatchObject({ state, doing });
    }
    hold([own('one', 'planner', 1)]);
    expect(known('@planner')).toMatchObject({ state: 'off', doing: null });
  });

  it('says what it asks for, over anything it does', () => {
    hold([own('one', 'planner', 1)], { digests: { one: { phase: 'working', activity: 'Thinking' } } });
    useAttention.setState({ bySession: new Map([[id('one'), [item(id('one'), 'question', T0, { summary: 'Which port?\nEither works.' })]]]) });
    expect(known('@planner')).toMatchObject({ state: 'needs', doing: 'Which port?' });
  });

  it('reads a terminal’s session with no bridge from what its process says', () => {
    const inTerminal = (held?: SessionRecord['held']) => hold([own('one', 'planner', 1, { holder: { kind: 'terminal', pid: 7 }, ...(held && { held }) })], { digests: { one: { phase: 'foreign', availability: 'foreign_held' } } });
    inTerminal();
    expect(known('@planner')).toMatchObject({ state: 'unknown', doing: null });
    inTerminal({ state: 'busy', since: null, what: null });
    expect(known('@planner')).toMatchObject({ state: 'working', doing: null });
    inTerminal({ state: 'waiting', since: null, what: 'permission prompt' });
    expect(known('@planner')).toMatchObject({ state: 'needs', doing: 'Asks for your permission' });
  });

  it('reads another machine’s from its listing, and knows nothing of it once that machine is out of reach', () => {
    const says = (state: string) => hold([], { listed: [remoteRow(OTHER_MACHINE, uuid(9), { lane: 'A', title: 'builder', state, orgKey: orgKey('platform') })] });
    for (const [word, state] of [['busy', 'working'], ['waiting', 'needs'], ['idle', 'idle'], ['stopped', 'off'], ['later', 'unknown']] as const) {
      says(word);
      expect(known('@platform/builder')).toEqual({ key: there(uuid(9)), name: 'builder', project: 'platform', machine: 'studio', state, doing: null });
    }
    says('busy');
    roster({ state: 'down' });
    expect(known('@builder')).toMatchObject({ machine: 'studio', state: 'unknown' });
  });
});

describe('a machine', () => {
  const read = (name: string) => {
    const { result, unmount } = renderHook(() => useKnownMachine(name));
    unmount();
    return result.current;
  };

  it('says how many sessions are at work and open on it, and when it was last seen while it is off', () => {
    hold([own('one', 'planner', 1), own('two', 'builder', 2), own('three', 'tester', 3)], {
      digests: { one: { phase: 'working' }, two: { phase: 'idle' }, three: { phase: 'exited', availability: 'resumable' } },
      listed: [remoteRow(OTHER_MACHINE, uuid(9), { state: 'busy' })],
    });
    expect(read('MacBook')).toEqual({ name: 'macbook', here: true, online: true, since: null, working: 1, open: 2 });
    expect(read('studio')).toEqual({ name: 'studio', here: false, online: true, since: null, working: 1, open: 1 });
    roster({ state: 'down', since: '2026-12-01T00:00:00.000Z' });
    expect(read('studio')).toEqual({ name: 'studio', here: false, online: false, since: '2026-12-01T00:00:00.000Z', working: null, open: null });
    expect(read('laptop')).toBeNull();
  });

  it('offers a new session only where the project has a folder', () => {
    hold([own('one', 'planner', 1), own('lone', 'builder', 2, { projectId: null })]);
    expect(newSessionOn('macbook', id('one'))).toBeTypeOf('function');
    expect(newSessionOn('macbook', id('lone'))).toBeNull();
    expect(newSessionOn('studio', id('one'))).toBeNull();
    const location = { machine: OTHER_MACHINE, pid: 'p-there', path: '/code/acme', key: orgKey('acme'), name: 'acme', source: 'remote' as const, acts: true };
    useSessions.getState().applyRegistry({ ...useSessions.getState().registry, projects: [{ id: 'acme-id', name: 'acme', hub: true, renamable: false, locations: [location] }], keys: { 'acme-id': orgKey('acme') } }, TEST_MACHINE);
    expect(newSessionOn('studio', id('one'))).toBeTypeOf('function');
    roster({ state: 'down' });
    expect(newSessionOn('studio', id('one'))).toBeNull();
  });
});

describe('going to it', () => {
  it('opens a session here in its space, and another machine’s through its lane', () => {
    hold([own('one', 'planner', 1)], { listed: [remoteRow(OTHER_MACHINE, uuid(9), { lane: 'A' })] });
    const opened = vi.fn();
    const off = registerRemoteOpener('A', opened);
    openKnownSession(id('one'));
    expect(useLayout.getState().shown).toBe(id('one'));
    openKnownSession(there(uuid(9)));
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ appId: there(uuid(9)) }), undefined);
    off();
  });
});

describe('many names on screen', () => {
  const COUNT = 300;
  const renders = new Map<string, number>();
  function Name({ address }: { address: string }) {
    const session = useKnownSession(address, id('s0'));
    return <span data-address={address}>{session === null ? address : `${session.name} ${session.state} ${session.doing ?? ''}`}</span>;
  }
  const mount = () =>
    render(
      <>
        {Array.from({ length: COUNT }, (_, n) => (
          <Profiler key={n} id={`w${n}`} onRender={(name) => renders.set(name, (renders.get(name) ?? 0) + 1)}>
            <Name address={`@acme/w${n}`} />
          </Profiler>
        ))}
      </>,
    );
  const textOf = (n: number) => document.querySelector(`[data-address="@acme/w${n}"]`)!.textContent;

  beforeEach(() => {
    const names = Array.from({ length: COUNT + 1 }, (_, n) => n);
    hold(names.map((n) => own(`s${n}`, `w${n}`, 1000 + n)), { digests: Object.fromEntries(names.map((n) => [`s${n}`, { phase: 'idle' as const }])) });
    renders.clear();
  });

  it('draws again only the one whose session changed', () => {
    mount();
    expect(textOf(7)).toBe('w7 idle ');
    renders.clear();
    act(() => tell(`s${COUNT}`, { phase: 'working', activity: 'Thinking', revision: 2 })); // named by none of them
    act(() => tell('s7', { phase: 'idle', lastAssistantLine: 'Done.', revision: 2 })); // nothing that is shown
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(id('s8'), { ...s.records.get(id('s8'))!, updatedAt: '2026-12-01T00:00:00.000Z' }) })));
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(id('new'), own('new', 'newcomer', 5000)) })));
    expect([...renders]).toEqual([]);
    act(() => tell('s7', { phase: 'working', activity: 'Reading notes.md', revision: 3 }));
    expect([...renders]).toEqual([['w7', 1]]);
    expect(textOf(7)).toBe('w7 working Reading notes.md');
  });

  it('holds still while hidden, and draws how things stand once shown', () => {
    mount();
    act(() => setDocumentHidden(true));
    renders.clear();
    act(() => tell('s7', { phase: 'working', activity: 'Thinking', revision: 2 }));
    act(() => tell('s7', { phase: 'working', activity: 'Searching', revision: 3 }));
    expect([...renders]).toEqual([]);
    expect(textOf(7)).toBe('w7 idle ');
    act(() => setDocumentHidden(false));
    expect(textOf(7)).toBe('w7 working Searching');
  });

  it('follows a name to the session that has it', () => {
    mount();
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(id('new'), own('new', 'w7', 5000)) })));
    expect(textOf(7)).toBe('@acme/w7'); // two of that name now
    act(() => useSessions.setState((s) => ({ records: new Map([...s.records].filter(([key]) => key !== id('s7'))) })));
    expect(textOf(7)).toBe('w7 off ');
  });
});
