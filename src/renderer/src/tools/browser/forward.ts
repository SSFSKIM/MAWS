// Whose `localhost` a link or a tab's page is on (P5 O7 M3; RW9 F5, docs/protocol/folder-binding.md, "Pages"): a
// loopback link out of another machine's session names that machine's own loopback (a dev server there), so it opens in the
// in-app browser as a page of that machine, at its own address, and never on this Mac's localhost. Main holds that for
// every load of the tab (src/main/browser/forwarded.ts) and says in the tab why one could not be opened
// (pages/CrashPage.tsx). Here:
//
// - which links open so (`opensThere`), and which name the machine's loopback all the same and open nowhere
//   (`loopbackElsewhere`: another scheme, the rest of 127/8, an IPv4-mapped host);
// - the mark (`whoseLocalhost`): a tab says whose machine its page is on wherever another machine's is possible.
import type { BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import type { ForwardRefusal } from '@shared/browser/forward-refusal';
import { isLoopbackLink, loopbackPort } from '@shared/machine/loopback-link';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { placeOf } from '../../ipc/place';
import { machineName } from '../../stores/org-projects';
import { useMachines } from '../../stores/machines';
import { BROWSER_COPY } from './copy';

/** Whether a link of `machine` is a page on that other machine's own loopback. */
export const opensThere = (machine: MachineRef, url: string): boolean => machine !== ipc.localMachine && loopbackPort(url) !== null;

/** Whether a link of `machine` names that other machine's loopback and is no page of it: it opens nowhere here. */
export const loopbackElsewhere = (machine: MachineRef, url: string): boolean => machine !== ipc.localMachine && loopbackPort(url) === null && isLoopbackLink(url); // the shared rule's never-open-here test

/** The machine a tab opened for the chat means by `localhost`, where main can't tell it from the chat's id: one a chat not started is set to. */
export function chatMachine(appSessionId: AppSessionId): { machine?: MachineRef } {
  const place = placeOf(appSessionId);
  return place.at === 'session' ? {} : { machine: place.machine };
}

/** Whose `localhost` the tab's page is on, where that needs saying: another machine's, with the port, or this Mac's in a chat of another machine (`chat`). */
export function whoseLocalhost(tab: Pick<BrowserTab, 'url' | 'machine'>, chat: MachineRef): { machine: MachineRef; port: number | null } | null {
  if (!isLoopbackLink(tab.url)) return null;
  const machine = tab.machine ?? ipc.localMachine;
  if (machine !== ipc.localMachine) return { machine, port: loopbackPort(tab.url) };
  return chat === ipc.localMachine ? null : { machine, port: null };
}

/** A machine as the browser names it: this Mac by that name, since the page beside it is another machine's. */
export const useNamed = (machine: MachineRef): string => useMachines((s) => (machine === ipc.localMachine ? BROWSER_COPY.thisMac : machineName(s.machines, machine, ipc.localMachine)));

/** Why a port of the machine isn't open here; null: its own words say it. `away`: what is said of its link now, where that isn't up. */
export function refusalWords(why: ForwardRefusal | null, machine: string, away: string | null): string | null {
  const copy = BROWSER_COPY.forwarded;
  switch (why) {
    case 'unreachable':
      return away ?? copy.unavailable(machine);
    case 'grade':
      return copy.notAllowed(machine);
    case 'not-offered':
      return copy.notOffered(machine);
    case 'cancelled':
      return copy.cancelled;
    case 'unasked':
      return copy.unasked;
    case 'unnamed':
      return copy.unnamed;
    case null:
      return null;
  }
}
