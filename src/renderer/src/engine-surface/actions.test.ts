// What a field and a pick say of where they stand, by which the engine finds them again after a redraw (actions.ts).
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { RENDER_SITE_ONLY, type AskedSite } from '@shared/engine/surface';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { useSessions } from '../stores/sessions';
import { input, select, type Site } from './actions';

const ID = 'app-actions' as AppSessionId;
const press = { plugin: 'p', handle: 4 };
let fake: FakeClient;
const site = (component: AskedSite): Site => ({ appSessionId: ID, component, instanceId: 'row-1', client: fake.client });
const host = (places?: string[]) => useSessions.setState({ engine: new Map([[ID, { ...status(ID), uiSurface: { clientId: 'maws-main', ...(places && { places }) } }]]) });
beforeEach(() => void (fake = fakeClient({ 'session.ui.input': { handled: true, element: null, value: null }, 'session.ui.select': { handled: true, element: null, value: null } })));
afterEach(() => useSessions.setState({ engine: new Map() }));

it('a field and a picker of a placed row name their place to a host that knows it, and to no other', async () => {
  const act = async () => {
    await input(site('Placed'), press, 'reply', 'change', 'a');
    await select(site('Placed'), press, 'pick', 'b');
    return [fake.invoked('session.ui.input').at(-1), fake.invoked('session.ui.select').at(-1)];
  };
  const typed = { appSessionId: ID, ...press, kind: 'change', value: 'a', key: 'reply' };
  const picked = { appSessionId: ID, ...press, value: 'b', key: 'pick' };
  host([...RENDER_SITE_ONLY]);
  expect(await act()).toEqual([{ ...typed, site: 'Placed', instanceId: 'row-1' }, { ...picked, site: 'Placed', instanceId: 'row-1' }]);
  for (const places of [undefined, ['TurnDuration']]) {
    host(places);
    expect(await act()).toEqual([typed, picked]);
  }
});

it('a place the engine takes from no field is not named, and one of the closed set is as before', async () => {
  host([...RENDER_SITE_ONLY]);
  for (const component of ['CommandRow', 'AbovePromptList', 'Pane'] as const) await input(site(component), press, 'reply', 'change', 'a');
  expect(fake.invoked('session.ui.input').map((asked) => Object.keys(asked as object).filter((name) => name === 'site' || name === 'component'))).toEqual([[], [], ['component']]);
});
