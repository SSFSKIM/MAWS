// The hosted store's record (Z1). Not built yet: every guard refuses and every function throws, so the suites that
// state the contract fail for what is missing (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, M1).
const no = (_value: unknown): boolean => false;
const missing = (): never => {
  throw new Error('the hosted store’s contracts are not built yet');
};
export const STORE_KINDS = {};
export const PUSH_CAPABILITIES = {};
export const isStoreKind = no;
export const isStoreId = no;
export const isStoreKey = no;
export const isStoreNotice = no;
export const isStoreEnvelope = no;
export const isStoreBody = no;
export const isStoreRecord = no;
export const isStoreStub = no;
export const recordDigest = missing;
export const recordBytes = missing;
export const whoseDigest = missing;
