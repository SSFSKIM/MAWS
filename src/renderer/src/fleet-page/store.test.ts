// What the window holds of the teams while main's word and the machine's arrive in any order.
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { FleetSession } from '@shared/teams/model';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { connectFleet, standOf, useFleet } from './store';

const id = (name: string) => at(name as AppSessionId);
const session = (name: string, over: Partial<FleetSession> = {}): FleetSession => ({ session: id(name), spawner: null, former: [], channels: ['c1'], joins: 'yes', words: { charge: 'Ports', doing: '', made: '', next: '', at: null }, ...over });
const read = (revision: number, ...sessions: FleetSession[]) => ({ revision, known: true, sessions, channels: [{ id: 'c1', name: 'harbour' }] });
const stand = (name: string, lead: string, revision: number) => ({ session: name, stand: { lead, block: 'p' }, revision });

let fake: FakeClient;
let off: () => void;
beforeEach(() => {
  useFleet.setState(useFleet.getInitialState(), true);
  fake = fakeClient({ 'fleet.watch': undefined });
  off = connectFleet(fake.client);
});
afterEach(() => off());

it('takes a predecessor’s place over only for a successor that has none of its own', async () => {
  await fake.reply('fleet.read', read(1, session('heir', { former: [id('old')] }), session('moved', { former: [id('gone')] })));
  expect(fake.pending('fleet.stand'), 'before its own is known').toBe(0);
  await fake.reply('fleet.kept', { stands: [stand('gone', 'a', 1), stand('old', 'a', 2), stand('moved', 'b', 3)], through: 3, written: [] });
  expect(fake.invoked('fleet.stand')).toEqual([{ session: 'heir', stand: { lead: 'a', block: 'p' }, heir: true }]);
  expect(standOf(useFleet.getState(), id('moved'))?.lead).toBe(id('b'));
});

it('forgets a place that was taken away while the machine was not heard', async () => {
  await fake.reply('fleet.kept', { stands: [stand('one', 'a', 1), stand('two', 'a', 2)], through: 2, written: [] });
  fake.event('host.status', {});
  fake.event('fleet.keptChanged', { stand: stand('two', 'b', 4) }); // told while the answer was on its way
  await fake.reply('fleet.kept', { stands: [stand('two', 'a', 2)], through: 3, written: [] });
  expect(standOf(useFleet.getState(), id('one'))).toBeNull();
  expect(standOf(useFleet.getState(), id('two'))?.lead).toBe(id('b'));
});

it('takes away what the person may no longer see before any answer, and refuses one asked before', async () => {
  await fake.reply('fleet.read', read(1, session('one')));
  fake.event('fleet.changed', { revision: 2, reader: false });
  fake.event('fleet.changed', { revision: 3, reader: true });
  expect(useFleet.getState().sessions.get(id('one'))).toMatchObject({ channels: [], words: null });
  await fake.reply('fleet.read', read(2, session('one')));
  expect(useFleet.getState().sessions.get(id('one'))?.words ?? null).toBeNull();
  await fake.reply('fleet.read', read(3, session('one', { channels: [] })));
  expect(useFleet.getState().sessions.get(id('one'))).toMatchObject({ channels: [], words: { charge: 'Ports' } });
});
