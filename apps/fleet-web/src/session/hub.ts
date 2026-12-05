// The hub's older routes the page reads before any session exists (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-
// fleet-web.md, the site's forwarding list): who Access signed in, the org's state for reading, the pending device. Each
// is asked of the site's own origin, which hands it to the hub's Worker.
//
// Every request is asked with `redirect: 'manual'`: once Access's session ends it answers with a redirect to its
// sign-in on another origin, which comes back as an `opaqueredirect` (lifted from apps/desk-web/src/hub/access.ts's
// `admissionOf`) and is read as signed out.
import { ORG_STATE_PATH, PENDING_DEVICES_PATH, type MemberRecord, type OrgRecord, type OrgStateView, type PendingDevice, type PendingDeviceRequest } from 'desk-hub/protocol';
import { isSignedOrgState, type OrgState } from 'org-protocol';

/** Who Access signed in, as the hub holds them (`GET /api/me`). */
export type Me = { org: OrgRecord; member: MemberRecord };

/** Why the hub gave no answer to use: Access's sign-in lapsed, it holds no such member, it was not reached, or it refused. */
export class HubError extends Error {
  constructor(
    readonly reason: 'signed-out' | 'not-a-member' | 'unavailable' | 'refused',
    message: string,
    /** The hub's own `error`, where it refused. */
    readonly error?: string,
  ) {
    super(message);
  }
}

export interface PairingHub {
  me(): Promise<Me>;
  /** The head's state the hub serves; null before the org is rooted. */
  orgState(): Promise<OrgState | null>;
  /** Posts the pending device; answers when its entry expires. */
  postPending(request: PendingDeviceRequest): Promise<{ expires: string }>;
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

async function ask(fetcher: Fetcher, path: string, init: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(path, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', ...init });
  } catch {
    throw new HubError('unavailable', `${path}: the site did not answer`);
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400) || response.status === 401) throw new HubError('signed-out', `${path}: Access's sign-in has ended`);
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (response.ok) return body;
  const error = typeof body?.error === 'string' ? body.error : undefined;
  if (response.status === 403) throw error === 'not-a-member' ? new HubError('not-a-member', `${path}: the hub holds no such member`, error) : new HubError('signed-out', `${path}: Access refused the request`, error);
  if (response.status >= 500) throw new HubError('unavailable', `${path}: ${response.status}`, error);
  throw new HubError('refused', `${path}: ${response.status}${error === undefined ? '' : ` ${error}`}`, error);
}

export function siteHub(fetcher: Fetcher = (input, init) => fetch(input, init)): PairingHub {
  return {
    async me() {
      const me = (await ask(fetcher, '/api/me')) as Partial<Me> | null;
      if (typeof me?.org?.id !== 'string' || typeof me.member?.id !== 'string' || typeof me.member.email !== 'string') throw new HubError('unavailable', '/api/me: not who is signed in');
      return me as Me;
    },
    async orgState() {
      const view = (await ask(fetcher, ORG_STATE_PATH)) as Partial<OrgStateView> | null;
      if (view?.head === null) return null;
      if (!isSignedOrgState(view?.head)) throw new HubError('unavailable', `${ORG_STATE_PATH}: not an org state`);
      return view.head.state;
    },
    async postPending(request) {
      const answer = (await ask(fetcher, PENDING_DEVICES_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) })) as { pending?: Partial<PendingDevice> } | null;
      const expires = answer?.pending?.expires;
      if (typeof expires !== 'string') throw new HubError('unavailable', `${PENDING_DEVICES_PATH}: no expiry in the answer`);
      return { expires };
    },
  };
}
