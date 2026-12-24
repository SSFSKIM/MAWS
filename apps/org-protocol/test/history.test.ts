// History re-attestation (O14 M4, Interfaces §D): the digest's definition, and the events the verifier takes from
// a whole log. The cases a verifier in any runtime must agree on are the vectors' (`history`, vectors.test.ts).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../src/base64url.ts';
import { canonicalize } from '../src/canonical.ts';
import { historyDigest, verifyHistoryAttestation, type StoredEvent } from '../src/history.ts';
import { generateSigningKey } from '../src/keys.ts';
import { NO_CERTIFICATES, signRecord } from '../src/records.ts';
import { SIGNING_DOMAINS, type HistoryAttestation, type OrgState } from '../src/types.ts';

const ORG = 'org-history';
const WRITER = 'mini/0c5f3c86-5d2e-4b8f-9a61-3e2a1b0c9d8e';
const REF = 'mref-mini-history-1';
const mac = (n: number) => ({ nonce: base64urlEncode(new Uint8Array(16).fill(n)), value: base64urlEncode(new Uint8Array(32).fill(n)) });
const event = (seq: number, writer = WRITER): StoredEvent => ({ ts: `2026-10-01T00:00:0${seq}.000Z`, writer, seq, kind: 'say', from: 'mini', to: '*', text: `say ${seq}`, mac: mac(seq) });

/** The digest as Interfaces §D writes it, with Node's own SHA-256: h_0 empty, h_i = SHA-256(h_{i-1} ‖ canonical(e_i − mac)). */
function reference(events: StoredEvent[]): string {
  let h = Buffer.alloc(0);
  for (const e of events) {
    const bare: Record<string, unknown> = { ...e };
    delete bare.mac;
    h = createHash('sha256').update(Buffer.concat([h, Buffer.from(canonicalize(bare), 'utf8')])).digest();
  }
  return base64urlEncode(h);
}

async function machine() {
  const key = await generateSigningKey();
  const state: OrgState = {
    org: ORG,
    version: 3,
    prev: null,
    issued: '2026-10-27T00:00:00.000Z',
    root: { keys: [], recoveryPub: key.pub },
    members: [],
    machines: [{ name: 'mini', ref: REF, pub: key.pub, owners: 'org' }],
    machineNames: [{ name: 'mini', ref: REF }],
    retired: [],
    revoked: [],
    delegations: [],
    projects: [],
  };
  return { key, state };
}

const body = async (events: StoredEvent[]): Promise<HistoryAttestation> => ({
  org: ORG,
  project: 'p1',
  writer: WRITER,
  names: ['mini'],
  upTo: events.length,
  digest: await historyDigest(events),
  created: '2026-10-28T00:00:00.000Z',
});

describe('the history digest', () => {
  it('is the running SHA-256 over each canonical event without its mac, from seq 1 on', async () => {
    const events = [event(1), event(2), event(3)];
    expect(await historyDigest(events)).toBe(reference(events));
    // The mac is outside it: another code over the same body digests alike; a changed body does not.
    expect(await historyDigest(events.map((e) => ({ ...e, mac: mac(9) })))).toBe(reference(events));
    expect(await historyDigest([event(1), { ...event(2), text: 'changed' }, event(3)])).not.toBe(reference(events));
    // Order and position are inside it.
    expect(await historyDigest([event(2), event(1), event(3)])).not.toBe(reference(events));
  });
});

describe('the verifier', () => {
  const AT = { project: 'p1', writer: WRITER };

  it('reads the attested writer’s events up to upTo from a whole log, other writers and later events beside them', async () => {
    const { key, state } = await machine();
    const events = [event(1), event(2), event(3)];
    const record = await signRecord(SIGNING_DOMAINS.historyAttest, await body(events), key.privateKey, key.pub);
    const log = [event(1), event(1, 'other/x'), event(2), event(3), event(4)];
    expect(await verifyHistoryAttestation(record, log, state, NO_CERTIFICATES, AT)).toEqual({ ok: true, by: { ref: REF, name: 'mini' } });
    expect(await verifyHistoryAttestation(record, [event(1), event(2)], state, NO_CERTIFICATES, AT)).toEqual({ ok: false, reason: 'short' });
    expect(await verifyHistoryAttestation(record, 'not events' as unknown as StoredEvent[], state, NO_CERTIFICATES, AT)).toEqual({ ok: false, reason: 'short' });
  });
});
