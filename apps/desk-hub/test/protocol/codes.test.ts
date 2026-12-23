import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import vectorsFile from '../../src/protocol/vectors/codes.json';
import { base64urlDecode, base64urlEncode } from '../../src/protocol/base64url';
import { canonicalize } from '../../src/protocol/canonical';
import { deriveLogNonce, DOMAINS, importOrgKey, inputSha256, seal, sealRpc, verify, verifyRpc, type ShapeKind } from '../../src/protocol/codes';
import type { JsonValue } from '../../src/protocol/json';
import type { HumanDraft } from '../../src/protocol/log';
import type { Rpc, RpcDraft } from '../../src/protocol/rpc';

type Vector = { name: string; domain: string; org_key: string; project: string; input: Record<string, unknown>; covered: string; covered_hex: string; code: string };
type Negative = { name: string; of: string; why: string; domain: string; org_key: string; project: string; input: Record<string, unknown> };
type DigestVector = { name: string; input: JsonValue; canonical: string; input_sha256: string };
const { vectors, negatives, digests } = vectorsFile as unknown as {
  vectors: Vector[];
  negatives: Negative[];
  digests: DigestVector[];
};

const kindOf = (domain: string): ShapeKind => {
  const found = (Object.entries(DOMAINS) as Array<[ShapeKind, string]>).find(([, d]) => d === domain);
  if (!found) throw new Error(`no kind for ${domain}`);
  return found[0];
};
const keyOf = (b64: string) => importOrgKey(base64urlDecode(b64));
const verifyAny = async (kind: ShapeKind, keyB64: string, project: string, input: Record<string, unknown>) => {
  const key = await keyOf(keyB64);
  return kind === 'rpc' ? verifyRpc(key, input as unknown as Rpc, project) : verify(key, kind, project, input as never);
};

describe('the committed vectors (written by generate.py, an independent implementation)', () => {
  describe.each(vectors)('$name', (v) => {
    const kind = kindOf(v.domain);

    it('seals to the vector’s code', async () => {
      const key = await keyOf(v.org_key);
      if (kind === 'rpc') {
        const draft: Partial<Rpc> = { ...(v.input as unknown as Rpc) };
        delete draft.mac;
        expect(await sealRpc(key, draft as RpcDraft)).toEqual(v.input);
      } else {
        const { mac, ...draft } = v.input as { mac: { nonce: string; value: string } };
        expect(await seal(key, kind, v.project, draft as never, mac.nonce)).toEqual(v.input);
      }
    });

    it('verifies', async () => {
      expect(await verifyAny(kind, v.org_key, v.project, v.input)).toBe(true);
    });
  });

  describe.each(negatives)('$name ($why)', (n) => {
    it('fails verification', async () => {
      expect(await verifyAny(kindOf(n.domain), n.org_key, n.project, n.input)).toBe(false);
    });
  });

  describe.each(digests)('digest $name', (d) => {
    it('digests a tool input as the lowercase hex SHA-256 of its canonical JSON', async () => {
      expect(canonicalize(d.input)).toBe(d.canonical);
      expect(await inputSha256(d.input)).toBe(d.input_sha256);
    });
  });
});

describe('codes', () => {
  const project = '6f1c0a8e-3b2d-4c5e-9f70-8a1b2c3d4e5f';
  const human = (): HumanDraft => ({
    kind: 'human',
    from: 'human',
    member: '4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c',
    to: '*',
    text: 'hello',
    created: '2026-10-15T08:00:00.000Z',
  });

  it('refuses a shape without a code, or with a code that is not base64url', async () => {
    const key = await importOrgKey(new Uint8Array(32).fill(7));
    const sealed = await seal(key, 'log', project, human());
    expect(await verify(key, 'log', project, { ...sealed, mac: { nonce: sealed.mac.nonce } } as never)).toBe(false);
    expect(await verify(key, 'log', project, { ...sealed, mac: { nonce: sealed.mac.nonce, value: '***' } })).toBe(false);
    expect(await verify(key, 'log', project, { ...human() } as never)).toBe(false);
  });

  describe('base64url has one spelling per value (no padding, spare bits zero)', () => {
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    /** The next character in the alphabet: the same high bits, a spare bit set. */
    const respell = (text: string) => text.slice(0, -1) + ALPHABET[ALPHABET.indexOf(text.at(-1)!) + 1];

    it('decodes the canonical spelling and refuses every other: spare bits, padding, an impossible length', () => {
      const bytes = new Uint8Array(32).fill(0xab);
      const text = base64urlEncode(bytes);
      expect(base64urlDecode(text)).toEqual(bytes);
      for (const variant of [respell(text), `${text}=`, `${text}==`, text.slice(0, -1) + '+', 'A']) {
        expect(() => base64urlDecode(variant), variant).toThrow(TypeError);
      }
      expect(base64urlDecode('')).toEqual(new Uint8Array(0));
    });
  });
});

describe("deriveLogNonce: a machine's own event's nonce, from the org key and the event (DC4's M3)", () => {
  const project = '6f1c0a8e-3b2d-4c5e-9f70-8a1b2c3d4e5f';
  const raw = Uint8Array.from({ length: 32 }, (_, i) => i);
  const event = { ts: '2026-10-15T08:01:02.123Z', writer: 'SK.local/e0ad139c-18bc-45bd-9489-be8653145f80', seq: 42, kind: 'say', from: 'a', to: '*', text: 'hi' };

  it('is the first 16 bytes of HMAC-SHA256 over smns-hub-nonce-v1, the project, and the JCS of the event without mac, sealed or not', async () => {
    const key = await importOrgKey(raw);
    const expected = createHmac('sha256', raw).update(`smns-hub-nonce-v1\n${project}\n${canonicalize(event)}`).digest().subarray(0, 16).toString('base64url');
    expect(await deriveLogNonce(key, project, event)).toBe(expected);
    expect(await deriveLogNonce(key, project, await seal(key, 'log', project, event, expected))).toBe(expected);
  });
});
