// The page at its start (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md): one `FleetController` (fleet.ts)
// over the browser's own transport, stores and passkey, drawn by its state: the gate (pairing, M3, and the sign-in, M4),
// the signed-in page (the shell of places, M5), or the two states that are neither. The router and the service worker
// start with the page, before any sign-in: a notification's tap that reaches the gate is kept for the shell.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { FleetController } from './fleet';
import { GATE } from './session/copy';
import { idbDeviceStore } from './session/device';
import { Gate, Loading, PRIMARY, Step } from './session/Gate';
import { certifyWith, createPasskey } from './session/passkey';
import { browserPushEnv, localPushMarks } from './push/push';
import { AnotherIdentity, NotEnded } from './session/Session';
import { idbSessionStore } from './session/sign-in';
import { PLACE_KINDS } from './shell/places';
import { Router } from './shell/router';
import { Shell } from './shell/Shell';
import { browserTransport } from './store/client';

/** The last reload into Access's sign-in, kept for the tab: a page whose fetches Access redirects reloads once, and one
 * reloaded a moment ago, which Access then served all the same, does not again. */
const RELOADED = 'fleet.reloaded-for-access';

function reloadOnce(): void {
  const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem(RELOADED, String(Date.now()));
  location.reload();
}

/** Registers the service worker at `/sw.js`, the one path the site's policy lets one run from; null where none can be. */
function registerServiceWorker(): Promise<ServiceWorkerRegistration> | null {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return null;
  const registration = navigator.serviceWorker.register('/sw.js', { scope: '/' });
  registration.catch((error: unknown) => console.warn('fleet: registering the service worker', error));
  return registration;
}

function inBrowser(): FleetController {
  return new FleetController({
    transport: browserTransport(),
    sessions: idbSessionStore(),
    devices: idbDeviceStore(),
    createPasskey,
    certifyWith,
    origin: location.origin,
    rpId: location.hostname,
    reload: reloadOnce,
    push: browserPushEnv(registerServiceWorker()),
    pushKinds: PLACE_KINDS,
    pushMarks: localPushMarks(),
  });
}

const inWindow = () => new Router(window, 'serviceWorker' in navigator ? navigator.serviceWorker : null);

export function App() {
  const [fleet] = useState(inBrowser);
  const [router] = useState(inWindow);
  useEffect(() => {
    void fleet.start();
    return () => fleet.stop();
  }, [fleet]);
  useEffect(() => () => router.stop(), [router]);
  const view = useSyncExternalStore(fleet.subscribe, fleet.view);

  switch (view.at) {
    case 'loading':
      return <Loading />;
    case 'failed': {
      const signedOut = view.reason === 'signed-out';
      return (
        <Step id="failed" heading={GATE.failed[view.reason]}>
          <button type="button" className={PRIMARY} onClick={() => (signedOut ? location.reload() : void fleet.start())}>
            {signedOut ? GATE.reload : GATE.retry}
          </button>
        </Step>
      );
    }
    case 'gate':
      return <Gate controller={view.pairing} me={view.me} note={view.pushNote ? GATE.pushNote : null} signIn={{ start: () => void fleet.signIn(), busy: view.signingIn, refusal: view.refusal?.message ?? null }} />;
    case 'not-ended':
      return <NotEnded trying={view.trying} onTry={() => void fleet.endAgain()} />;
    case 'another-identity':
      return <AnotherIdentity email={view.me.member.email} onTry={() => void fleet.start()} />;
    case 'signed-in':
      return <Shell router={router} copy={view.copy} push={view.push} email={view.me.member.email} signingOut={view.signingOut} onSignOut={() => void fleet.signOut()} />;
  }
}
