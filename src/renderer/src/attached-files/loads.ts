// The files a scope has asked its surface for (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §35, Y18, Y31): one read a file, its object URL shared by every place that draws the file in the scope
// (a placed picture, its tile, its full size), and all of them released together when the scope ends, a read still out
// ended with it. Kept for the scope's life and no longer, so the bytes held are one card's: a scope made again reads its
// files again. A failed read stays failed for the scope's life; the next scope asks again. A read is the file's by its id
// and the kind it is asked as (the Task Board's B9: two records may name one id under two kinds, and the host judges the
// bytes against the kind asked), so bytes read as one kind are never handed out as another's.
import type { AttachedFileHost, AttachedFileTrouble } from '@shared/attached-files/host';
import type { AttachedFile } from '@shared/attached-files/kinds';

export type FileLoad = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; url: string } | { state: 'failed'; why: AttachedFileTrouble };

const IDLE: FileLoad = { state: 'idle' };

// A read's key: the file's id and the kind it is asked as
const keyOf = (file: Pick<AttachedFile, 'id' | 'kind'>): string => `${file.id} ${file.kind}`;

interface Entry {
  load: FileLoad;
  controller: AbortController | null;
  release: (() => void) | null;
}

export class FileLoads {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();

  /** The file's load as it stands, by its id and the kind it is asked as (none: idle): the same object until it changes. */
  readonly loadOf = (file: Pick<AttachedFile, 'id' | 'kind'> | null): FileLoad => (file === null ? IDLE : (this.entries.get(keyOf(file))?.load ?? IDLE));

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Asks the host for the file's bytes as its kind, once for the scope: a file already asked for as that kind is not asked again. */
  load(host: AttachedFileHost, file: AttachedFile): void {
    const key = keyOf(file);
    if (this.entries.has(key)) return;
    const controller = new AbortController();
    const entry: Entry = { load: { state: 'loading' }, controller, release: null };
    this.set(key, entry);
    const settle = (next: { ok: true; url: string; release(): void } | { ok: false; why: AttachedFileTrouble }) => {
      if (this.entries.get(key) !== entry) {
        if (next.ok) next.release(); // the scope let go of it while it was out
        return;
      }
      this.set(key, next.ok ? { load: { state: 'ready', url: next.url }, controller: null, release: next.release } : { load: { state: 'failed', why: next.why }, controller: null, release: null });
    };
    host.file(file.id, file.kind, controller.signal).then(settle, () => settle({ ok: false, why: 'failed' }));
  }

  /** Every URL revoked and every read still out ended; what is asked for after it is asked anew. */
  release(): void {
    if (this.entries.size === 0) return;
    for (const entry of this.entries.values()) {
      entry.controller?.abort();
      entry.release?.();
    }
    this.entries.clear();
    this.changed();
  }

  private set(key: string, entry: Entry): void {
    this.entries.set(key, entry);
    this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
