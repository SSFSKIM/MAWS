// What a session's transcript last said of itself: its model and effort, the engine's version, its permission mode, the
// tokens in its context and the running cost. A session a terminal runs has no journal of MAWS's, so with no bridge to ask
// this is all this machine knows of it. The transcript's end is read backwards (scan-back.ts), for at most `bound` bytes,
// until every fact is found; a file that only grew since the last read is read from where that one ended, and one that did
// not change is not read at all, so a session on screen costs one bounded read per change of its file.
//
// The context is the last request's, as the engine counts it (its input, cached and not, and its output), and belongs to
// the model that request asked for. A compaction after it leaves none: the boundary's own `postTokens` counts the messages
// alone, not the prompt and tools beside them, so nothing is said until the next request.
import { open as openFile, type FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';
import { TRANSCRIPT_LAUNCH, type Fact, type ObservedFacts } from '@shared/engine/observed-facts';
import { EffortSchema, type Effort } from '@shared/engine/launch-spec';
import { PermissionModeSchema, type PermissionMode } from '@shared/graph/enums';
import type { OpenFile } from '@shared/fs/read-tail';
import { bareModel } from '@shared/sessions/model-label';
import type { ContextWindow } from '../../engine-host/context-window';
import { scanBack } from './scan-back';

export const TRANSCRIPT_FACTS_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const KEPT = 64; // transcripts whose last answer is held

type At<T> = { value: T; at: string };
export interface TranscriptFacts {
  model: At<string> | null;
  effort: At<Effort> | null;
  version: At<string> | null;
  mode: At<PermissionMode> | null;
  context: At<{ tokens: number | null; model: string }> | null; // `tokens` null: compacted since the last request, at `at`
  costUsd: number | null; // the last total the engine recorded (`cost-state`, which carries no time)
}
const NONE: TranscriptFacts = { model: null, effort: null, version: null, mode: null, context: null, costUsd: null };

type Row = Record<string, unknown>;
const isRecord = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

// The model a request asked for, whose `[1m]` tag its answer leaves off; the answer's own where another Claude model
// answered (a fallback).
const plain = (id: string): string => bareModel(id).replace(/-\d{8}$/, '');
function modelOf(row: Row, answered: string): string {
  const { requestedModel: asked } = row;
  if (typeof asked !== 'string' || asked === '') return answered;
  return asked.startsWith('claude-') && answered.startsWith('claude-') && plain(asked) !== plain(answered) ? answered : asked;
}

// Folds the rows newest first: a fact once found is never replaced by an older one.
class Folder {
  readonly facts: TranscriptFacts = { ...NONE };
  private mode: PermissionMode | null = null; // a `permission-mode` row carries no time: the row written before it gives one

  constructor(private readonly sessionId: string) {}

  get done(): boolean {
    return Object.values(this.facts).every((fact) => fact !== null);
  }

  line(text: string): void {
    let row: unknown;
    try {
      row = JSON.parse(text);
    } catch {
      return; // a torn last line
    }
    if (!isRecord(row)) return;
    const { facts } = this;
    if (row.type === 'cost-state') {
      if (row.sessionId === this.sessionId && typeof row.totalCostUSD === 'number' && Number.isFinite(row.totalCostUSD) && row.totalCostUSD >= 0) facts.costUsd ??= row.totalCostUSD;
      return;
    }
    if (row.type === 'permission-mode') {
      this.mode ??= PermissionModeSchema.safeParse(row.permissionMode).data ?? null;
      return;
    }
    if (typeof row.timestamp !== 'string' || row.isSidechain === true) return;
    const at = row.timestamp;
    if (this.mode !== null) facts.mode ??= { value: this.mode, at };
    if (typeof row.version === 'string') facts.version ??= { value: row.version, at };
    if (row.type === 'system' && row.subtype === 'compact_boundary') facts.context ??= { value: { tokens: null, model: '' }, at };
    if (row.type !== 'assistant' || !isRecord(row.message)) return;
    const { model: answered, usage } = row.message;
    if (typeof answered !== 'string' || answered === '<synthetic>') return; // the engine's own words, no request's
    const model = modelOf(row, answered);
    facts.model ??= { value: model, at };
    const effort = EffortSchema.safeParse(row.effort).data;
    if (effort !== undefined) facts.effort ??= { value: effort, at };
    if (!isRecord(usage)) return;
    const tokens = count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens) + count(usage.output_tokens);
    if (tokens > 0) facts.context ??= { value: { tokens, model }, at };
  }
}

