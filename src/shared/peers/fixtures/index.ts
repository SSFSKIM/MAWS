// Rows a real sminos printed for Peers' tests (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, M0's last
// paragraph and M1's Constraints): `sminos list --org --json` on a scratch home, scrubbed by ./record.py (no alias,
// machine name, path, owner or text of a real session). `vacant`: how many of `live` are vacant seats, which carry no
// session and are no peer's.
import live from './live.json';

export const RECORDED: { live: readonly unknown[]; vacant: number } = {
  live: live.live,
  vacant: live.live.filter((row) => row.session === null).length,
};
