// M1's four observations, kept as a spec (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M1 and M2):
// at `https://site.test`, served from this machine by the rig, Playwright's Chromium has no certificate error, makes and
// uses a discoverable passkey through a virtual authenticator, keeps a `__Host-` cookie and sends it back, and registers
// a service worker. Its first run on Linux is M1's verdict there.
import type { CDPSession } from '@playwright/test';
import { expect, test } from './fixtures';
import { SITE, type OwnAnswer } from './rig';

test.afterEach(({ rig }) => rig.answer(null));

test('the page is at exactly https://site.test, with no certificate error', async ({ page }) => {
  const response = await page.goto(`${SITE}/`);
  expect(response?.status()).toBe(200);
  expect(await response?.securityDetails()).toMatchObject({ subjectName: 'site.test' });
  expect(await page.evaluate(() => ({ origin: location.origin, secure: isSecureContext }))).toEqual({ origin: SITE, secure: true });
});

test('a virtual authenticator makes a resident credential for site.test, and asserts with no credential named, at the site’s origin', async ({ page, context }) => {
  await page.goto(`${SITE}/`);
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = (await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })) as { authenticatorId: string };
  // Through the DevTools protocol, which the page's policy does not govern: the page's own code makes these calls from M3.
  const made = await page.evaluate(async () => {
    const credential = (await navigator.credentials.create({
      publicKey: {
        rp: { id: 'site.test', name: 'Fleet' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'owner', displayName: 'owner' },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      },
    })) as PublicKeyCredential;
    return { type: credential.type, native: credential instanceof PublicKeyCredential };
  });
  expect(made).toEqual({ type: 'public-key', native: true });
  const { credentials } = (await cdp.send('WebAuthn.getCredentials', { authenticatorId })) as { credentials: Array<{ isResidentCredential: boolean; rpId: string }> };
  expect(credentials).toEqual([expect.objectContaining({ isResidentCredential: true, rpId: 'site.test' })]);
  const client = await page.evaluate(async () => {
    const assertion = (await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: 'site.test', userVerification: 'required' } })) as PublicKeyCredential;
    return JSON.parse(new TextDecoder().decode((assertion.response as AuthenticatorAssertionResponse).clientDataJSON)) as { type: string; origin: string };
  });
  expect(client).toMatchObject({ type: 'webauthn.get', origin: SITE });
});

test('a __Host- cookie from the listener is kept, and sent back', async ({ page, rig }) => {
  rig.answer((request): OwnAnswer | null =>
    request.host === 'site.test' && request.path === '/rig/cookie'
      ? { status: 200, headers: { 'set-cookie': '__Host-rig=kept; Path=/; Secure; HttpOnly; SameSite=Strict', 'content-type': 'text/plain' }, body: 'set' }
      : request.host === 'site.test' && request.path === '/rig/back'
        ? { status: 200, headers: { 'content-type': 'text/plain' }, body: 'seen' }
        : null,
  );
  await page.goto(`${SITE}/`);
  expect(await page.evaluate(async () => (await fetch('/rig/cookie')).text())).toBe('set');
  expect(await page.context().cookies(SITE)).toEqual([expect.objectContaining({ name: '__Host-rig', value: 'kept', secure: true, httpOnly: true, path: '/', domain: 'site.test' })]);
  expect(await page.evaluate(async () => (await fetch('/rig/back')).text())).toBe('seen');
  const back = rig.requests.findLast((request) => request.path === '/rig/back');
  expect(back?.headers.cookie).toBe('__Host-rig=kept');
});

test('a service worker registers from the site’s /sw.js', async ({ page }) => {
  await page.goto(`${SITE}/`);
  const active = await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? null;
  });
  expect(active).toBe(`${SITE}/sw.js`);
});
