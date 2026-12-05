// What e2e/store-press.spec.ts runs in the page: the protocol package's own code, bundled, so the browser's engine
// writes the canonical text and its WebCrypto makes the key and the signature.
import { canonicalize, generateSigningKey, signPress, type Press, type UnsignedPress } from 'org-protocol';

export type PageSigned = { pub: string; extractable: boolean; canonical: string; press: Press };

/** `unsigned` signed by a key made here, which the page cannot export. */
export async function sign(unsigned: UnsignedPress): Promise<PageSigned> {
  const key = await generateSigningKey(false);
  return { pub: key.pub, extractable: key.privateKey.extractable, canonical: canonicalize(unsigned), press: await signPress(unsigned, key) };
}
