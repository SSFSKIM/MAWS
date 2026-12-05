// The sminos Peers reads (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5, M1's Decisions): the version S1's
// first pull request releases, below which `sminos list --org` gives a local row's spawner unredacted, so the listing is
// not read at all. 1.81.0 and 1.82.0 went to other changes on sminos's main, so S1 releases 1.83.0. The fixtures beside
// src/shared/peers/ were recorded from S1's branch while it still called itself 1.81.0; they record what it printed.
export const PEERS_SMINOS_FLOOR = '1.83.0';

const parts = (version: string): number[] | null => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version.trim());
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
};

/** Whether `version` is `floor` or newer, by major, minor and patch; a version that does not read is not. */
export function atLeast(version: string, floor: string): boolean {
  const have = parts(version);
  const need = parts(floor);
  if (have === null || need === null) return false;
  for (let i = 0; i < 3; i += 1) if (have[i] !== need[i]) return have[i]! > need[i]!;
  return true;
}
