// The `sessionId ↔ appSessionId` pairs main's index allocated (C4 execution document, Terms "Binding"): the host
// discovers sessions by their engine id and stamps the app id on every renderer-facing payload once main has bound it
// (`fs.scan { known }` at startup, `fs.bind` afterwards). One pair per id on either side.
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §4): what a binding carries beyond the pair,
// the chain, is kept by app id apart from the pair, so rebinding a pair leaves it as it was; each bind that carries a
// binding's whole word sets it (`setChain`), and an unbind drops it.
import type { AppSessionId, SessionId } from '@shared/graph/ids';

// `runsAs`: the record's engine session while its described transcript is another's (between a continuation and the
// successor's first write); `earlier`: the chain's superseded ids, oldest first, the bound id left out.
export interface Chain {
  runsAs: SessionId | null;
  earlier: readonly SessionId[];
}

const NO_CHAIN: Chain = { runsAs: null, earlier: [] };

export class Bindings {
  private readonly bySession = new Map<SessionId, AppSessionId>();
  private readonly byApp = new Map<AppSessionId, SessionId>();
  private readonly chains = new Map<AppSessionId, Chain>();

  bind(sessionId: SessionId, appSessionId: AppSessionId): void {
    const previousApp = this.bySession.get(sessionId);
    if (previousApp !== undefined) this.byApp.delete(previousApp);
    const previousSession = this.byApp.get(appSessionId);
    if (previousSession !== undefined) this.bySession.delete(previousSession);
    this.bySession.set(sessionId, appSessionId);
    this.byApp.set(appSessionId, sessionId);
  }

  // `fs.unbind` (C10's ask, M4): drops the app id's pair and answers the engine id it was paired with; null when unbound.
  unbind(appSessionId: AppSessionId): SessionId | null {
    const sessionId = this.byApp.get(appSessionId);
    if (sessionId === undefined) return null;
    this.byApp.delete(appSessionId);
    this.bySession.delete(sessionId);
    this.chains.delete(appSessionId);
    return sessionId;
  }

  // Sets the app id's chain from a binding's word (`runsAs`, `earlier`; absent, none); answers whether it changed.
  setChain(appSessionId: AppSessionId, word: { runsAs?: SessionId | null; earlier?: readonly SessionId[] | null }): boolean {
    const bound = this.byApp.get(appSessionId);
    const runsAs = word.runsAs != null && word.runsAs !== bound ? word.runsAs : null;
    const earlier = [...new Set(word.earlier ?? [])].filter((id) => id !== bound);
    const previous = this.chainOf(appSessionId);
    if (previous.runsAs === runsAs && previous.earlier.length === earlier.length && previous.earlier.every((id, i) => id === earlier[i])) return false;
    if (runsAs === null && earlier.length === 0) this.chains.delete(appSessionId);
    else this.chains.set(appSessionId, { runsAs, earlier });
    return true;
  }

  chainOf(appSessionId: AppSessionId): Chain {
    return this.chains.get(appSessionId) ?? NO_CHAIN;
  }

  // The bound engine ids whose chain names `sessionId` as an earlier one.
  laterOf(sessionId: SessionId): SessionId[] {
    const later: SessionId[] = [];
    for (const [appSessionId, chain] of this.chains) {
      const bound = this.byApp.get(appSessionId);
      if (bound !== undefined && chain.earlier.includes(sessionId)) later.push(bound);
    }
    return later;
  }

  appIdOf(sessionId: SessionId): AppSessionId | null {
    return this.bySession.get(sessionId) ?? null;
  }

  sessionIdOf(appSessionId: AppSessionId): SessionId | null {
    return this.byApp.get(appSessionId) ?? null;
  }

  get size(): number {
    return this.bySession.size;
  }
}
