// The fixture machines the harness's scene draws, and what a part's copy says of itself. Their names are a fixture's,
// their refs valid machine refs (the hosted store's H7, S3), and none names a real one.
import type { PartCopy, StoreMachine } from '@shared/store-host/host';

// a Mac whose name is long, for a waiting row with a due date: the row's words have to find room beside it
export const WORK: StoreMachine = { ref: 'work-macbook-0000000c3', name: 'work-macbook-pro' };
export const LOFT: StoreMachine = { ref: 'loft-00000000000000b2', name: 'loft' };

const MINUTE = 60_000;
export const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();

/** A copy whose machine called a minute ago, on, not read-only, at `set`: a part that says nothing of itself. */
export const fresh = (set: number): PartCopy => ({ listed: ago(1), heard: ago(1), gone: false, on: true, readOnly: false, set });
