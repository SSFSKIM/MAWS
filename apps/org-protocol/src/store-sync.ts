// The hosted store's sync (Z1). Not built yet (see store.ts).
const no = (_value: unknown): boolean => false;
export const STORE_PATHS = {};
export const STORE_REFUSALS = {};
export const storeBytesPath = (_sha256: string): string => '';
export const streamDigest = (_seqs: readonly number[]): string => '';
export const isStoreStatus = no;
export const isStoreList = no;
export const isStoreListAnswer = no;
export const isStoreRecordsCall = no;
export const isStoreRecordsAnswer = no;
export const isStoreBytesAnswer = no;
export const isStoreRefused = no;
