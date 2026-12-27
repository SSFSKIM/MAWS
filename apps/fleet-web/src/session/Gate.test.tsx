// @vitest-environment happy-dom
// The gate's Home Screen step (ux-wave's answer 3; docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3):
// in an iPhone's Safari tab the page asks to be added to the Home Screen before it offers pairing, with a way on in the
// browser, and never over a pairing this browser already holds. The other steps are drawn in a browser
// (e2e/pairing.spec.ts), which is no iPhone.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSigningKey } from 'org-protocol';
import { memoryDeviceStore } from './device';
import { Gate } from './Gate';
import type { Me, PairingHub } from './hub';
import { PairingController } from './pairing';

const ME: Me = { org: { id: 'org-fleet', name: 'Fleet org', created: '', key_check: null }, member: { id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', email: 'owner@example.com', role: 'admin', created: '' } };
const hub: PairingHub = { me: async () => ME, orgState: async () => null, postPending: async () => ({ expires: new Date(Date.now() + 600_000).toISOString() }) };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The navigator of an iPhone's Safari tab. */
function inSafariTab() {
  Object.defineProperty(navigator, 'standalone', { value: false, configurable: true });
  vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
}

async function gate(store = memoryDeviceStore()) {
  const controller = new PairingController({ site: { v: 1, hub: 'https://hub.test', frames: 'https://frames.test' }, me: ME, store, hub, createPasskey: async () => ({ credentialId: 'AAAA', publicKey: 'p', rpId: 'site.test' }), rpId: 'site.test', log: () => {} });
  await controller.load();
  render(<Gate controller={controller} me={ME} />);
  return controller;
}

describe('the Home Screen step', () => {
  it('comes before pairing in a Safari tab, and Continue in the browser leads on to it', async () => {
    inSafariTab();
    const controller = await gate();
    expect(screen.getByRole('heading', { name: 'Add Fleet to your Home Screen' })).toBeTruthy();
    expect(screen.queryByLabelText('Pairing code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue in the browser' }));
    expect(screen.getByRole('heading', { name: 'Pair this browser' })).toBeTruthy();
    controller.stop();
  });

  it('is not asked over a pairing this browser holds', async () => {
    inSafariTab();
    const store = memoryDeviceStore();
    const channel = await generateSigningKey(false);
    await store.save(ME.org.id, { deviceId: 'phone', member: ME.member.id, channelKey: channel.privateKey, channelPub: channel.pub, passkey: { credentialId: 'AAAA', publicKey: (await generateSigningKey()).pub, rpId: 'site.test' }, state: { kind: 'pending', expires: new Date(Date.now() + 600_000).toISOString() } });
    const controller = await gate(store);
    await act(async () => {});
    expect(screen.getByRole('heading', { name: 'Compare at your machine' })).toBeTruthy();
    controller.stop();
  });
});
