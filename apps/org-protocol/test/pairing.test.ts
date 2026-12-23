// The pairing code, its MAC and the entry's fingerprint (O13 §A, RL §5.3, RL DL28): what the vectors cannot say, the
// grammar's refusals and what each field binds.
import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../src/base64url.ts';
import { canonicalize } from '../src/canonical.ts';
import { generateSigningKey, keyId, utf8 } from '../src/keys.ts';
import { decodePairingCode, encodePairingCode, isPairedDeviceId, isRpId, judgeEntry, PAIRING_CODE_PREFIX, pairingFingerprint, pairingMac, verifyPairingMac, type PairingCode, type PairingFields, type PendingEntry } from '../src/pairing.ts';
import type { Device, OrgState } from '../src/types.ts';

const ORG = 'org-pairing';
const MEMBER = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const K = Uint8Array.from({ length: 16 }, (_, i) => i + 1);

async function fixtures() {
  const [stepUp, recovery, channel, passkey, other] = await Promise.all([1, 2, 3, 4, 5].map(() => generateSigningKey()));
  const code: PairingCode = { hub: 'https://hub.example', org: ORG, member: MEMBER, roots: [await keyId(stepUp.pub)], recoveryPub: recovery.pub, k: base64urlEncode(K) };
  const phone: Omit<Device, 'endorsement'> = {
    id: 'phone-1',
    class: 'web-cards',
    keyStorage: 'webcrypto',
    channelPub: channel.pub,
    passkey: { credentialId: base64urlEncode(Uint8Array.from([1, 2, 3, 4])), publicKey: passkey.pub, rpId: 'hub.example' },
  };
  const mac: Omit<Device, 'endorsement'> = { id: 'mac-2', class: 'native-mac', keyStorage: 'enclave', channelPub: channel.pub, stepUpPub: other.pub };
  return { code, phone, mac, other };
}

const wrap = (body: string) => PAIRING_CODE_PREFIX + base64urlEncode(utf8(body));

describe('the pairing code', () => {
  it('takes a loopback hub over http, for the suites, and nothing else but https', async () => {
    const { code } = await fixtures();
    expect(decodePairingCode(encodePairingCode({ ...code, hub: 'http://127.0.0.1:8747' }))?.hub).toBe('http://127.0.0.1:8747');
    for (const hub of ['http://hub.example', 'ftp://hub.example', 'https://hub.example/', 'https://hub.example/path', 'hub.example', '']) {
      expect(() => encodePairingCode({ ...code, hub }), hub).toThrow(TypeError);
      expect(decodePairingCode(wrap(canonicalize({ ...code, hub }))), hub).toBeNull();
    }
  });

  it('answers null for any field out of its grammar', async () => {
    const { code } = await fixtures();
    const bad: Array<[string, unknown]> = [
      ['org', ''],
      ['org', 7],
      ['member', 'not-a-member'],
      ['roots', []],
      ['roots', [code.roots[0], code.roots[0]]],
      ['roots', ['AAAA']],
      ['recoveryPub', code.roots[0]],
      ['k', base64urlEncode(new Uint8Array(32))],
      ['k', base64urlEncode(new Uint8Array(8))],
    ];
    for (const [field, value] of bad) {
      const changed = { ...code, [field]: value };
      expect(decodePairingCode(wrap(canonicalize(changed))), `${field} ${JSON.stringify(value)}`).toBeNull();
      expect(() => encodePairingCode(changed as PairingCode), field).toThrow(TypeError);
    }
    const missing: Record<string, unknown> = { ...code };
    delete missing.k;
    expect(decodePairingCode(wrap(canonicalize(missing)))).toBeNull();
    expect(decodePairingCode(wrap(canonicalize({ ...code, extra: 1 })))).toBeNull();
  });
});

describe('the pairing MAC', () => {
  it("verifies its own MAC, and refuses one over any field the hub could substitute", async () => {
    const { phone, mac: macDevice, other } = await fixtures();
    for (const device of [phone, macDevice]) {
      const fields: PairingFields = { org: ORG, member: MEMBER, device };
      const mac = await pairingMac(K, fields);
      expect(await verifyPairingMac(K, fields, mac)).toBe(true);
      const changes: Array<Partial<Omit<Device, 'endorsement'>>> = [
        { id: 'phone-2' },
        { keyStorage: 'software' },
        { channelPub: other.pub === device.channelPub ? phone.passkey!.publicKey : other.pub },
      ];
      if (device.passkey) changes.push({ passkey: { ...device.passkey, credentialId: base64urlEncode(Uint8Array.from([9])) } }, { passkey: { ...device.passkey, rpId: 'evil.example' } });
      if (device.stepUpPub) changes.push({ stepUpPub: phone.channelPub });
      for (const change of changes) expect(await verifyPairingMac(K, { ...fields, device: { ...device, ...change } }, mac), JSON.stringify(change)).toBe(false);
      expect(await verifyPairingMac(K, { ...fields, org: 'org-other' }, mac)).toBe(false);
      expect(await verifyPairingMac(K, { ...fields, member: 'f9e8d7c6b5a4938271605f4e3d2c1b0a' }, mac)).toBe(false);
      expect(await verifyPairingMac(Uint8Array.from(K, (b) => b ^ 1), fields, mac)).toBe(false);
    }
  });
});

describe("the entry's fingerprint", () => {
  it('is the same on both screens: the endorsement the listed entry gains is left out', async () => {
    const { phone } = await fixtures();
    const listed: Device = { ...phone, endorsement: { kid: base64urlEncode(new Uint8Array(16)), value: base64urlEncode(new Uint8Array(64)) } };
    expect(await pairingFingerprint(ORG, MEMBER, listed)).toBe(await pairingFingerprint(ORG, MEMBER, phone));
  });
});

