// The session's screens that are not the gate (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4), in
// the gate's one centred column: a session the hub could not be reached to end, which the page says and offers to end
// again, never the plain sign-in; a session of another Access identity, which only that identity can end, so the page
// offers Access's own sign-out and a look again, and no ending of its own; and the signed-in page, which until the shell
// (M5) says who is signed in and names the machines the copy holds.
import { useSyncExternalStore } from 'react';
import type { LiveCopy } from '../store/copy';
import { ACCESS_SIGN_OUT, GATE, SESSION } from './copy';
import { PRIMARY, QUIET, Step } from './Gate';

export function NotEnded({ trying, onTry }: { trying: boolean; onTry(): void }) {
  return (
    <Step id="not-ended" heading={SESSION.notEnded.heading}>
      <p className="-mt-2 text-fg-muted">{SESSION.notEnded.what}</p>
      <button type="button" className={PRIMARY} disabled={trying} onClick={onTry}>
        {trying ? SESSION.notEnded.trying : GATE.retry}
      </button>
    </Step>
  );
}

export function AnotherIdentity({ email, onTry }: { email: string; onTry(): void }) {
  return (
    <Step
      id="another-identity"
      heading={SESSION.anotherIdentity.heading}
      below={
        <button type="button" className={QUIET} onClick={onTry}>
          {GATE.retry}
        </button>
      }
    >
      <p className="-mt-2 text-fg-muted">{SESSION.anotherIdentity.what(email)}</p>
      <p className="m-0">{SESSION.anotherIdentity.how}</p>
      <a href={ACCESS_SIGN_OUT} className={PRIMARY}>
        {SESSION.anotherIdentity.signOut}
      </a>
    </Step>
  );
}

export function SignedIn({ email, copy, signingOut, onSignOut }: { email: string; copy: LiveCopy; signingOut: boolean; onSignOut(): void }) {
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  return (
    <Step
      id="signed-in"
      heading={SESSION.signedIn.heading}
      below={
        <button type="button" className={QUIET} disabled={signingOut} onClick={onSignOut}>
          {signingOut ? SESSION.signedIn.signingOut : SESSION.signedIn.signOut}
        </button>
      }
    >
      <p className="-mt-2 text-fg-muted">{SESSION.signedIn.who(email)}</p>
      {machines.length === 0 ? (
        <p className="m-0 text-fg-muted">{SESSION.signedIn.none}</p>
      ) : (
        <ul data-testid="machines" className="m-0 flex list-none flex-col gap-1.5 p-0">
          {machines.map((m) => (
            <li key={m.ref}>{m.name}</li>
          ))}
        </ul>
      )}
    </Step>
  );
}
