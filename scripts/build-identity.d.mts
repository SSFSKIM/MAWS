// The types of scripts/build-identity.mjs (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// Interfaces 3), for the TypeScript that imports it: electron.vite.config.ts and `mawsd install` (src/mawsd/release.ts).
export interface BuildIdentity {
  sha: string; // the full commit hash
  committedAt: string; // HEAD's committer time, UTC ISO with milliseconds; orders nothing
  order: number | null; // the first-parent count, on master's first-parent chain only
}

export type Ordered = Pick<BuildIdentity, 'sha' | 'order'>;
export type IdentityComparison = 'same' | 'older' | 'newer' | 'incomparable';

export function buildIdentity(root: string): BuildIdentity | null;
// how `a` stands to `b` ("older": a is older than b)
export function compareIdentity(a: Ordered | null | undefined, b: Ordered | null | undefined): IdentityComparison;
