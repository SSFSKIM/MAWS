// A signer of presses for the store's suites (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md,
// Interfaces): one org with an owner who holds a Mac, a browser paired to the hosted site and a phone paired to the old
// page on the hub's own host, and a second member with a Mac. It signs a press as the Mac's app does, with the
// device's channel key, and as the site's page does, with a key a passkey certified; each part can be made wrong, so
// every refusal has its case. The hub's scripted member and the machine's suites drive it. WebCrypto only.
import { base64urlEncode } from '../src/base64url.ts';
import { generateSigningKey, keyId, type SigningKey } from '../src/keys.ts';
import { certificateDigest, signPress, type CertifiedKey, type Press, type PressCertificate, type UnsignedPress } from '../src/store-press.ts';
import { signStoreRequest, signStoreSession, type StoreRequestProof, type StoreSessionCall, type StoreSessionClaim } from '../src/store-session.ts';
import type { Device, OrgState } from '../src/types.ts';
import { SoftwareAuthenticator, type AssertOptions } from './authenticator.ts';

export const SIGNER_ORG = 'org-store';
export const SIGNER_MACHINE = 'mref-store-0000001';
export const SIGNER_OWNER = 'a'.repeat(32);
export const SIGNER_OTHER = 'b'.repeat(32);
/** The hub's host, which is the old phone page's relying party, and the hosted site's. */
export const SIGNER_HUB_HOST = 'hub.test';
export const SIGNER_SITE_HOST = 'site.test';
/** The moment every default press is signed at, and the default certificate's first day. */
export const SIGNER_NOW = '2026-12-03T09:00:00.000Z';

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const credential = (...bytes: number[]) => base64urlEncode(Uint8Array.from(bytes));

type Keys = Record<'macChannel' | 'macStepUp' | 'browserChannel' | 'browserPasskey' | 'phoneChannel' | 'phonePasskey' | 'otherChannel' | 'otherStepUp' | 'session' | 'recovery' | 'machine', SigningKey>;

export class StoreSigner {
  readonly keys: Keys;
  readonly state: OrgState;
  /** The passkey of the browser paired to the hosted site, and of the phone paired to the old page. */
  readonly browser: SoftwareAuthenticator;
  readonly phone: SoftwareAuthenticator;
  readonly machine = SIGNER_MACHINE;
  /** The hosts whose passkeys certify a press key: the hosted site's. */
  readonly sites: readonly string[] = [SIGNER_SITE_HOST];

  private constructor(keys: Keys, state: OrgState, browser: SoftwareAuthenticator, phone: SoftwareAuthenticator) {
    this.keys = keys;
    this.state = state;
    this.browser = browser;
    this.phone = phone;
  }

  static async make(): Promise<StoreSigner> {
    const names = ['macChannel', 'macStepUp', 'browserChannel', 'browserPasskey', 'phoneChannel', 'phonePasskey', 'otherChannel', 'otherStepUp', 'session', 'recovery', 'machine'] as const;
    const keys = {} as Keys;
    for (const name of names) keys[name] = await generateSigningKey(true);
    const browser = new SoftwareAuthenticator(keys.browserPasskey, credential(1, 2, 3, 4), SIGNER_SITE_HOST, 'none');
    const phone = new SoftwareAuthenticator(keys.phonePasskey, credential(9, 8, 7, 6), SIGNER_HUB_HOST, 'none');
    const mac: Device = { id: 'dev-mac', class: 'native-mac', keyStorage: 'software', channelPub: keys.macChannel.pub, stepUpPub: keys.macStepUp.pub };
    const page: Device = { id: 'dev-browser', class: 'web-cards', keyStorage: 'webcrypto', channelPub: keys.browserChannel.pub, passkey: browser.passkey };
    const old: Device = { id: 'dev-phone', class: 'web-cards', keyStorage: 'webcrypto', channelPub: keys.phoneChannel.pub, passkey: phone.passkey };
    const otherMac: Device = { id: 'dev-other-mac', class: 'native-mac', keyStorage: 'software', channelPub: keys.otherChannel.pub, stepUpPub: keys.otherStepUp.pub };
    const state: OrgState = {
      org: SIGNER_ORG,
      version: 1,
      prev: null,
      issued: '2026-12-01T00:00:00.000Z',
      root: { keys: [await keyId(keys.macStepUp.pub)], recoveryPub: keys.recovery.pub },
      members: [
        { id: SIGNER_OWNER, email: 'owner@example.com', role: 'admin', devices: [mac, page, old] },
        { id: SIGNER_OTHER, email: 'other@example.com', role: 'member', devices: [otherMac] },
      ],
      machines: [{ name: 'mini', ref: SIGNER_MACHINE, pub: keys.machine.pub, owners: [SIGNER_OWNER] }],
      machineNames: [{ name: 'mini', ref: SIGNER_MACHINE }],
      retired: [],
      revoked: [],
      delegations: [],
      projects: [],
    };
    return new StoreSigner(keys, state, browser, phone);
  }

