// P5 O7 M5c (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "O4's surfaces: leases, the window, delivery on the
// machine", "Consent and the client port"): Send to for another machine's artifact, through the renderer's real client:
// every step goes to the artifact's machine, which exports and sends it with its own connections; what it needs first is
// done there (RW10 G11: through this browser or a terminal; greyed on older machines); a refusal is said in its words, a
// machine that doesn't offer it greys Send to; its receipts are that machine's.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryStatus } from '@shared/ipc/schema/delivery';
import type { MachineRef } from '@shared/machine/ref';
import type { MachineState } from '@shared/ipc/schema/machines';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { recordArtifactMachine, resetArtifactMachines } from '../artifacts/machines';
import { connectRemoteSurfaces, REMOTE_SURFACE_WORDS as W, resetRemoteSurfaces } from '../artifacts/remote-surfaces';
import { ipc } from '../ipc/client';
import { resetExportFormats } from '../library/export';
import type { RendererOptions } from '../terminal/renderer';
import { FakeRenderer } from '../terminal/renderer.fake';
import { useMachines } from '../stores/machines';
import { preloadOf } from '../test-support/preload-of';
import { CONNECT_FAILURE, SEND_TO_COPY as C } from './copy';
import { useSendToAction } from './header';
import { SendToHost } from './SendToSheet';
import { closeSendTo, connectDelivery, latestReceipt, openSendTo, receiptKey, resetDelivery, useDelivery } from './store';
import { accessibleDescription } from '../test-support/accessible-text'; // board ticket 815

