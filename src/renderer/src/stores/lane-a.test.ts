// The lane A store (P5 O9 M5): each bridged foreign session's `LaneAState` from `laneA.changed` and `laneA.list`, its
// catalog's body by fingerprint, and the pending-send strip's entries following the state's deliveries.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { laneACatalog, laneAState } from '../lane-a/test-support/lane-a-state';
import { hostStatus } from '../test-support/host-status';
import { useSessions } from './sessions';
import { applyLaneAList, applyLaneAState, connectLaneA, holdPendingSend, dismissPendingSend, laneAModelsOf, noteLaneASettlement, readMachineModels, resetLaneAStore, useLaneA } from './lane-a';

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
  it('replaces one machine’s partition from its list, leaving another machine’s', () => {
    const other = addressOf(OTHER_MACHINE, 'app-o') as AppSessionId;
    applyLaneAState(other, laneAState(other));
    applyLaneAState(A, laneAState(A));
    applyLaneAList(TEST_MACHINE, [laneAState(B)]);
    expect([...useLaneA.getState().states.keys()].sort()).toEqual([B, other].sort());
  });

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

describe('the pending-send strip', () => {
  it('keeps a send by its key until it enters; a refusal and an unconfirmed fate stay with their reason', () => {
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'queued' }] }));
    holdPendingSend(A, key, 'first words');
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'first words', state: 'sending', reason: null }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'refused', reason: 'the session was busy' }] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'first words', state: 'refused', reason: 'the session was busy' }]);
    dismissPendingSend(A, key);
    expect(useLaneA.getState().pendingSends.get(A) ?? []).toEqual([]);

    const next = { writer: 'maws/m', seq: 8 };
    holdPendingSend(A, next, 'second');
    applyLaneAState(A, laneAState(A, { deliveries: [{ key: next, at: 't', state: 'unconfirmed' }] }));
    expect(useLaneA.getState().pendingSends.get(A)?.[0]).toMatchObject({ state: 'unconfirmed' });
    applyLaneAState(A, laneAState(A, { deliveries: [{ key: next, at: 't', state: 'entered', uuid: 'row-8' }] }));
    expect(useLaneA.getState().pendingSends.get(A) ?? []).toEqual([]);
  });

  it('follows a queued send’s hold as its delivery names it: on, off, and gone once it entered', () => {
    holdPendingSend(A, key, 'words');
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted' }] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'queued', reason: null }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted', hold: 'panel' }] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'queued', reason: null, hold: 'panel' }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted' }] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'queued', reason: null }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted', hold: 'stalled' }] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'queued', reason: null, hold: 'stalled' }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted', hold: 'panel' }] }));
    // its delivery gone from the state (a restarted daemon's lane knows none): the row stays, the hold goes
    applyLaneAState(A, laneAState(A, { deliveries: [] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'queued', reason: null }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted', hold: 'panel' }] }));
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'entered', uuid: 'row-1' }] }));
    expect(useLaneA.getState().pendingSends.get(A) ?? []).toEqual([]);
  });

  it('takes a fate that arrived before the send was held, and keeps a settled entry once the state forgets it', () => {
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'refused', reason: 'no' }] }));
    holdPendingSend(A, key, 'words');
    expect(useLaneA.getState().pendingSends.get(A)?.[0]).toMatchObject({ state: 'refused', reason: 'no' });
    applyLaneAState(A, laneAState(A, { deliveries: [] }));
    expect(useLaneA.getState().pendingSends.get(A)?.[0]).toMatchObject({ state: 'refused', reason: 'no' });
  });

  it('reads a send still sending, or still held by the session, as unconfirmed once its session leaves lane A', () => {
    for (const [delivery, held] of [['queued', 'sending'], ['submitted', 'queued']] as const) {
      applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: delivery }] }));
      holdPendingSend(A, key, 'words');
      expect(useLaneA.getState().pendingSends.get(A)?.[0]).toMatchObject({ state: held });
      applyLaneAState(A, null);
      expect(useLaneA.getState().pendingSends.get(A)?.[0], delivery).toMatchObject({ state: 'unconfirmed' });
      dismissPendingSend(A, key);
    }
  });

  // A terminal's bridge that took words with no turn running hands them to its engine as a prompt of its own, which the
  // engine starts once it is idle: the delivery stays `submitted` until then, and the message is the session's, queued
  it('reads a send as sending while it is on its way, and as queued once the session’s bridge has taken it, until it enters', () => {
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'queued' }] }));
    holdPendingSend(A, key, 'words');
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'sending', reason: null }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted' }] }));
    expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key, text: 'words', state: 'queued', reason: null }]);
    applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'entered', uuid: 'row-7' }] }));
    expect(useLaneA.getState().pendingSends.get(A) ?? []).toEqual([]);
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a send the driver carried to the
  // session's successor. Its old delivery settles refused, `moved`, naming the key it was sent again under; the entry takes
  // that key and follows the new delivery, read as moved while it is on its way, and leaves when the words enter.
  describe('a send carried across the move', () => {
    const next = { writer: 'maws/m', seq: 12 };
    const carried = { key, at: 't', state: 'refused' as const, code: 'moved', reason: 'the session moved to the background (← in the terminal)', resentAs: next };

    it('takes the new key and reads moved while the new delivery is on its way, then leaves when it enters', () => {
      applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted' }] }));
      holdPendingSend(A, key, 'words');
      applyLaneAState(A, laneAState(A, { bridge: 'starting', moving: true, deliveries: [carried, { key: next, at: 't', state: 'queued' }] }));
      expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key: next, text: 'words', state: 'sending', reason: null, moved: true }]);
      applyLaneAState(A, laneAState(A, { deliveries: [carried, { key: next, at: 't', state: 'submitted' }] }));
      expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key: next, text: 'words', state: 'queued', reason: null, moved: true }]);
      applyLaneAState(A, laneAState(A, { deliveries: [carried, { key: next, at: 't', state: 'entered', uuid: 'row-12' }] }));
      expect(useLaneA.getState().pendingSends.get(A) ?? []).toEqual([]);
    });

    it('follows the new delivery to a refusal, and keeps an entry the person dismissed hidden across the carry', () => {
      holdPendingSend(A, key, 'words');
      applyLaneAState(A, laneAState(A, { deliveries: [{ key, at: 't', state: 'submitted' }] }));
      dismissPendingSend(A, key);
      applyLaneAState(A, laneAState(A, { bridge: 'starting', moving: true, deliveries: [carried] })); // the new delivery not reported yet
      expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key: next, text: 'words', state: 'sending', reason: null, moved: true, hidden: true }]);
      applyLaneAState(A, laneAState(A, { deliveries: [carried, { key: next, at: 't', state: 'unconfirmed', reason: 'gone' }] }));
      expect(useLaneA.getState().pendingSends.get(A), 'unconfirmed shows again').toEqual([{ key: next, text: 'words', state: 'unconfirmed', reason: 'gone', moved: true }]);

      const before = { writer: 'maws/m', seq: 3 };
      const third = { writer: 'maws/m', seq: 13 };
      holdPendingSend(A, before, 'other');
      applyLaneAState(A, laneAState(A, { deliveries: [{ ...carried, key: before, resentAs: third }, { key: third, at: 't', state: 'refused', code: 'busy', reason: 'the session was busy' }] }));
      expect(useLaneA.getState().pendingSends.get(A)?.find((s) => s.text === 'other')).toEqual({ key: third, text: 'other', state: 'refused', reason: 'the session was busy', moved: true });
    });

    it('reads moved a send first held under the key it was carried to (`laneA.send` answering after the carry, with its new key)', () => {
      applyLaneAState(A, laneAState(A, { bridge: 'starting', moving: true, deliveries: [carried, { key: next, at: 't', state: 'queued' }] }));
      holdPendingSend(A, next, 'words');
      expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key: next, text: 'words', state: 'sending', reason: null, moved: true }]);
    });

    it('keeps one entry when the send is held again under either key (`laneA.send` answering after the carry)', () => {
      holdPendingSend(A, key, 'words');
      applyLaneAState(A, laneAState(A, { bridge: 'starting', moving: true, deliveries: [carried, { key: next, at: 't', state: 'queued' }] }));
      holdPendingSend(A, next, 'words');
      expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key: next, text: 'words', state: 'sending', reason: null, moved: true }]);
      holdPendingSend(A, key, 'words');
      expect(useLaneA.getState().pendingSends.get(A)).toEqual([{ key: next, text: 'words', state: 'sending', reason: null, moved: true }]);
    });
  });
});

// P5 O9 M6: what a late answer was told of who won, kept while the session is in lane A
describe('the settlements an answer was told', () => {
  it('keeps each by its request, and forgets them when the session leaves lane A', () => {
    applyLaneAState(A, laneAState(A));
    noteLaneASettlement(A, 'r1', { winner: 'terminal', outcome: 'allow', by: 'terminal' });
    noteLaneASettlement(A, 'r2', { winner: null, outcome: null, by: null, terminalOnly: true });
    expect([...(useLaneA.getState().told.get(A) ?? new Map()).keys()]).toEqual(['r1', 'r2']);
    applyLaneAState(A, laneAState(A, { turn: { running: true, unknown: false } }));
    expect(useLaneA.getState().told.get(A)?.get('r1')).toEqual({ winner: 'terminal', outcome: 'allow', by: 'terminal' });
    applyLaneAState(A, null);
    expect(useLaneA.getState().told.has(A)).toBe(false);
  });
});
