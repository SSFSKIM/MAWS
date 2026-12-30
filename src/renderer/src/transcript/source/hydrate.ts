// The hydration protocol (C6 execution document, Public surface), once, framework-free, for the store to wrap:
// subscribe first and buffer every batch while hydrating; apply the snapshot; drain the buffer in arrival order,
// dropping every event whose id was already applied; then go live, still dropping applied ids (a live batch can
// overlap the snapshot's tail, and disk-derived events carry `seq: null`, so `id` is the only key). Events reach
// `apply` as snapshot, then buffered batches, then live batches, none twice and none reordered within its batch.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import type { TranscriptSource } from './types';

export interface HydrationSink {
  start?(): void; // the snapshot is in, and applied next: the source knows by now what its state begins with
  apply(events: SessionEvent[]): void; // one call per batch, in order
  has(id: EventId): boolean; // an id already applied (the reducer's `seen`)
}

export interface Attachment {
  hydrated: Promise<void>;
  detach(): void;
}

export function attachSource(source: TranscriptSource, sink: HydrationSink): Attachment {
  let phase: 'hydrating' | 'draining' | 'live' | 'detached' = 'hydrating';
  const buffer: SessionEvent[][] = [];
  const applyNew = (events: SessionEvent[]) => {
    // An id repeated inside one batch is not yet in the sink when the batch is filtered, so the batch tracks its own.
    const inBatch = new Set<EventId>();
    const fresh: SessionEvent[] = [];
    for (const event of events) {
      if (sink.has(event.id) || inBatch.has(event.id)) continue;
      inBatch.add(event.id);
      fresh.push(event);
    }
    if (fresh.length > 0) sink.apply(fresh);
  };
  const unsubscribe = source.subscribe((events) => {
    if (phase === 'live') applyNew(events);
    else if (phase !== 'detached') buffer.push(events);
  });
  const detach = () => {
    phase = 'detached';
    buffer.length = 0;
    unsubscribe();
  };
  const hydrated = source.snapshot().then(
    (snapshot) => {
      if (phase === 'detached') return;
      sink.start?.();
      applyNew(snapshot);
      phase = 'draining';
      while (buffer.length > 0) applyNew(buffer.shift()!); // a batch arriving during the drain joins the tail
      phase = 'live';
    },
    (reason: unknown) => {
      detach(); // a failed snapshot leaves nothing subscribed and nothing buffering; the caller attaches again
      throw reason;
    },
  );
  return { hydrated, detach };
}