vi.mock('../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

const offersConnect = (rights: MachineState['rights'] = ['machine-admin', 'shell']) => {
  const machine = useMachines.getState().machines.get(OTHER_MACHINE)!;
  useMachines.setState({ machines: new Map([[OTHER_MACHINE, { ...machine, owner: true, capabilities: ['rl2.delivery-connect', 'rl2.folder-terminals', 'rl2.executor.pty-host', 'rl2.streams'], rights }]]) });
};

const ART = '00000000-0000-4000-8000-000000000001'; // on OTHER_MACHINE ("mini")
const HERE = '00000000-0000-4000-8000-000000000002'; // this Mac's
const SOURCE = { key: '00000000-0000-4000-8000-0000000000aa', server: 'notion', scope: 'user' as const, transport: 'http' as const, file: '/Users/me/.claude.json' };
const NOTION_READY: DeliveryStatus = { target: 'notion', state: 'ready', connection: 'connected', source: SOURCE };
const receipt = (artifactId: string, target: 'notion' | 'drive', at: number) => ({ artifactId, target, at, name: 'Plan', url: 'https://www.notion.so/Plan-0123456789abcdef0123456789abcdef', format: 'md' as const, revision: 4, destination: { kind: 'default' as const } });
const subject = { artifactId: ART, kind: 'document' as const, title: 'Plan' };

let fake: FakeClient;
const install = (given: Parameters<typeof fakeClient>[0]) => {
  fake = fakeClient({ 'library.exportFormats': { formats: ['md', 'pdf'] }, 'delivery.cancel': { cancelled: true }, ...given });
  window.maws = preloadOf(fake);
};
const openSheet = async (target: 'notion' | 'drive' = 'notion') => {
  render(<SendToHost />);
  act(() => openSendTo(subject, target));
  await waitFor(() => expect(screen.queryByText(C.checking)).toBeNull());
};
const status = () => document.querySelector('[data-send-to-status]')!.textContent;
const elsewhere = () => document.querySelector('[data-send-to-elsewhere]')?.textContent ?? null;
const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
// board ticket 815: an action greyed for the artifact's machine keeps the keyboard, why its description
const greyed = (name: string) => {
  const button = screen.getByRole('button', { name }) as HTMLButtonElement;
  return button.getAttribute('aria-disabled') === 'true' && !button.disabled ? accessibleDescription(button) : null;
};

beforeEach(() => {
  resetDelivery();
  resetExportFormats();
  recordArtifactMachine(ART, OTHER_MACHINE, TEST_MACHINE);
  useMachines.setState({ machines: new Map<MachineRef, MachineState>([[OTHER_MACHINE, { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-02T00:00:00Z', generation: 1 }]]) });
});
afterEach(() => {
  cleanup();
  resetArtifactMachines();
  resetRemoteSurfaces();
  useMachines.setState({ machines: new Map() });
});

describe('Send to for another machine’s artifact', () => {
  it('reads, sends and cancels on the artifact’s machine', async () => {
    install({ 'delivery.status': NOTION_READY, 'delivery.send': { ok: true, receipt: receipt(ART, 'notion', 1) } });
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(screen.getByText(C.sent('Plan'))).toBeTruthy());
    expect(fake.machines('delivery.status')).toEqual([OTHER_MACHINE]);
    expect(fake.machines('delivery.send')).toEqual([OTHER_MACHINE]);
    expect(latestReceipt(useDelivery.getState(), ART, OTHER_MACHINE)).toMatchObject({ artifactId: ART, target: 'notion' });
    expect(latestReceipt(useDelivery.getState(), ART, null)).toBeNull();
    cleanup();

    install({ 'delivery.status': NOTION_READY }); // the send waits
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(fake.pending('delivery.send')).toBe(1));
    act(() => closeSendTo(useDelivery.getState().sheet!.run));
    await waitFor(() => expect(fake.machines('delivery.cancel')).toEqual([OTHER_MACHINE]));
  });

  it('says that nothing was sent where the machine was away, keeps the sheet and takes another press', async () => {
    install({ 'delivery.status': NOTION_READY });
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await act(() => fake.fail('delivery.send', 'Not sent: mini doesn’t answer', 'host_unavailable', { refusal: 'offline' }));
    expect(status()).toContain('Not sent: mini doesn’t answer');
    expect(disabled('Send')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(fake.invoked('delivery.send')).toHaveLength(2);
  });

  it.each(['notion', 'drive'] as const)('connects %s in this browser for mini, reads again, then waits for a Send press', async (target) => {
    offersConnect();
    let ready = false;
    install({ 'delivery.status': (): DeliveryStatus => target === 'notion'
      ? ready ? NOTION_READY : { target, state: 'signIn', source: SOURCE }
      : { target, state: ready ? 'ready' : 'signedOut' } });
    await openSheet(target);
    fireEvent.click(screen.getByRole('button', { name: target === 'drive' ? C.signIn : C.connect }));
    expect(fake.machines('delivery.connect')).toEqual([OTHER_MACHINE]);
    expect(fake.invoked('delivery.connect')).toEqual([{ runId: expect.any(String), target, artifactId: ART, ...(target === 'notion' && { source: SOURCE.key }) }]);
    expect(disabled('Send')).toBe(true);
    ready = true;
    await act(() => fake.reply('delivery.connect', { ok: true }));
    expect(fake.machines('delivery.status')).toEqual([OTHER_MACHINE, OTHER_MACHINE]);
    expect(disabled('Send')).toBe(false);
    expect(fake.invoked('delivery.send')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(fake.machines('delivery.send')).toEqual([OTHER_MACHINE]);
  });

  it.each(['cancelled', 'denied', 'timeout', 'lost'] as const)('ends a %s consent in the sheet, never sends', async (end) => {
    offersConnect();
    install({ 'delivery.status': { target: 'notion', state: 'reconnect', source: SOURCE } });
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: C.reconnect }));
    expect(fake.pending('delivery.connect')).toBe(1);
    if (end === 'cancelled') {
      fireEvent.click(screen.getByRole('button', { name: C.cancel }));
      expect(fake.machines('delivery.cancel')).toEqual([OTHER_MACHINE]);
      expect(fake.invoked('delivery.cancel')).toEqual([{ runId: (fake.invoked('delivery.connect')[0] as { runId: string }).runId }]);
    }
    if (end === 'lost') await act(() => fake.fail('delivery.connect', 'private text', 'host_unavailable', { unknown: 'channel-lost' }));
    else await act(() => fake.reply('delivery.connect', { ok: false, why: end, message: 'private text' }));
    expect(status()).toContain(end === 'lost' ? 'mini' : CONNECT_FAILURE[end]);
    expect(status()).not.toContain('private text');
    expect(disabled('Send')).toBe(true);
    expect(fake.invoked('delivery.send')).toEqual([]);
  });

  it('requires machine-admin, not just a terminal', async () => {
    offersConnect(['shell']);
    install({ 'delivery.status': { target: 'drive', state: 'expired' } });
    await openSheet('drive');
    expect(greyed(C.signInAgain)).toBe(W.needsAdmin('mini'));
    await act(() => useDelivery.getState().sheet!.run.connect());
    expect(fake.invoked('delivery.connect')).toEqual([]);
  });

  it('opens gws setup in a terminal in mini’s home and comes back to the sheet to check it', async () => {
    offersConnect();
    let setup = false;
    install({
      'delivery.status': () => ({ target: 'drive', state: setup ? 'signedOut' : 'needsSetup' }),
      'folder.open': { status: 'open', binding: 'f1.home', id: 'home', path: '/home/j', name: 'j', repository: null, tools: false },
      'pty.spawnIn': { status: 'started', ptyId: 'pty-gws', pid: 1, cwd: '/home/j' },
      'pty.listBefore': { ptys: [] }, 'pty.hostState': { state: 'ready', pid: 1, restarts: 0, revision: 1 }, 'pty.write': undefined, 'pty.kill': undefined,
    });
    await openSheet('drive');
    fireEvent.click(screen.getByRole('button', { name: C.setupInTerminal }));
    await waitFor(() => expect(fake.machines('pty.spawnIn')).toEqual([OTHER_MACHINE]));
    expect(fake.machines('folder.open')).toEqual([OTHER_MACHINE]);
    expect(fake.invoked('pty.spawn')).toEqual([]);
    expect(document.querySelector('[data-setup-terminal]')).toBeTruthy();
    await waitFor(() => expect(fake.invoked('pty.write')).toContainEqual(expect.objectContaining({ data: 'gws auth setup' })), { timeout: 6_000 });
    setup = true;
    fireEvent.click(screen.getByRole('button', { name: C.checkAgain }));
    await waitFor(() => expect(screen.getByRole('button', { name: C.signIn })).toBeTruthy());
    expect(fake.invoked('delivery.send')).toEqual([]);
    expect(fake.invoked('pty.kill')).toHaveLength(1);
  }, 10_000);

  it('greys what is done first on the machine, with “Connect <service> on <machine>”, and asks nothing of it', async () => {
    install({ 'delivery.status': (input: { target: string }): DeliveryStatus => (input.target === 'notion' ? { target: 'notion', state: 'signIn', source: SOURCE } : { target: 'drive', state: 'signedOut' }) });
    await openSheet();
    expect(greyed(C.connect)).toBe(W.connectOn('Notion', 'mini'));
    expect(elsewhere()).toBe(W.connectOn('Notion', 'mini'));
    await act(() => useDelivery.getState().sheet!.run.connect()); // reached anyway: the run asks nothing
    expect(fake.invoked('delivery.connect')).toEqual([]);
    fireEvent.click(screen.getByRole('radio', { name: 'Google Drive' }));
    await waitFor(() => expect(elsewhere()).toBe('Connect Drive on mini'));
    expect(greyed(C.signIn)).toBe('Connect Drive on mini');
    cleanup();

    install({ 'delivery.status': { target: 'drive', state: 'absent' } });
    await openSheet('drive');
    expect(greyed(C.installInTerminal)).toBe('Connect Drive on mini');
    expect(elsewhere()).toBe('Connect Drive on mini');
  });

  it('says a machine that doesn’t offer it, and greys the header’s Send to from then on', async () => {
    const stop = connectRemoteSurfaces(ipc);
    install({});
    const header = renderHook(() => useSendToAction(subject));
    expect(header.result.current?.disabled).toBeUndefined();
    render(<SendToHost />);
    act(() => openSendTo(subject));
    await waitFor(() => expect(fake.pending('delivery.status')).toBe(1));
    await act(() => fake.fail('delivery.status', 'delivery.status: refused not-offered by machine mini', 'internal', { refusal: 'not-offered' }));
    expect(status()).toBe(W.notOffered('mini'));
    expect(disabled('Send')).toBe(true);
    header.rerender();
    expect(header.result.current?.disabled).toBe(true);
    stop();
  });
});

describe('receipts, by machine', () => {
  it('reads another machine’s at each opening of its feed, keeps one heard meanwhile, and shows each only for its machine', async () => {
    install({});
    const stop = connectDelivery(ipc);
    await fake.reply('delivery.receipts', { receipts: [] }); // this Mac's
    expect(fake.machines('delivery.receipts')).toEqual([TEST_MACHINE]);

    act(() => fake.event('artifacts.resync', {}, OTHER_MACHINE));
    expect(fake.machines('delivery.receipts')).toEqual([TEST_MACHINE, OTHER_MACHINE]);
    act(() => fake.event('delivery.receipt', receipt(ART, 'notion', 20), OTHER_MACHINE)); // while the read is out
    await act(() => fake.reply('delivery.receipts', { receipts: [receipt(ART, 'drive', 10), receipt(HERE, 'notion', 5)] }));
    const state = useDelivery.getState();
    expect(Object.keys(state.receipts).sort()).toEqual([receiptKey(ART, 'drive', OTHER_MACHINE), receiptKey(ART, 'notion', OTHER_MACHINE), receiptKey(HERE, 'notion', OTHER_MACHINE)].sort());
    expect(latestReceipt(state, ART, OTHER_MACHINE)).toMatchObject({ target: 'notion', at: 20 });
    expect(latestReceipt(state, HERE, null)).toBeNull(); // another machine naming this Mac's artifact says nothing of it

    act(() => fake.event('delivery.receipt', receipt(HERE, 'drive', 30)));
    expect(latestReceipt(useDelivery.getState(), HERE, null)).toMatchObject({ target: 'drive', at: 30 });

    // the next opening's answer stands in place of what was kept of that machine
    act(() => fake.event('artifacts.resync', {}, OTHER_MACHINE));
    await act(() => fake.reply('delivery.receipts', { receipts: [] }));
    expect(latestReceipt(useDelivery.getState(), ART, OTHER_MACHINE)).toBeNull();
    expect(latestReceipt(useDelivery.getState(), HERE, null)).toMatchObject({ at: 30 });
    stop();
  });
});
