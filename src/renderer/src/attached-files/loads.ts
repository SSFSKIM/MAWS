// The files a scope has asked its surface for (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §35, Y18, Y31): one read a file, its object URL shared by every place that draws the file in the scope
// (a placed picture, its tile, its full size), and all of them released together when the scope ends, a read still out
// ended with it. Kept for the scope's life and no longer, so the bytes held are one card's: a scope made again reads its
// files again. A failed read stays failed for the scope's life; the next scope asks again.
import type { AttachedFileHost, AttachedFileTrouble } from '@shared/attached-files/host';
import type { AttachedFile } from '@shared/attached-files/kinds';

export type FileLoad = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; url: string } | { state: 'failed'; why: AttachedFileTrouble };

const IDLE: FileLoad = { state: 'idle' };

interface Entry {
  load: FileLoad;
  controller: AbortController | null;
  release: (() => void) | null;
}

export class FileLoads {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();

  /** The file's load as it stands: the same object until it changes. */
  readonly loadOf = (id: string): FileLoad => this.entries.get(id)?.load ?? IDLE;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Asks the host for the file's bytes, once for the scope: a file already asked for is not asked again. */
  load(host: AttachedFileHost, file: AttachedFile): void {
    if (this.entries.has(file.id)) return;
    const controller = new AbortController();
    const entry: Entry = { load: { state: 'loading' }, controller, release: null };
    this.set(file.id, entry);
    const settle = (next: { ok: true; url: string; release(): void } | { ok: false; why: AttachedFileTrouble }) => {
      if (this.entries.get(file.id) !== entry) {
        if (next.ok) next.release(); // the scope let go of it while it was out
        return;
      }
      this.set(file.id, next.ok ? { load: { state: 'ready', url: next.url }, controller: null, release: next.release } : { load: { state: 'failed', why: next.why }, controller: null, release: null });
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

  private set(id: string, entry: Entry): void {
    this.entries.set(id, entry);
    this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