  /** A press not yet signed: a done on a task, by the owner's Mac, at `SIGNER_NOW`, with `fields` laid over it. */
  unsigned(fields: Partial<UnsignedPress> = {}): UnsignedPress {
    const key = '00000000-0000-4000-8000-000000000001';
    return {
      v: 1,
      key,
      org: SIGNER_ORG,
      machine: SIGNER_MACHINE,
      member: SIGNER_OWNER,
      device: 'dev-mac',
      kind: 'task',
      record: 't-0001',
      bound: null,
      lines: [{ key, v: 1, act: 'done', task: 't-0001', revision: 3, text: '', wake: null }],
      bytes: [],
      signed: SIGNER_NOW,
      ...fields,
    };
  }

  /** A press as the MAWS app signs it: by the device's own channel key (the owner's Mac's, unless `key` is given). */
  native(fields: Partial<UnsignedPress> = {}, key: SigningKey = this.keys.macChannel): Promise<Press> {
    return signPress(this.unsigned(fields), key);
  }

  /** A certificate for the session key: the owner's, from `SIGNER_NOW` for 30 days, with `fields` laid over it. */
  certificate(fields: Partial<PressCertificate> = {}): PressCertificate {
    const from = Date.parse(SIGNER_NOW);
    return { v: 1, org: SIGNER_ORG, member: SIGNER_OWNER, key: this.keys.session.pub, from: iso(from), until: iso(from + 30 * DAY_MS), ...fields };
  }

  /** The certificate with its passkey's assertion: the browser's unless `by` says the phone's, made wrong by `options`. */
  async certify(certificate: PressCertificate = this.certificate(), options: AssertOptions & { by?: 'browser' | 'phone' } = {}): Promise<CertifiedKey> {
    const authenticator = options.by === 'phone' ? this.phone : this.browser;
    const assertion = await authenticator.assert(await certificateDigest(certificate), `https://${authenticator.rpId}`, options);
    return { certificate, assertion };
  }

  /**
   * A sign-in as the hosted site's page makes it: the claim (the owner's, for the site's origin, over `challenge`, with
   * `fields` laid over it) signed by the session key `key`, carrying `certified` (the browser's certificate unless given).
   */
  async session(challenge: string, fields: Partial<StoreSessionClaim> = {}, certified?: CertifiedKey, key: SigningKey = this.keys.session): Promise<StoreSessionCall> {
    const claim: StoreSessionClaim = { v: 1, org: SIGNER_ORG, member: SIGNER_OWNER, challenge, origin: `https://${SIGNER_SITE_HOST}`, ...fields };
    return signStoreSession(claim, key, certified ?? (await this.certify()));
  }

  /** A request's proof as the MAWS app makes it: by the owner's Mac's channel key unless `key` is given, a GET of
   * `path` with no body at `SIGNER_NOW` unless `fields` say otherwise. */
  request(fields: Partial<Omit<StoreRequestProof, 'sig'>> & { path: string }, key: SigningKey = this.keys.macChannel): Promise<StoreRequestProof> {
    return signStoreRequest({ v: 1, org: SIGNER_ORG, member: SIGNER_OWNER, device: 'dev-mac', at: SIGNER_NOW, method: 'GET', body: null, ...fields }, key);
  }

  /** A press as the hosted site's page signs it: by the session key, carrying the certificate that names it. */
  async certified(fields: Partial<UnsignedPress> = {}, certified?: CertifiedKey, key: SigningKey = this.keys.session): Promise<Press> {
    return signPress(this.unsigned({ device: 'dev-browser', ...fields }), key, certified ?? (await this.certify()));
  }
}
