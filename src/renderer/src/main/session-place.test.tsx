// Where a session sits, as the "+" menu, a guest's header and the recent sessions name it: the project the sidebar files
// it under, never the group a project nobody added falls into.
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { project, record } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { useSessionPlace } from './session-place';

const FOUND = at('p-found' as ProjectId);
const [filed, loose] = ['s-filed', 's-loose'].map((id) => at(id as AppSessionId)) as [AppSessionId, AppSessionId];
const away = addressOf(OTHER_MACHINE, 's-away' as AppSessionId);
beforeEach(() => {
  resetShellStores();
  useSessions.setState({
    projects: new Map([[FOUND, project(FOUND, 0, { name: 'designer', directory: '/code/designer', discovered: true })]]),
    records: new Map([
      [filed, record(filed, { projectId: FOUND, directory: '/code/designer' })],
      [loose, record(loose, { projectId: null, directory: '/code/old-notes' })],
      [away, record(away, { projectId: null })],
    ]),
  });
  useMachines.setState({ loaded: new Set([TEST_MACHINE, OTHER_MACHINE]) });
});
afterEach(cleanup);

const place = (id: AppSessionId) => renderHook(() => useSessionPlace(id)).result.current;

it('names a session by the project the sidebar files it under, one nobody added included', () => {
  expect(place(filed)).toBe('designer');
  expect(place(loose)).toBe('old-notes'); // no project: the folder it worked in
});

it('names another machine’s session in no project by its machine alone', () => {
  expect(place(away)).toMatch(/^@/);
});

it('says nothing before this Mac has answered', () => {
  useMachines.setState({ loaded: new Set() });
  expect(place(filed)).toBeNull();
});
