// The lane A store (P5 O9 M5): each bridged foreign session's `LaneAState` from `laneA.changed` and `laneA.list`, its
// catalog's body by fingerprint, and the pending-send strip's entries following the state's deliveries.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { laneACatalog, laneAState } from '../lane-a/test-support/lane-a-state';
import { hostStatus } from '../test-support/host-status';
import { useSessions } from './sessions';
import { applyLaneAState, connectLaneA, laneAModelsOf, readMachineModels, resetLaneAStore, useLaneA } from './lane-a';

const A = at('app-a') as AppSessionId;
const B = at('app-b') as AppSessionId;
const key = { writer: 'maws/m', seq: 7 };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => resetLaneAStore());

describe('readMachineModels', () => {
  it('is asked for the session shown, once for a machine and directory whichever of its sessions asks', async () => {
    const row = (id: AppSessionId, directory: string) => [id, { ...record(id), directory } as SessionRecord] as const;
    const C = at('app-c') as AppSessionId;
    useSessions.setState({ records: new Map([row(A, '/work/one'), row(B, '/work/one'), row(C, '/work/two')]) });
    const fake = fakeClient({ 'laneA.list': { states: [laneAState(A), laneAState(B), laneAState(C)] }, 'laneA.catalog': laneACatalog() });
    const off = connectLaneA(fake.client);
    await settle();
    expect(fake.invoked('engine.models')).toEqual([]); // listing them asks nothing
    readMachineModels(A);
    readMachineModels(B); // in flight
    const rows = [{ value: 'opus', displayName: 'Opus', resolvedModel: 'claude-opus-5-6' }];
    await fake.reply('engine.models', { models: rows, source: 'cached', at: null });
    readMachineModels(B); // and just answered
    expect(fake.invoked('engine.models')).toEqual([{ refresh: false, route: 'machine', cwd: '/work/one' }]);
    expect([laneAModelsOf(A), laneAModelsOf(B), laneAModelsOf(C)]).toEqual([rows, rows, null]);
    readMachineModels(C);
    expect(fake.invoked('engine.models')).toHaveLength(2);
    useSessions.setState({ records: new Map() });
    off();
  });
});

describe('connectLaneA', () => {
  it('subscribes before it lists, and applies a change that raced the list after it', async () => {
    const fake = fakeClient({ 'laneA.catalog': laneACatalog() });
    const off = connectLaneA(fake.client);
    expect(fake.calls.slice(0, 3)).toEqual(['on laneA.changed', 'on host.status', 'invoke laneA.list']);
    fake.event('laneA.changed', { appSessionId: A, state: laneAState(A, { turn: { running: true, unknown: false } }) });
    await fake.reply('laneA.list', { states: [laneAState(A), laneAState(B)] });
    expect(useLaneA.getState().states.get(A)?.turn.running).toBe(true); // the event that raced it wins
    expect(useLaneA.getState().states.has(B)).toBe(true);
    fake.event('laneA.changed', { appSessionId: B, state: null });
    expect(useLaneA.getState().states.has(B)).toBe(false);
    off();
  });

  // P5 O9 M9: another machine's lane A states are main's remote adapter's, for the sessions some page watches there; each
  // listed machine's are listed by that machine, into its own partition, and a change that raced its list applied after.
  it('lists each listed machine’s states into its partition, as the roster gains it, and empties a machine it loses', async () => {
    useSessions.setState({ listedMachines: new Set() });
    const fake = fakeClient({ 'laneA.catalog': laneACatalog() });
    const off = connectLaneA(fake.client);
    await fake.reply('laneA.list', { states: [laneAState(A)] });
    const R = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    const S = addressOf(OTHER_MACHINE, 'eng-s' as AppSessionId);
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
    expect(fake.machines('laneA.list')).toEqual([undefined, OTHER_MACHINE]); // the local list as before, then the listed machine's
    fake.event('laneA.changed', { appSessionId: S, state: laneAState(S, { turn: { running: true, unknown: false } }) }, OTHER_MACHINE);
    await fake.reply('laneA.list', { states: [laneAState(R), laneAState(S)] });
    expect(useLaneA.getState().states.get(R)?.appSessionId).toBe(R);
    expect(useLaneA.getState().states.get(S)?.turn.running).toBe(true); // the change that raced the list wins
    expect(useLaneA.getState().states.has(A)).toBe(true); // the local partition untouched
    useSessions.setState({ listedMachines: new Set() });
    expect(useLaneA.getState().states.has(R)).toBe(false);
    expect(useLaneA.getState().states.has(A)).toBe(true);
    off();
  });

  // 2026-10-31: an upgrade's mawsd restart answered the local list host_unavailable; it is listed again when the host is heard
  it('lists this machine again when its host is heard after a refusal, a change that raced the second list applied after it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient({ 'laneA.catalog': laneACatalog() });
    const off = connectLaneA(fake.client);
    await fake.fail('laneA.list', 'machine is restarting; cannot answer laneA.list', 'host_unavailable');
    expect(useLaneA.getState().states.size).toBe(0);
    fake.event('host.status', hostStatus());
    fake.event('laneA.changed', { appSessionId: A, state: laneAState(A, { turn: { running: true, unknown: false } }) });
    await fake.reply('laneA.list', { states: [laneAState(A), laneAState(B)] });
    expect(useLaneA.getState().states.get(A)?.turn.running).toBe(true); // the event that raced it wins
    expect(useLaneA.getState().states.has(B)).toBe(true);
    fake.event('host.status', hostStatus());
    expect(fake.invoked('laneA.list')).toHaveLength(2); // answered: not listed again
    off();
    warn.mockRestore();
  });

  it('goes live on events when the list is refused', async () => {
    const fake = fakeClient({ 'laneA.catalog': laneACatalog() });
    connectLaneA(fake.client);
    fake.event('laneA.changed', { appSessionId: A, state: laneAState(A) });
    await fake.fail('laneA.list');
    expect(useLaneA.getState().states.has(A)).toBe(true);
  });
});

describe('the states', () => {
  it('reads the catalog’s body once per fingerprint', async () => {
    const fake = fakeClient({ 'laneA.catalog': laneACatalog() });
    connectLaneA(fake.client);
    await fake.reply('laneA.list', { states: [laneAState(A)] });
    applyLaneAState(A, laneAState(A, { turn: { running: true, unknown: false } }));
    await settle();
    expect(fake.invoked('laneA.catalog')).toEqual([{ appSessionId: A }]);
    expect(useLaneA.getState().catalogs.get(A)?.fingerprint).toBe('fp-1');
    applyLaneAState(A, laneAState(A, { catalog: { fingerprint: 'fp-2' } }));
    await settle();
    expect(fake.invoked('laneA.catalog')).toHaveLength(2);
  });
});

