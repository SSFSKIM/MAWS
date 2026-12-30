// RW10 G13. Each receiver can join or replace a telling independently (a second window can
// already have read farther back). Mint on receipt, not per ask. An in-flight answer belongs
// to that exact object; only placed content can survive a replacement, via samePlaces.
declare const basis: unique symbol;
export type OpeningBasis = {
  readonly [basis]: true;
  readonly appSessionId: string;
  readonly launchId: string;
  readonly build: string | null;
};

export function basisOf(appSessionId: string, { launchId, build }: { launchId: string; build?: string | null }): OpeningBasis {
  return { appSessionId, launchId, build: build ?? null } as OpeningBasis;
}

export function samePlaces(a: OpeningBasis | null, b: OpeningBasis | null): boolean {
  return a !== null && b !== null && a.appSessionId === b.appSessionId && a.launchId === b.launchId && a.build === b.build;
}
