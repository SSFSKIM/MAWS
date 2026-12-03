// The hosted store's press (Z2). Not built yet (see store.ts).
const no = (_value: unknown): boolean => false;
const missing = (): never => {
  throw new Error('the hosted store’s contracts are not built yet');
};
export const PRESS_SIGNERS = {};
export const PRESS_STATES: string[] = [];
export const isPressCertificate = no;
export const isCertifiedKey = no;
export const isPress = no;
export const isStoredPress = no;
export const pressSigningInput = missing;
export const certificateDigest = missing;
export const signPress = missing;
export const checkCertified = missing;
export const checkPress = missing;
