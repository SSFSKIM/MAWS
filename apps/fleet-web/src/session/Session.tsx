// The session's screens that are not the gate (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4), in
// the gate's one centred column: a session the hub could not be reached to end, which the page says and offers to end
// again, never the plain sign-in; a session of another Access identity, which only that identity can end, so the page
// offers Access's own sign-out and a look again, and no ending of its own. The signed-in page is the shell's (src/shell/).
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
