// Mod client repair, U4: the rows a session's mods placed, as the window holds them (placed.ts): the engine's roster, read
// once at the attach and replaced by each push, the rows kept through a rest, and what takes them away.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlacedRow } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { useSessions } from '../stores/sessions';
import { connectPlacedRows, usePlaced } from './placed';

const ID = 'app-placed' as AppSessionId;
const row = (id: string, requestId = `r-${id}`, afterUuid: string | null = 'u1'): PlacedRow => ({ plugin: 'p', id, requestId, afterUuid });
const attach = (on: boolean) => useSessions.setState({ engine: new Map([[ID, { ...status(ID), ...(on && { uiSurface: { clientId: 'maws-main' } }) }]]) });
const held = () => {
  const here = usePlaced.getState().get(ID);
  return here === undefined ? [] : [...here.past, ...here.now].map((placed) => placed.requestId);
};
let fake: FakeClient;
let disconnect: () => void;
const push = (rows: PlacedRow[]) => fake.event('session.ui.placed', { appSessionId: ID, rows });

beforeEach(() => {
  usePlaced.setState(new Map(), true);
  useSessions.setState({ engine: new Map() });
  fake = fakeClient();
  disconnect = connectPlacedRows(fake.client);
});
afterEach(() => disconnect());

describe('the rows mods placed', () => {
  it('are read when the session attaches, unless a push said more meanwhile', async () => {
    attach(true);
    await fake.reply('session.ui.held', { placed: [row('a')], notifications: [] });
    expect(held()).toEqual(['r-a']);
    attach(false);
    attach(true);
    push([row('b')]);
    await fake.reply('session.ui.held', { placed: [], notifications: [] });
    expect(held()).toEqual(['r-a', 'r-b']);
  });

  it('follow each push, one a compaction lists twice drawn once', () => {
    attach(true);
    push([row('a'), row('b'), row('a')]);
    expect(held()).toEqual(['r-a', 'r-b']);
    push([row('b')]);
    expect(held()).toEqual(['r-b']);
    push([]);
    expect(held()).toEqual([]);
  });

  it('stay through a rest, each until the next engine’s mods place it again', () => {
    attach(true);
    push([row('a'), row('b')]);
    attach(false);
    expect(held()).toEqual(['r-a', 'r-b']);
    attach(true);
    push([row('a', 'r-a2')]);
    expect(held()).toEqual(['r-b', 'r-a2']);
  });

  it('go when the session is removed', () => {
    attach(true);
    push([row('a')]);
    fake.event('session.removed', { appSessionId: ID });
    expect(held()).toEqual([]);
  });
});
