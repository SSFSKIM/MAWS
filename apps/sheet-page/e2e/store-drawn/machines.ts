// The two fixture machines every scene of the harness draws, and what a part's copy says of itself. "studio" and "loft"
// are a fixture's names; their refs are valid machine refs (the hosted store's H7, S3), and no fixture names a real one.
import type { PartCopy, StoreMachine } from '@shared/store-host/host';

export const STUDIO: StoreMachine = { ref: 'studio-0000000000a1', name: 'studio' };
export const LOFT: StoreMachine = { ref: 'loft-00000000000000b2', name: 'loft' };

const MINUTE = 60_000;
export const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();

/** A copy whose machine called a minute ago, on, not read-only, at `set`, nothing private: a part that says nothing of itself. */
export const fresh = (set: number, changes: Partial<PartCopy> = {}): PartCopy => ({ listed: ago(1), heard: ago(1), gone: false, on: true, readOnly: false, set, private: 0, ...changes });
/** A copy whose machine last called an hour ago, its list taken two hours ago: KS3's line. */
export const behind = (set: number, changes: Partial<PartCopy> = {}): PartCopy => fresh(set, { heard: ago(60), listed: ago(120), ...changes });
