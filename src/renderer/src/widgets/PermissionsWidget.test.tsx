import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend, fixtureLine, RESPONSES, WidgetBackendError, type WidgetBackend } from '../../../../test/support/widget-backend';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { PermissionsWidget } from './PermissionsWidget';
import { engineReadKey } from './read';

const ROOT = join(__dirname, '../../../..');
const RECORDED_GRANT = 'Bash(' + 'git log --oneline)'; // pass2/grant-askrule-start seq 65's session grant
// P5 O6 M2: the backend is main (bare ids); the page holds the address
const BARE = 'app-7412a115' as AppSessionId;
const ID = at(BARE);
const lifted = (status: EngineSessionStatus): EngineSessionStatus => ({ ...status, appSessionId: at(status.appSessionId) });
let backend: WidgetBackend;

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json')).engine });
  window.maws = backend.bridge();
});
afterEach(() => {
  cleanup();
  useSessions.setState({ engine: new Map() });
  delete (window as { maws?: unknown }).maws;
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PermissionsWidget appSessionId={ID} args="" close={() => {}} />
    </QueryClientProvider>,
  );

describe('permissions widget shows effective mode and rules with sources', () => {
  // C11 M6, live: a rules read cached before an approval card's session grant (fresh, so a mount does not refetch it)
  // listed no grant while the status already counted one; the list is read again when the status names more grants.
  it('reads the rules again when the status counts a session grant the cached list lacks', async () => {
    useSessions.setState({ engine: new Map([[ID, { ...lifted(backend.status(BARE)), grants: [RECORDED_GRANT] }]]) });
    const recorded = fixtureLine(ROOT, RESPONSES.list_permission_rules) as { state: { rules: { source: string }[] } };
    const before = { ...recorded, state: { ...recorded.state, rules: recorded.state.rules.filter((r) => r.source !== 'session') } };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(engineReadKey('session.listPermissionRules', { appSessionId: ID }), before);
    render(
      <QueryClientProvider client={client}>
        <PermissionsWidget appSessionId={ID} args="" close={() => {}} />
      </QueryClientProvider>,
    );
    const allow = await screen.findByRole('list', { name: 'Allow rules' });
    expect(within(allow).getByRole('listitem').textContent).toContain('session');
  });
});

describe('permissions widget: the mode segment (C7’s mode menu) over session.setPermissionMode', () => {
  const follow = () => ipc.on('session.status', (event) => useSessions.getState().applyStatus(event, TEST_MACHINE)); // C3's status events, as the shell applies them
  const checked = () => screen.getByRole('menuitemradio', { checked: true }).textContent ?? '';
  const choose = (mode: string) => fireEvent.click(screen.getAllByRole('menuitemradio').find((item) => item.textContent?.startsWith(mode))!);

  it("a refusal (seq 156, as C3 maps it) shows the code in words and never moves the segment", async () => {
    useSessions.setState({ engine: new Map([[ID, { ...lifted(backend.status(BARE)), model: { requested: 'haiku', resolved: 'claude-haiku-4-5-20251001' }, permissionMode: { requested: 'default', effective: 'default', refusal: null } }]]) });
    // the backend holds the same session: haiku, default
    backend.emitStatus(BARE, { model: { requested: 'haiku', resolved: 'claude-haiku-4-5-20251001' }, permissionMode: { requested: 'default', effective: 'default', refusal: null } });
    const off = follow();
    mount();
    await screen.findByRole('menu', { name: 'Permission mode' });
    choose('Auto');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This model does not support auto mode'));
    expect(checked()).toMatch(/^Manual/);
    expect(backend.calls.find((c) => c.subtype === 'set_permission_mode')?.input).toEqual({ appSessionId: BARE, mode: 'auto' });
    off();
  });

  it('keeps the segment when the rules read fails: the mode is the status, not the read', async () => {
    useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
    backend.script('session.listPermissionRules', () => {
      throw new WidgetBackendError({ code: 'internal', message: 'list_permission_rules refused' });
    });
    mount();
    await screen.findByText('list_permission_rules refused');
    expect(screen.getByRole('menu', { name: 'Permission mode' })).toBeTruthy();
    expect(checked()).toMatch(/^Auto/);
  });
});
