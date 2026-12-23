// The transcript index's oracle (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, B-14): today's whole-log
// follow, which holds every event it delivered and answers and sends from that log with no index. After Stage 2 it lives
// here as the reference the index is compared with, and no production module imports it (oracle-follow.test.ts). A
// service's `oracle` option takes it (the bench's index-off arm, a test's reference service).
import { Follow, QuietFollow, type FollowOptions } from '../../src/engine-host/fs/follow';

/** A follow that holds a log and no index: as before the index (B-14's oracle), under its class (`QuietFollow` when quiet). */
export function oracleFollow(options: FollowOptions): Follow {
  const rest: FollowOptions = { ...options, index: false };
  delete rest.shadow;
  delete rest.cache;
  delete rest.onIndexLost;
  return rest.quiet ? new QuietFollow(rest) : new Follow(rest);
}
