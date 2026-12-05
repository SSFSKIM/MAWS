// Which peers' own levels are open in the Peers tool (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6, R5):
// per shown session, the targets of the rows whose disclosure a person opened, as the Agents tool keeps its own
// (`../agents/open-agents.ts`). A pinned tab that follows another session reads that session's set. Held for the run:
// nothing is stored.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';

export interface OpenPeers {
  open: ReadonlyMap<AppSessionId, ReadonlySet<AppSessionId>>;
  toggle(appSessionId: AppSessionId, target: AppSessionId): void;
}

export const useOpenPeers = create<OpenPeers>()((set, get) => ({
  open: new Map(),
  toggle(appSessionId, target) {
    const next = new Set(get().open.get(appSessionId));
    if (!next.delete(target)) next.add(target);
    set({ open: new Map(get().open).set(appSessionId, next) });
  },
}));

const NONE: ReadonlySet<AppSessionId> = new Set();
// A session's open rows; one empty set for a session with none, so a selector's answer stays the same object.
export const openPeersOf = (state: Pick<OpenPeers, 'open'>, appSessionId: AppSessionId): ReadonlySet<AppSessionId> => state.open.get(appSessionId) ?? NONE;
