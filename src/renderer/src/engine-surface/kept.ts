// What a session's mods last drew, kept past the site that showed it and past the engine that drew it (mod client
// repair, U3), so a session read again after its engine was stopped still shows its mods. Bounded as one window: the
// marks on transcript rows go first, oldest first, then the bands and panes. The bands and panes alone are
// also saved to disk, without what the person typed (saved-drawings.ts).
import type { SurfaceViewport } from '@shared/engine/surface';
import type { SiteAnswer } from './registry';
import { drawsEngine, type SurfaceNode } from './tree';

export type PressNode = Extract<SurfaceNode, { type: 'Button' | 'Input' | 'Select' | 'Markdown' }>;

export interface Kept {
  answer: SiteAnswer;
  viewport: SurfaceViewport | undefined; // what the answer was drawn for, so it can be asked again with no site mounted
}

// Characters of JSON, all sessions together: some thirty drawings at the wire's largest, thousands of ordinary ones.
export const KEPT_MAX = 8 * 1024 * 1024;
const ENTRY_COST = 512; // what an entry costs beside its text, so that small ones are bounded too

// An answer that shows something of a mod's: MAWS's own drawing, unchanged, and a failure are nothing to keep.
export const worthKeeping = (answer: SiteAnswer): boolean => answer.hooked && answer.failed === undefined && ((answer.tree !== null && !drawsEngine(answer.tree)) || answer.rewritten);

/** Every element of a drawing a person can act on. A plain walk, so it needs to know no element but by its `press`. */
export function pressNodes(tree: unknown, found: PressNode[] = []): PressNode[] {
  if (Array.isArray(tree)) for (const child of tree) pressNodes(child, found);
  else if (tree !== null && typeof tree === 'object') {
    const node = tree as { press?: unknown; props?: unknown };
    if (node.press !== undefined && node.press !== null && node.props !== undefined) found.push(tree as PressNode);
    for (const [name, value] of Object.entries(tree)) if (name !== 'props' && name !== 'press' && name !== 'hover') pressNodes(value, found);
  }
  return found;
}

export class KeptDrawings {
  private readonly held = new Map<string, Kept & { size: number; row: boolean }>(); // oldest first
  private total = 0;

  constructor(private readonly max = KEPT_MAX) {}

  /** Keeps a drawing under its site's key; answers the keys the bound let go. `row`: a transcript row's, let go first. */
  keep(key: string, kept: Kept, row: boolean): string[] {
    this.forget(key);
    const size = JSON.stringify(kept.answer).length + ENTRY_COST;
    this.held.set(key, { ...kept, size, row });
    this.total += size;
    const gone: string[] = [];
    for (const rows of [true, false]) {
      for (const [oldest, entry] of this.held) {
        if (this.total <= this.max) return gone;
        if (entry.row !== rows) continue;
        this.forget(oldest);
        gone.push(oldest);
      }
    }
    return gone;
  }

  get(key: string): Kept | undefined {
    return this.held.get(key);
  }

  forget(key: string): void {
    this.total -= this.held.get(key)?.size ?? 0;
    this.held.delete(key);
  }

  under(prefix: string): [string, Kept][] {
    return [...this.held].filter(([key]) => key.startsWith(prefix));
  }

  clear(): void {
    this.held.clear();
    this.total = 0;
  }
}
