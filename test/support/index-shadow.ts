// The transcript index's differential suite (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9):
// a follow under the shadow check answers every read from its log and from its index and throws on a difference, so
// driving one over some bytes on some schedule and asking it every answer is the comparison. `walkAnswers` asks them:
// the newest window and every page before it, event ids as cursors (every one that does not derive from its row among
// them), `seek` in its standings, bounded pages, first events, every agent's slice and the seam over several journals.
// Synthetic content only.
import { HISTORY_WINDOW_BUDGET, type WindowBudget } from '../../src/shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, SessionId } from '../../src/shared/graph/ids';
import { HostCommandError } from '../../src/shared/host/runtime';
import type { FileReader } from '../../src/engine-host/fs/chain-follower';
import { Follow, messageOf, UNKNOWN_CURSOR, type FollowOptions, type HistoryPage, type HistoryRequest } from '../../src/engine-host/fs/follow';
import { PageCache } from '../../src/engine-host/fs/page-cache';

// Three window budgets: pages of a few events, of a few turns, and the product's
export const SHADOW_BUDGETS: readonly WindowBudget[] = [{ soft: 1500, hard: 12_000 }, { soft: 24 * 1024, hard: 192 * 1024 }, HISTORY_WINDOW_BUDGET];

export type ShadowFollowOptions = Partial<Omit<FollowOptions, 'reader' | 'sessionId'>> & { sessionId: SessionId };

// The page cache a shadow follow reads through (the transcript index's spec, §5 and §9's M2 share: every case runs with
// the cache at zero and again at its cap); 0, none
let shadowCacheBytes = 0;
export function setShadowCache(bytes: number): void {
  shadowCacheBytes = bytes;
}
/** A page cache at that setting, for a follow a case builds itself; none at zero. */
export function shadowCacheOf(): PageCache | undefined {
  return shadowCacheBytes > 0 ? new PageCache(shadowCacheBytes) : undefined;
}

/** A follow of `reader` with an index under the shadow check that throws: every read compared, a difference thrown. */
export function shadowFollow(reader: FileReader, options: ShadowFollowOptions): Follow {
  return new Follow({ appSessionId: 'app-shadow' as AppSessionId, agent: null, emit: () => true, quiet: true, index: { check: true }, shadow: 'throw', ...(shadowCacheBytes > 0 && { cache: new PageCache(shadowCacheBytes) }), ...options, reader });
}

/** A seeded generator in [0, 1) (mulberry32): the suite's random pieces and sequences, the same on every run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The ids of `follow`'s log that do not derive from the row that delivered them (K-18: `anchor:`, `line:`, `branch:`,
// `rewrite:`, `refold:` and `session:` ids, which name no row, a held ring's events under the held record's uuid, a
// waiting peer's under the record that brought it), and the service's own: those the index keeps by id, not by row
export function underivedIds(follow: Follow): EventId[] {
  const index = follow.transcriptIndex;
  const out = new Set<EventId>();
  follow.log.forEach((event, p) => {
    const row = index?.sourceOf(p) ?? null;
    if (row === null || !event.id.startsWith(row) || !/^(@\d+)?(#\d+)?$/.test(event.id.slice(row.length))) out.add(event.id);
  });
  return [...out];
}

// Up to `most` of `items`, spread evenly
function spread<T>(items: readonly T[], most: number): T[] {
  if (items.length <= most) return [...items];
  return Array.from({ length: most }, (_, i) => items[Math.floor((i * items.length) / most)]!);
}

export interface WalkOptions {
  cursors?: number; // how many event ids to ask as cursors (default 120, spread over the log)
  pages?: number; // how many pages to walk back from each start (default 60)
}

/**
 * Asks `follow` every kind of answer it gives; each is compared inside the follow and a difference throws. Answers the
 * number of reads asked. A cursor the log refuses is refused by the index too (compared as such), and passes here.
 */
export async function walkAnswers(follow: Follow, options: WalkOptions = {}): Promise<number> {
  const pages = options.pages ?? 60;
  let asked = 0;
  const ask = async (request: HistoryRequest): Promise<HistoryPage | null> => {
    asked += 1;
    try {
      return await follow.snapshot(request);
    } catch (error) {
      if (error instanceof HostCommandError && error.message.startsWith(UNKNOWN_CURSOR)) return null;
      throw error;
    }
  };
  // a page and the pages before it, through `earlier`
  const walk = async (request: HistoryRequest): Promise<void> => {
    let page = await ask(request);
    for (let n = 0; page?.earlier !== undefined && n < pages; n++) page = await ask({ ...request, before: page.earlier, limit: null });
  };
  const log = follow.log;
  const ids = [...new Set(log.map((event) => event.id))];
  const messages = [...new Set(log.flatMap((event) => (messageOf(event) === null ? [] : [messageOf(event)!])))];
  const sought = [...spread(messages, 8), 'absent-message-uuid' as MessageUuid];

  await walk({});
  for (const maxBytes of [700, 3000, 60_000]) await walk({ maxBytes });
  for (const seek of sought) {
    await ask({ seek });
    const oldest = log[0]?.id;
    if (oldest !== undefined) await ask({ before: ids[Math.floor(ids.length / 2)] ?? oldest, seek });
  }
  for (const before of new Set([...spread(ids, options.cursors ?? 120), ...underivedIds(follow)])) {
    await ask({ before });
    await ask({ before, maxBytes: 2000 });
  }
  await ask({ before: 'no-such-cursor' as EventId });
  for (const limit of [1, 3, 40, 100_000]) {
    await ask({ limit });
    await ask({ limit, maxBytes: 2500 });
  }
  const agents = new Set<string>();
  for (const event of log) {
    if (event.agentId !== null) agents.add(event.agentId);
    if ('taskId' in event && typeof event.taskId === 'string') agents.add(event.taskId);
  }
  for (const agentId of [...agents, 'no-such-agent']) await ask({ agentId: agentId as AgentId });
  // the seam over journals that begin at a message, at none, and at a message the log does not hold
  const journals: MessageUuid[][] = [[], ['absent-message-uuid' as MessageUuid]];
  for (const message of spread(messages, 6)) journals.push(messages.slice(messages.indexOf(message)));
  for (const journal of journals) {
    asked += 1;
    const seam = await follow.seamCursor(journal);
    if (seam === null) continue;
    await walk({ before: seam });
    await walk({ before: seam, maxBytes: 1200 });
  }
  return asked;
}
