// Z2, the press (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, acceptance 3, 7 and 8): its shape, its
// two signers, the certificate a passkey makes for a browser's key, and each refusal by the first check that makes it.
import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../src/base64url.ts';
import { STORE_CLOCK_MS, STORE_PRESS_MAX_AGE_MS, STORE_PRESS_MAX_FILES, STORE_PRESS_MAX_LINES } from '../src/store.ts';
import { checkCertified, checkPress, isPress, isPressCertificate, signPress, type CertifiedKey, type Press } from '../src/store-press.ts';
import type { OrgState } from '../src/types.ts';
import { FLAG_USER_PRESENT } from '../src/webauthn.ts';
import { SIGNER_HUB_HOST, SIGNER_MACHINE, SIGNER_NOW, SIGNER_OTHER, SIGNER_OWNER, SIGNER_SITE_HOST, StoreSigner } from '../test-support/store-signer.ts';
import { expectRefused } from './support/store-shapes.ts';

const signer = await StoreSigner.make();
const NOW = Date.parse(SIGNER_NOW);
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const at = (now = NOW) => ({ state: signer.state, machine: SIGNER_MACHINE, sites: [SIGNER_SITE_HOST], now });
const check = (press: unknown, now = NOW) => checkPress(press, at(now));
const refusal = (refusal: string, detail?: string) => (detail === undefined ? { ok: false, refusal } : { ok: false, refusal, detail });

describe('a press’s shape', () => {
  it('refuses a value out of its rule', async () => {
    const press = await signer.native();
    const [line] = press.lines;
    expectRefused(isPress, press, {
      'another version': { v: 2 },
      'a key out of the grammar': { key: 'short' },
      'a machine that is no ref': { machine: 'mini' },
      'a member that is no member id': { member: 'owner' },
      'a record that is an empty text': { record: '' },
      'a bound that is no object': { bound: 3 },
      'no line': { lines: [] },
      'a line with no key': { lines: [{ act: 'done' }] },
      'a line key twice': { lines: [line, line] },
      'more lines than a press holds': { lines: Array.from({ length: STORE_PRESS_MAX_LINES + 1 }, (_, i) => ({ ...line, key: `line-key-${i}` })) },
      'a file named twice': { bytes: ['c'.repeat(64), 'c'.repeat(64)] },
      'more files than a press brings': { bytes: Array.from({ length: STORE_PRESS_MAX_FILES + 1 }, (_, i) => i.toString(16).padStart(64, '0')) },
      'a signed time that is no time': { signed: '2026-12-03' },
      'a line that is not JSON': { lines: [{ ...line, text: '\ud800' }] },
      'a press larger than a press may be': { lines: [{ ...line, text: 'x'.repeat(262_144) }] },
    });
    expect(isPress({ ...press, record: null, bound: { keeper: 's', generation: 2 } })).toBe(true);
    expectRefused(isPressCertificate, signer.certificate(), {
      'a key that is no point': { key: 'AAAA' },
      'dates the wrong way round': { from: iso(NOW + DAY), until: iso(NOW) },
      'a day more than thirty': { until: iso(NOW + 31 * DAY) },
    });
  });
});

