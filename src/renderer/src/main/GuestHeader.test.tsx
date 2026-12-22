// Another session's conversation in this one's space (session tabs, 2026-12-22, Binding 4): the line above it names the
// session and its project and leads to its own space; the space's own chat has none.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fillStores, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { resetPanelStores } from '../test-support/panel';
import { useLayout } from '../stores/layout';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { useMachines } from '../stores/machines';
import { MainArea } from './MainArea';

const nine = scenarioFile('nine-sessions');
const idOf = (title: string) => at(nine.sessions.find((session) => session.title.text === title)!.appId);

beforeEach(() => {
  resetPanelStores();
  resetShellStores();
  fillStores(nine);
  useMachines.setState({ loaded: new Set([TEST_MACHINE]) });
});
afterEach(cleanup);

describe('a guest’s header', () => {
  const header = () => document.querySelector<HTMLElement>('[data-guest-header]');

  it('names the session and its project, and "Go to session" shows its own space, where the chat has no header', async () => {
    const own = idOf('Charter + research');
    const guest = idOf('Quota reset recovery');
    useLayout.getState().openSession(own);
    render(<MainArea />);
    expect(header()).toBeNull();
    cleanup();
    useLayout.getState().openSession(guest, { here: true });
    render(<MainArea />);
    expect(header()!.dataset.guestHeader).toBe(guest);
    expect(within(header()!).getByText('Quota reset recovery')).toBeTruthy();
    expect(within(header()!).getByText('codex_somersault')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Go to session' }));
    expect(useLayout.getState().shown).toBe(guest);
    expect(header()).toBeNull();
  });
});
