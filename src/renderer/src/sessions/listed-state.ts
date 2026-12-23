// What a record's state is read from (P5 O7 M10; docs/tech-debt-tracker.md, "a busy remote session's rank"): its digest,
// or, for another machine's lane B record, its listing. No lane B module emits a digest, so such a record, held while a
// tab here holds its address and kept after (main lets the session go quietly), has none; the listing the sessions
// store holds at its address still says its state (sminos's word, re-issued at each change of it), as it did for the
// listed row the record took the place of. Every reader of a record's state asks here: the glyph (`attention/glyph.ts`),
// the sidebar's working tier, rollups and age, and the Overview card's activity line. The UX wave, U9 (S-05): while the
// window holds the session's live status, its listing carries the turn (../lane-b/live-word.ts), read here first.
import type { ListDigest } from '../overview/derive'; // perf-under-load M7: what of a digest a ranking reads
import type { ListedSession } from '../stores/sessions';

/**
 * The listing's word where it decides a record's state; null where the digest does (a record with one, or with no lane B
 * listing). The UX wave, U9 (S-05, A7): a listing that carries its open tab's live word reads it over sminos's, which
 * trails the session by seconds: `running` is busy; `resting` turns busy and waiting into idle and leaves every other
 * word. A request that waits is read before this by each reader of attention, as before.
 */
export function listedStateOf(digest: ListDigest | null | undefined, listed: ListedSession | undefined): string | null {
  if (digest != null || listed?.lane !== 'B') return null;
  if (listed.live === 'running') return 'busy';
  if (listed.live === 'resting' && (listed.state === 'busy' || listed.state === 'waiting')) return 'idle';
  return listed.state;
}

/** Mid-turn: its digest working or starting, or, with none, its lane B listing `busy`. */
export const isMidTurn = (digest: ListDigest | null | undefined, listed?: ListedSession): boolean =>
  digest?.phase === 'working' || digest?.phase === 'starting' || listedStateOf(digest, listed) === 'busy';

/** At rest itself, with commands or agents of its own that go on: what it left running, or an agent that waits on its own. */
export const isInBackground = (digest: ListDigest | null | undefined): boolean => digest?.phase === 'idle' && digest.background !== undefined;

/** Whether anything of the session's runs: its turn, or what it left in the background. */
export const isWorking = (digest: ListDigest | null | undefined, listed?: ListedSession): boolean => isMidTurn(digest, listed) || isInBackground(digest);
