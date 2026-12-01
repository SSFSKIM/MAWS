// The org as enrolling a machine from outside Settings › Org needs it (the owner's ruling of 2026-12-01: the composer's
// machine menu ends with Add machine…, which opens the Org page's enrollment sheet, settings-tab/org/EnrollSheet.tsx):
// the status (`org.status`, followed by `org.changed`) and the held view (`org.view`, read again at each change, the
// latest read kept), as the Org page reads them (settings-tab/org/OrgSection.tsx). Null while not read; the view is null
// too in no org, in a development org, and while no head is held.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { OrgStatus, OrgView } from '@shared/ipc/schema/org';
import { ipc } from '../ipc/client';
import { ORG } from '../settings-tab/copy';

export interface OrgEnroll {
  status: OrgStatus | null;
  view: OrgView | null;
}

export const useOrgEnroll = create<OrgEnroll>()(() => ({ status: null, view: null }));

/**
 * Why this Mac may not enroll a machine, in the Org page's words; null when it may. Enrolling is an admin's act ("An
 * admin enrolls machines from their Org page.", the page's line for a member) signed by this Mac as a root while signed
 * in (the sheet's "This Mac can't sign: …" otherwise, which a Mac in no org, or whose view is not read, also gets).
 */
export function enrollRefusal({ status, view }: OrgEnroll): string | null {
  if (view !== null && view.members.find((m) => m.you)?.role !== 'admin') return ORG.enrollAdmins;
  return view?.maySign === true && status?.state === 'registered' && status.session === 'signed-in' ? null : ORG.enrollCantSign;
}

export function connectOrgEnroll(client: MawsBridge = ipc): () => void {
  let heard = false; // a status heard before the read's answer is newer than it
  let live = true;
  let asked = 0;
  const readView = () => {
    const at = ++asked;
    void client.invoke('org.view', undefined).then((result) => {
      if (!live || at !== asked) return;
      if (!result.ok) console.warn('[org-enroll] org.view unavailable; Add machine… stays greyed', result.error);
      useOrgEnroll.setState({ view: result.ok ? result.value : null });
    });
  };
  const off = client.on('org.changed', (status) => {
    heard = true;
    useOrgEnroll.setState({ status });
    readView();
  });
  void client.invoke('org.status', undefined).then((result) => {
    if (live && !heard && result.ok) useOrgEnroll.setState({ status: result.value });
  });
  readView();
  return () => {
    live = false;
    off();
  };
}
