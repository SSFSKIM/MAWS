// The page at its start (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md): what the site says of itself
// (`/site.json`, the hub it is backed by) and who Access signed in (`/api/me`), then this browser's pairing (M3). The
// sign-in (M4) and the shell of places (M5) follow a paired browser.
import { useEffect, useState } from 'react';
import { GATE } from './session/copy';
import { idbDeviceStore } from './session/device';
import { Gate, Loading, Step } from './session/Gate';
import { HubError, siteHub, type Me } from './session/hub';
import { PairingController } from './session/pairing';
import { createPasskey } from './session/passkey';
import { readSiteInfo } from './site';

type Failure = keyof typeof GATE.failed;
type Boot = { at: 'loading' } | { at: 'failed'; reason: Failure } | { at: 'ready'; controller: PairingController; me: Me };

/** Why the page could not start. */
class BootFailure extends Error {
  constructor(readonly reason: Failure) {
    super(reason);
  }
}

async function boot(): Promise<Extract<Boot, { at: 'ready' }>> {
  const hub = siteHub();
  const [site, me] = await Promise.all([
    readSiteInfo().catch((): never => {
      throw new BootFailure('site');
    }),
    hub.me().catch((error: unknown): never => {
      throw new BootFailure(error instanceof HubError ? error.reason : 'unavailable');
    }),
  ]);
  const controller = new PairingController({ site, me, store: idbDeviceStore(), hub, createPasskey, rpId: location.hostname });
  await controller.load();
  return { at: 'ready', controller, me };
}

export function App() {
  const [state, setState] = useState<Boot>({ at: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    let started: PairingController | null = null;
    boot().then(
      (ready) => {
        started = ready.controller;
        if (live) setState(ready);
        else ready.controller.stop();
      },
      (error: unknown) => {
        if (!live) return;
        setState({ at: 'failed', reason: error instanceof BootFailure ? error.reason : 'unavailable' });
      },
    );
    return () => {
      live = false;
      started?.stop();
    };
  }, [attempt]);

  if (state.at === 'loading') return <Loading />;
  if (state.at === 'failed') {
    const signedOut = state.reason === 'signed-out';
    return (
      <Step id="failed" heading={GATE.failed[state.reason]}>
        <button
          type="button"
          className="flex h-8 items-center justify-center rounded-sm bg-accent font-medium text-bg outline-accent pointer-coarse:h-11 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={() => {
            if (signedOut) location.reload();
            else {
              setState({ at: 'loading' });
              setAttempt((n) => n + 1);
            }
          }}
        >
          {signedOut ? GATE.reload : GATE.retry}
        </button>
      </Step>
    );
  }
  return <Gate controller={state.controller} me={state.me} />;
}