describe('what a verifier checks', () => {
  it('refuses a press out of shape, for another org or machine, or out of its time', async () => {
    const press = await signer.native();
    expect(await check({ ...press, extra: 1 })).toEqual(refusal('malformed'));
    expect(await check(null)).toEqual(refusal('malformed'));
    expect(await check(await signer.native({ org: 'org-other' }))).toEqual(refusal('not-here'));
    expect(await check(await signer.native({ machine: 'mref-other-0000001' }))).toEqual(refusal('not-here'));
    expect(await check(await signer.native({ signed: iso(NOW - 31 * DAY) }))).toEqual(refusal('too-old'));
    expect(await check(await signer.native({ signed: iso(NOW - STORE_PRESS_MAX_AGE_MS) }))).toMatchObject({ ok: true });
    expect(await check(await signer.native({ signed: iso(NOW + 120_000) }))).toEqual(refusal('too-new'));
    expect(await check(await signer.native({ signed: iso(NOW + STORE_CLOCK_MS) }))).toMatchObject({ ok: true });
  });

  it('holds an arriving press to the present: signed within the clock’s allowance, its certificate good now', async () => {
    const arriving = (press: unknown, now: number) => checkPress(press, { ...at(now), arriving: true });
    const press = await signer.certified();
    expect(await arriving(press, NOW + STORE_CLOCK_MS)).toMatchObject({ ok: true });
    expect(await arriving(press, NOW + STORE_CLOCK_MS + 1)).toEqual(refusal('too-old'));
    expect(await check(press, NOW + STORE_CLOCK_MS + 1)).toMatchObject({ ok: true });
    // a certificate that ended yesterday, and a press backdated into its dates
    const ended = await signer.certify(signer.certificate({ from: iso(NOW - 10 * DAY), until: iso(NOW - DAY) }));
    const backdated = await signer.certified({ signed: iso(NOW - 2 * DAY) }, ended);
    expect(await check(backdated)).toMatchObject({ ok: true });
    expect(await arriving(backdated, NOW)).toEqual(refusal('too-old'));
    const today = await signer.certified({}, ended);
    expect(await arriving(today, NOW)).toEqual(refusal('not-proven', 'expired'));
    // signed a moment before its certificate begins: within the hub's minute, and a press every machine would refuse
    const early = await signer.certified({ signed: iso(NOW - 30_000) });
    expect(await arriving(early, NOW)).toEqual(refusal('not-proven', 'expired'));
    expect(await check(early)).toEqual(refusal('not-proven', 'expired'));
  });

  it('refuses a signer the state does not list for the member', async () => {
    const stranger = 'c'.repeat(32);
    expect(await check(await signer.native({ member: stranger }))).toEqual(refusal('not-proven', 'not-listed'));
    expect(await check(await signer.native({ device: 'dev-nowhere' }))).toEqual(refusal('not-proven', 'not-listed'));
    // a device listed for another member
    expect(await check(await signer.native({ device: 'dev-other-mac' }, signer.keys.otherChannel))).toEqual(refusal('not-proven', 'not-listed'));
    expect(await check(await signer.native({ member: SIGNER_OTHER, device: 'dev-other-mac' }, signer.keys.otherChannel))).toMatchObject({ ok: true });
    // the right device, another key
    expect(await check(await signer.native({}, signer.keys.otherChannel))).toEqual(refusal('not-proven', 'unknown-signer'));
  });

  it('gives each class its one signer form', async () => {
    // a web-cards device signing with its own channel key
    expect(await check(await signer.native({ device: 'dev-browser' }, signer.keys.browserChannel))).toEqual(refusal('not-proven', 'unknown-signer'));
    // a native device carrying a certificate
    expect(await check(await signer.certified({ device: 'dev-mac' }))).toEqual(refusal('not-proven', 'unknown-signer'));
    expect(await check(await signPress(signer.unsigned(), signer.keys.macChannel, await signer.certify()))).toEqual(refusal('not-proven', 'unknown-signer'));
  });

  it('refuses a certificate by the first check that fails', async () => {
    const good = signer.certificate();
    const other = signer.certificate({ from: iso(NOW + 1) });
    const cases: Array<[string, CertifiedKey | Promise<CertifiedKey>, string]> = [
      ['an assertion over another certificate', { certificate: good, assertion: (await signer.certify(other)).assertion }, 'challenge'],
      ['an assertion from another origin', signer.certify(good, { origin: 'https://elsewhere.test' }), 'origin'],
      ['an assertion for another relying party', signer.certify(good, { rpId: 'elsewhere.test' }), 'rp-id'],
      ['an assertion without user verification', signer.certify(good, { flags: FLAG_USER_PRESENT }), 'user-verification'],
      ['a certificate for another member', signer.certify(signer.certificate({ member: SIGNER_OTHER })), 'unknown-signer'],
      ['a certificate of another org', signer.certify(signer.certificate({ org: 'org-other' })), 'unknown-signer'],
      ['a passkey of the old phone page, which is no site of the verifier’s', signer.certify(good, { by: 'phone' }), 'origin'],
    ];
    for (const [name, made, detail] of cases) {
      const certified = await made;
      const device = name.includes('old phone page') ? 'dev-phone' : 'dev-browser';
      expect(await check(await signer.certified({ device }, certified)), name).toEqual(refusal('not-proven', detail));
    }
    // a credential that is no listed passkey of the member
    const made = await signer.certify(good);
    const unlisted: CertifiedKey = { ...made, assertion: { ...made.assertion, credentialId: base64urlEncode(Uint8Array.from([5, 5, 5, 5])) } };
    expect(await check(await signer.certified({}, unlisted))).toEqual(refusal('not-proven', 'unknown-signer'));
    // a press that names another of the member's devices than its certificate's
    expect(await check(await signer.certified({ device: 'dev-phone' }))).toEqual(refusal('not-proven', 'unknown-signer'));
    // a certificate longer than thirty days is no certificate
    const long = { certificate: { ...good, until: iso(NOW + 31 * DAY) }, assertion: made.assertion };
    expect(await check({ ...(await signer.certified()), certified: long })).toEqual(refusal('malformed'));
  });

  it('judges a certificate’s dates at the press’s signed time, and the signature last', async () => {
    const window = await signer.certify(signer.certificate({ from: iso(NOW - 10 * DAY), until: iso(NOW - 5 * DAY) }));
    expect(await check(await signer.certified({ signed: iso(NOW - 7 * DAY) }, window))).toMatchObject({ ok: true });
    expect(await check(await signer.certified({ signed: iso(NOW - 4 * DAY) }, window))).toEqual(refusal('not-proven', 'expired'));
    expect(await check(await signer.certified({ signed: iso(NOW - 11 * DAY) }, window))).toEqual(refusal('not-proven', 'expired'));
    // signed by another key than the certificate's
    expect(await check(await signer.certified({}, undefined, signer.keys.browserChannel))).toEqual(refusal('not-proven', 'unknown-signer'));
    // a changed line under an unchanged signature
    const press = await signer.native();
    const changed: Press = { ...press, lines: [{ ...press.lines[0], text: 'approved' }] };
    expect(await check(changed)).toEqual(refusal('not-proven', 'bad-signature'));
    const moved = await signer.certified();
    expect(await check({ ...moved, record: 't-0002' })).toEqual(refusal('not-proven', 'bad-signature'));
  });

  it('checks a certificate alone, as the hub does at sign-in, and answers its device', async () => {
    const certified = await signer.certify();
    const input = { state: signer.state, sites: [SIGNER_SITE_HOST], at: SIGNER_NOW };
    expect(await checkCertified(certified, input)).toMatchObject({ ok: true, device: { id: 'dev-browser' } });
    expect(await checkCertified(certified, { ...input, device: 'dev-phone' })).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await checkCertified(certified, { ...input, at: iso(NOW + 31 * DAY) })).toEqual({ ok: false, code: 'expired' });
    expect(await checkCertified(certified, { ...input, sites: [] })).toEqual({ ok: false, code: 'origin' });
    // a host is matched whole: the passkey's relying party is a parent of this site's host, and certifies nothing for it
    expect(await checkCertified(certified, { ...input, sites: ['app.site.test'] })).toEqual({ ok: false, code: 'origin' });
    expect(await checkCertified(certified, { ...input, sites: ['SITE.TEST'] })).toEqual({ ok: false, code: 'origin' });
    expect(await checkCertified(certified, { ...input, sites: [SIGNER_HUB_HOST] })).toEqual({ ok: false, code: 'origin' });
    expect(await checkCertified(await signer.certify(signer.certificate(), { by: 'phone' }), { ...input, sites: [SIGNER_SITE_HOST, SIGNER_HUB_HOST] })).toMatchObject({ ok: true, device: { id: 'dev-phone' } });
    // one credential listed by two of the member's devices resolves to neither
    const twice: OrgState = { ...signer.state, members: signer.state.members.map((m) => (m.id === SIGNER_OWNER ? { ...m, devices: [...m.devices, { ...m.devices[1], id: 'dev-browser-2' }] } : m)) };
    expect(await checkCertified(certified, { ...input, state: twice })).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await checkPress(await signer.certified(), { ...at(), state: twice })).toEqual(refusal('not-proven', 'unknown-signer'));
    // nor does a passkey another member's device lists too, under whatever credential id
    const shared: OrgState = {
      ...signer.state,
      members: signer.state.members.map((m) => (m.id === SIGNER_OTHER ? { ...m, devices: [...m.devices, { ...signer.state.members[0].devices[1], id: 'dev-other-browser', passkey: { ...signer.browser.passkey, credentialId: base64urlEncode(Uint8Array.from([7, 7, 7, 7])) } }] } : m)),
    };
    expect(await checkCertified(certified, { ...input, state: shared })).toEqual({ ok: false, code: 'unknown-signer' });
    const gone: OrgState = { ...signer.state, members: signer.state.members.map((m) => ({ ...m, devices: m.devices.filter((d) => d.id !== 'dev-browser') })) };
    expect(await checkCertified(certified, { ...input, state: gone })).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await checkPress(await signer.certified(), { ...at(), state: gone })).toEqual(refusal('not-proven', 'not-listed'));
  });
});