describe("the approving side's judges", () => {
  /** The entry the device posts for `device`: its fields, flat, and its MAC under `k`. */
  const entryOf = async (device: Omit<Device, 'endorsement'>, k = K): Promise<PendingEntry> => {
    const { id, ...rest } = device;
    return { deviceId: id, ...rest, mac: await pairingMac(k, { org: ORG, member: MEMBER, device }) };
  };
  const pairing = (cls: Device['class'], listed: string[] = []) => ({ org: ORG, member: MEMBER, k: K, class: cls, listed: new Set(listed) });

  it('refuses an entry whose MAC is under another secret', async () => {
    const { mac } = await fixtures();
    const entry = await entryOf(mac, Uint8Array.from(K, (b) => b ^ 1));
    expect(await judgeEntry(entry, pairing('native-mac'))).toEqual({ ok: false, why: "its MAC is not under this code's secret" });
  });

  it('refuses an entry of another class than the pairing asked for', async () => {
    const { phone, mac } = await fixtures();
    expect(await judgeEntry(await entryOf(mac), pairing('web-cards'))).toEqual({ ok: false, why: 'of class native-mac, not web-cards' });
    expect(await judgeEntry(await entryOf(phone), pairing('native-mac'))).toEqual({ ok: false, why: 'of class web-cards, not native-mac' });
  });

  it('refuses an entry whose id the head already lists', async () => {
    const { mac } = await fixtures();
    expect(await judgeEntry(await entryOf(mac), pairing('native-mac', ['mac-2']))).toEqual({ ok: false, why: 'its id is a device the head already lists' });
  });

  it('names an entry whose passkey a device of the held head lists, by credential id or public key, with the devices that hold it', async () => {
    const { phone } = await fixtures();
    const holder = { ...phone, id: 'phone-0', channelPub: (await generateSigningKey()).pub };
    const head = (devices: Array<Omit<Device, 'endorsement'>>) => ({ members: [{ id: MEMBER, devices }] }) as unknown as OrgState;
    const why = 'its passkey is listed already, by device phone-0';
    const byCredential = head([{ ...holder, passkey: { ...phone.passkey!, publicKey: (await generateSigningKey()).pub } }]);
    const byKey = head([{ ...holder, passkey: { ...phone.passkey!, credentialId: 'AAAA' } }]);
    for (const listed of [byCredential, byKey]) {
      expect(await judgeEntry(await entryOf(phone), { ...pairing('web-cards'), head: listed })).toEqual({ ok: false, why, holders: ['phone-0'] });
    }
    // Only an entry that answers the code is named: under another secret it is the MAC's refusal.
    expect(await judgeEntry(await entryOf(phone, Uint8Array.from(K, (b) => b ^ 1)), { ...pairing('web-cards'), head: byCredential })).toEqual({ ok: false, why: "its MAC is not under this code's secret" });
    // A head that lists no such passkey, or none given, takes it.
    const unrelated = head([{ ...holder, passkey: { credentialId: 'AAAA', publicKey: (await generateSigningKey()).pub, rpId: 'hub.example' } }]);
    expect(await judgeEntry(await entryOf(phone), { ...pairing('web-cards'), head: unrelated })).toEqual({ ok: true, device: phone });
    expect(await judgeEntry(await entryOf(phone), pairing('web-cards'))).toEqual({ ok: true, device: phone });
  });

  it('refuses an id outside base64url and a relying party that is not a host name, each MAC valid', async () => {
    const { phone, mac } = await fixtures();
    for (const id of ['mac 2', 'mac.2', '\x1b[2Kmac', 'a'.repeat(129)]) {
      expect(await judgeEntry(await entryOf({ ...mac, id }), pairing('native-mac')), id).toEqual({ ok: false, why: 'its id is outside the device id grammar (base64url)' });
    }
    for (const rpId of ['Evil.example', 'evil..example', 'a b', 'evil\x1b[31m.example']) {
      const device = { ...phone, passkey: { ...phone.passkey!, rpId } };
      expect(await judgeEntry(await entryOf(device), pairing('web-cards')), rpId).toEqual({ ok: false, why: "its passkey's rpId is not a host name" });
    }
    expect([isPairedDeviceId('mac-2'), isPairedDeviceId('A_z-09'), isPairedDeviceId(''), isPairedDeviceId('a/b'), isPairedDeviceId('a'.repeat(128))]).toEqual([true, true, false, false, true]);
    expect([isRpId('127.0.0.1'), isRpId('hub.example'), isRpId(`${'a'.repeat(63)}.example`), isRpId(`${'a'.repeat(64)}.example`), isRpId('-hub.example')]).toEqual([true, true, true, false, false]);
  });

  it('refuses what no state could list: a web-cards entry with a step-up key or with no passkey, and a malformed key', async () => {
    const { phone, other } = await fixtures();
    const stepUp = { ...(await entryOf(phone)), stepUpPub: other.pub };
    expect(await judgeEntry(stepUp, pairing('web-cards'))).toEqual({ ok: false, why: 'a web-cards entry with a step-up key, which the class never holds (RL 5.10)' });
    const noPasskey: Omit<Device, 'endorsement'> = { id: phone.id, class: 'web-cards', keyStorage: 'webcrypto', channelPub: phone.channelPub };
    expect(await judgeEntry(await entryOf(noPasskey), pairing('web-cards'))).toEqual({ ok: false, why: 'a web-cards entry with no passkey' });
    expect(await judgeEntry({ ...(await entryOf(phone)), channelPub: 'not-a-key' }, pairing('web-cards'))).toEqual({ ok: false, why: 'not a device entry the org state could list' });
  });
});