type Read = { ino: number; size: number; mtimeMs: number; end: number; facts: TranscriptFacts }; // `end`: past the last whole line read

export class TranscriptFactsReader {
  private readonly held = new Map<string, Read>();
  private readonly reading = new Map<string, Promise<TranscriptFacts | null>>();

  constructor(private readonly options: { open?: OpenFile; bound?: number; chunk?: number } = {}) {}

  /** Null where there is no such file. */
  read(path: string): Promise<TranscriptFacts | null> {
    const under = this.reading.get(path);
    if (under !== undefined) return under;
    const read = this.fresh(path).finally(() => this.reading.delete(path));
    this.reading.set(path, read);
    return read;
  }

  private async fresh(path: string): Promise<TranscriptFacts | null> {
    const { open = openFile, bound = TRANSCRIPT_FACTS_BYTES, chunk = CHUNK_BYTES } = this.options;
    let handle: FileHandle;
    try {
      handle = await open(path, 'r');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      const { ino, size, mtimeMs } = await handle.stat();
      const kept = this.held.get(path);
      const before = kept !== undefined && kept.ino === ino && kept.size <= size ? kept : null; // else another file: read afresh
      if (before !== null && before.size === size && before.mtimeMs === mtimeMs) return before.facts;
      const floor = Math.max(before?.end ?? 0, size - bound);
      const folder = new Folder(basename(path, '.jsonl'));
      let end = null as number | null;
      let left = size; // the file offset the visited buffer ends at
      await scanBack(handle, { size, floor, floorStarts: floor === (before?.end ?? 0), chunk }, (buffer, from) => {
        const whole = buffer.lastIndexOf(0x0a);
        if (end === null && whole !== -1) end = left - (buffer.length - whole - 1);
        left -= buffer.length - from;
        let to = buffer.length;
        while (to > from && !folder.done) {
          const at = buffer.lastIndexOf(0x0a, to - 1);
          const start = Math.max(from, at + 1);
          if (start < to) folder.line(buffer.toString('utf8', start, to));
          to = at < from ? from : at;
        }
        return folder.done;
      });
      const facts = { ...NONE };
      for (const key of Object.keys(facts) as (keyof TranscriptFacts)[]) (facts as Record<string, unknown>)[key] = folder.facts[key] ?? before?.facts[key] ?? null;
      this.held.delete(path);
      this.held.set(path, { ino, size, mtimeMs, end: end ?? before?.end ?? 0, facts });
      if (this.held.size > KEPT) this.held.delete(this.held.keys().next().value as string);
      return facts;
    } finally {
      await handle.close();
    }
  }
}

/** The facts as the observed ones, `window` being where the session's context ends for its model, null while not known. */
export function observedOf(facts: TranscriptFacts, window: ContextWindow | null): Pick<ObservedFacts, 'engineVersion' | 'model' | 'effort' | 'mode' | 'contextUsage'> {
  const fact = <T>(known: At<T> | null): Fact<T> => known && { ...known, launchId: TRANSCRIPT_LAUNCH };
  const tokens = facts.context?.value.tokens ?? null;
  const { maxTokens, autoCompactThreshold } = window !== null && tokens !== null && tokens <= window.maxTokens ? window : { maxTokens: 0, autoCompactThreshold: null }; // more than it holds: not this session's
  return {
    engineVersion: fact(facts.version),
    model: fact(facts.model),
    effort: fact(facts.effort),
    mode: fact(facts.mode),
    contextUsage: tokens === null ? null : fact({ value: { percent: maxTokens === 0 ? 0 : (tokens / maxTokens) * 100, totalTokens: tokens, maxTokens, autoCompactThreshold }, at: facts.context!.at }),
  };
}
