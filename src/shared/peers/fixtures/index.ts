// Rows a real sminos printed for Peers' tests (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, M0's last
// paragraph and M1's Constraints): `sminos list --org --json` from S1's sminos on a scratch machine, scrubbed, as
// ./record.py makes them (its header says what each holds and how the seats are stood in for). `live`: a person's
// session, three it spawned (one into another project) and one a seat of those spawned. `private`: a spawner made
// private after it spawned, and its seat, whose spawner `--org` reads null.
import live from './live.json';
import privateSpawner from './private.json';

export const RECORDED: { sminos: string; live: readonly unknown[]; private: readonly unknown[] } = {
  sminos: live.sminos,
  live: live.rows,
  private: privateSpawner.rows,
};
