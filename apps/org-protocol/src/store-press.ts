// The hosted store's press (Z2; docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, Interfaces): one act
// of the owner's, exactly as a door will take it, with what the owner was shown. The hub records it when it is pressed
// and hands it to its machine when the machine can be reached; the machine applies it as the act of the member it
// names only when it proves, by itself, that a device the org's state lists for that member signed it.
//
//   signing input   signingInput('smns-store-press-v1', the press without `sig` and `certified`)
//   signature       ECDSA P-256 / SHA-256 over it, P1363 `r‖s`, by one of two keys, which the device's class decides
//                   (`PRESS_SIGNERS`): a `native-mac` device's own channel key, or, for a `web-cards` device, a key
//                   its passkey certified
//   certificate     `{ v, org, member, key, from, until }`: the member's passkey, with user verification, asserts over
//                   SHA-256(signingInput('smns-store-cert-v1', the certificate)). A browser of the hosted site makes
//                   `key` at each sign-in and cannot export it. The certificate names no device: the device is the
//                   member's one listed `web-cards` device whose passkey's credential made the assertion
//
// Two keys, two names: `press.key` names the press (the inbox's row, the cancel, the answer), and each line's `key` is
// the one its door applies it under. `bound` and the lines are the kind's own, signed with the rest and read by
// nothing here. Two times: `signed` is the signer's clock, inside the signature, and is what a press's age and a
// certificate's dates are judged by; `recorded` (`StoredPress`) is the hub's, outside it, and is the pressed time a
// door is given.
//
// `checkPress` is the proof and the age, the same function for the hub and for every machine. What needs the
// machine's own state is the machine's: that it read the org's state afresh on its present link (before which no press
// is checked at all), the member's standing, the read-only setting and the kind's switch.
import { isWebAuthnAssertion, type WebAuthnAssertion } from './action.ts';
import { canonicalize } from './canonical.ts';
import { isPublicKey, isSig, keyId, signInput, signingInput, verifyInput, type B64, type Sig, type SigningKey } from './keys.ts';
import { isIsoMillis, isMachineRef, isMemberId, type MemberId } from './names.ts';
import { sha256Hex } from './sha256.ts';
import {
  isStoreId,
  isStoreKey,
  isStoreKind,
  STORE_CERT_MAX_MS,
  STORE_CLOCK_MS,
  STORE_PRESS_MAX_AGE_MS,
  STORE_PRESS_MAX_BYTES,
  STORE_PRESS_MAX_FILES,
  STORE_PRESS_MAX_LINES,
} from './store.ts';
import { canonicalBytes, exactly, isHex64, isJsonObject, isListOf, isStoreText, type Hex64 } from './store-shape.ts';
import type { PressRefusal } from './store-answer.ts';
import { SIGNING_DOMAINS, type Device, type DeviceClass, type OrgState } from './types.ts';
import type { VerdictCode } from './verdict.ts';
import { verifyAssertion } from './webauthn.ts';

/** One line for the door, in the door's own shape, under the key the door applies it by. */
export type PressLine = { key: string; [field: string]: unknown };
export type PressCertificate = { v: 1; org: string; member: MemberId; key: B64; from: string; until: string };
export type CertifiedKey = { certificate: PressCertificate; assertion: WebAuthnAssertion };
export type Press = {
  v: 1;
  /** The press's own name at the hub and on the machine. */
  key: string;
  org: string;
  /** The machine's ref. */
  machine: string;
  member: MemberId;
  device: string;
  kind: string;
  /** Null for an act that names no record (a reply, a channel act). */
  record: string | null;
  /** What the owner was shown of the record, in the kind's own shape; null where the lines carry it all. */
  bound: Record<string, unknown> | null;
  lines: PressLine[];
  /** The files it brings, by their SHA-256. */
  bytes: Hex64[];
  /** The signer's clock. */
  signed: string;
  certified?: CertifiedKey;
  sig: Sig;
};
export type UnsignedPress = Omit<Press, 'sig' | 'certified'>;
/** A press as the hub hands it to its machine: `recorded` is the hub's clock when the press arrived. */
export type StoredPress = { press: Press; recorded: string };

/** A press's states at the hub, which moves a press between them and never judges it. */
export const PRESS_STATES = ['waiting', 'handed', 'answered'] as const;
export type PressState = (typeof PRESS_STATES)[number];

/**
 * How a device of each class signs a press: with its own channel key, or with a key its passkey certified. The table
 * names every class, so a class added later signs no press until it is given a row. A `web-cards` press may carry
 * every kind's acts, approvals and replies among them (the design's section 12); on a sealed channel, in a log event
 * and in an endorsement the class does what it did (channel.ts, `signerFor`, `isDevice`).
 */
export const PRESS_SIGNERS: Record<DeviceClass, 'device' | 'certified'> = { 'native-mac': 'device', 'web-cards': 'certified' };

export function isPressCertificate(value: unknown): value is PressCertificate {
  if (!exactly(value, ['v', 'org', 'member', 'key', 'from', 'until'])) return false;
  const { member, from, until } = value;
  if (value.v !== 1 || !isStoreText(value.org, 512) || typeof member !== 'string' || !isMemberId(member) || !isPublicKey(value.key) || !isIsoMillis(from) || !isIsoMillis(until)) return false;
  const length = Date.parse(until) - Date.parse(from);
  return length > 0 && length <= STORE_CERT_MAX_MS;
}

export function isCertifiedKey(value: unknown): value is CertifiedKey {
  return exactly(value, ['certificate', 'assertion']) && isPressCertificate(value.certificate) && isWebAuthnAssertion(value.assertion);
}

const isPressLine = (value: unknown): value is PressLine => isJsonObject(value) && isStoreKey(value.key);

/** A press's lines: one to `STORE_PRESS_MAX_LINES`, no line key twice. */
export function isPressLines(value: unknown): value is PressLine[] {
  return isListOf(value, STORE_PRESS_MAX_LINES, isPressLine, (line) => line.key) && value.length > 0;
}

const PRESS_KEYS = ['v', 'key', 'org', 'machine', 'member', 'device', 'kind', 'record', 'bound', 'lines', 'bytes', 'signed', 'sig'] as const;

/** A press in its exact shape and within its bounds: at least one line, no line key and no file twice. */
export function isPress(value: unknown): value is Press {
  if (!exactly(value, PRESS_KEYS, ['certified'])) return false;
  const { member, lines } = value;
  const shaped =
    value.v === 1 &&
    isStoreKey(value.key) &&
    isStoreText(value.org, 512) &&
    isMachineRef(value.machine) &&
    typeof member === 'string' &&
    isMemberId(member) &&
    isStoreText(value.device, 512) &&
    isStoreKind(value.kind) &&
    (value.record === null || isStoreId(value.record)) &&
    (value.bound === null || isJsonObject(value.bound)) &&
    isPressLines(lines) &&
    isListOf(value.bytes, STORE_PRESS_MAX_FILES, isHex64, (sha256) => sha256) &&
    isIsoMillis(value.signed) &&
    (value.certified === undefined || isCertifiedKey(value.certified)) &&
    isSig(value.sig);
  return shaped && isJsonObject(value) && canonicalBytes(value) <= STORE_PRESS_MAX_BYTES;
}

export function isStoredPress(value: unknown): value is StoredPress {
  return exactly(value, ['press', 'recorded']) && isPress(value.press) && isIsoMillis(value.recorded);
}

/** The press as its signature covers it: everything but `sig` and `certified`. */
function signedPart(press: object): Record<string, unknown> {
  const body: Record<string, unknown> = { ...press };
  delete body.sig;
  delete body.certified;
  return body;
}

/**
 * The fingerprint of a press: SHA-256, hexadecimal, of the canonical text its signature covers. A press's key is its
 * signer's to choose, so a key alone does not say which press it is: the hub takes a key once a machine and refuses a
 * second press under it at its intake, and a machine remembers each key it answered with this fingerprint. A press
 * handed under a known key with another fingerprint is neither applied nor answered with what the first was, which was
 * cut for another act and perhaps another member; it can exist only where the hub broke its own rule, and ends when
 * the hub expires it.
 */
export function pressFingerprint(press: UnsignedPress | Press): Hex64 {
  return sha256Hex(canonicalize(signedPart(press)));
}

/** `signingInput('smns-store-press-v1', the press without sig and certified)`. */
export function pressSigningInput(press: UnsignedPress | Press): Uint8Array<ArrayBuffer> {
  return signingInput(SIGNING_DOMAINS.storePress, signedPart(press));
}

/** SHA-256 of `signingInput('smns-store-cert-v1', certificate)`: the challenge its passkey's assertion is over. */
export async function certificateDigest(certificate: PressCertificate): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', signingInput(SIGNING_DOMAINS.storeCert, certificate)));
}

/** The press signed by `key`: a native device's channel key, or, with `certified`, the key that certificate names. */
export async function signPress(press: UnsignedPress, key: SigningKey, certified?: CertifiedKey): Promise<Press> {
  const sig = await signInput(pressSigningInput(press), key.privateKey, key.pub);
  return certified === undefined ? { ...press, sig } : { ...press, certified, sig };
}

export type CertifiedChecked = { ok: true; device: Device } | { ok: false; code: VerdictCode };
const uncertified = (code: VerdictCode): CertifiedChecked => ({ ok: false, code });

/**
 * A certified key checked against the org's state, and the device it resolves to. In order, each refusing with its
 * code: the shape, and dates that run forward for at most `STORE_CERT_MAX_MS` (`malformed`); the org is the state's
 * (`malformed`); the member is listed (`not-listed`); exactly one `web-cards` device of the member has a passkey with
 * the assertion's credential, no other device in the org lists that credential or that passkey's key, and it is
 * `device` where one is given (`unknown-signer`: the state holds device ids apart and not passkeys, so a passkey two
 * devices list, a member's or two members', resolves to none of them); the passkey's relying party is one
 * of `sites`, compared as the whole string and never as a suffix (`origin`); the assertion verifies against that
 * passkey for the origin `https://<rpId>`, over the certificate's digest, with user verification and no counter, since
 * a passkey an account syncs reports none (`verifyAssertion`'s codes); `at` is within the dates (`expired`).
 *
 * `sites` are the hosted site's hosts, which the verifier holds from its own settings: the hub from its deploy, a
 * machine from the hub's `store-ask`. The relying party in a listed record says where a passkey was made and nothing
 * of what it may do, and a passkey of the old phone page, made for one gesture an act, must certify nothing. A relying
 * party may be a parent of the page that made the passkey, a parent other deployments share, which is why a host is
 * matched whole.
 *
 * This proves that the passkey certified the key, and nothing about who presents the certificate: one rides every
 * press. A sign-in also has the certified key sign a challenge made for that sign-in.
 */
export async function checkCertified(certified: unknown, input: { state: OrgState; sites: readonly string[]; at: string; device?: string }): Promise<CertifiedChecked> {
  if (!isCertifiedKey(certified) || !isIsoMillis(input.at)) return uncertified('malformed');
  const { certificate, assertion } = certified;
  if (certificate.org !== input.state.org) return uncertified('malformed');
  const member = input.state.members.find((m) => m.id === certificate.member);
  if (member === undefined) return uncertified('not-listed');
  const found = member.devices.filter((d) => d.class === 'web-cards' && d.passkey?.credentialId === assertion.credentialId);
  const device = found.length === 1 ? found[0] : undefined;
  const passkey = device?.passkey;
  if (device === undefined || passkey === undefined || (input.device !== undefined && device.id !== input.device)) return uncertified('unknown-signer');
  const listed = input.state.members.flatMap((m) => m.devices).filter((d) => d.passkey !== undefined && (d.passkey.credentialId === passkey.credentialId || d.passkey.publicKey === passkey.publicKey));
  if (listed.length !== 1) return uncertified('unknown-signer');
  if (!input.sites.includes(passkey.rpId)) return uncertified('origin');
  const verdict = await verifyAssertion(assertion, passkey, `https://${passkey.rpId}`, await certificateDigest(certificate));
  if (!verdict.ok) return uncertified(verdict.code);
  if (input.at < certificate.from || input.at > certificate.until) return uncertified('expired');
  return { ok: true, device };
}

/** `too-new` is the check's alone: a clock catches up, so a machine sends no such refusal (store-answer.ts). */
export type PressChecked = { ok: true; device: Device } | { ok: false; refusal: PressRefusal | 'too-new'; detail?: VerdictCode };
const unproven = (detail: VerdictCode): PressChecked => ({ ok: false, refusal: 'not-proven', detail });

/**
 * Whether `press` is the act of the member it names, by the state the verifier holds, and the device that signed it.
 * In order, each refusing with its name: the shape and its bounds (`malformed`); the org and the machine (`not-here`);
 * `signed` against `now`, epoch milliseconds (`too-new` past `STORE_CLOCK_MS` ahead; `too-old` past
 * `STORE_PRESS_MAX_AGE_MS` back); the member, and the device listed for it (`not-proven`, `not-listed`); the signer
 * form the device's class has (`not-proven`, `unknown-signer`); for a certified key, that its certificate names the
 * press's org and member (`unknown-signer`) and `checkCertified` for the press's device, its dates judged at the
 * press's `signed` (`not-proven`, that check's code); the signature (`not-proven`, `unknown-signer` for another key
 * than the form's, `bad-signature`).
 *
 * A certificate's dates are judged at `signed`, so a press that waited at the hub past its certificate's end is still
 * the owner's. `arriving` is the hub's check of a press as a page sends it, and holds it to the present as well:
 * `signed` within `STORE_CLOCK_MS` of `now` either way, and the certificate good at `now` and at `signed` both, so the
 * hub takes no press its machine would refuse. The browser sets `signed`, so without it a browser whose certificate
 * ended could keep pressing, backdated, with no new gesture.
 */
export async function checkPress(press: unknown, input: { state: OrgState; machine: string; sites: readonly string[]; now: number; arriving?: boolean }): Promise<PressChecked> {
  const { state, now } = input;
  const arriving = input.arriving === true;
  if (!isPress(press)) return { ok: false, refusal: 'malformed' };
  if (press.org !== state.org || press.machine !== input.machine) return { ok: false, refusal: 'not-here' };
  const signed = Date.parse(press.signed);
  if (signed - now > STORE_CLOCK_MS) return { ok: false, refusal: 'too-new' };
  if (now - signed > (arriving ? STORE_CLOCK_MS : STORE_PRESS_MAX_AGE_MS)) return { ok: false, refusal: 'too-old' };
  const device = state.members.find((m) => m.id === press.member)?.devices.find((d) => d.id === press.device);
  if (device === undefined) return unproven('not-listed');
  const form = Object.hasOwn(PRESS_SIGNERS, device.class) ? PRESS_SIGNERS[device.class] : undefined;
  let pub: B64;
  if (form === 'device' && press.certified === undefined) {
    pub = device.channelPub;
  } else if (form === 'certified' && press.certified !== undefined) {
    const { certificate } = press.certified;
    if (certificate.org !== press.org || certificate.member !== press.member) return unproven('unknown-signer');
    const checked = await checkCertified(press.certified, { state, sites: input.sites, at: press.signed, device: device.id });
    if (!checked.ok) return unproven(checked.code);
    const present = new Date(now).toISOString();
    if (arriving && (present < certificate.from || present > certificate.until)) return unproven('expired');
    pub = certificate.key;
  } else {
    return unproven('unknown-signer');
  }
  if ((await keyId(pub)) !== press.sig.kid) return unproven('unknown-signer');
  if (!(await verifyInput(pressSigningInput(press), press.sig, pub))) return unproven('bad-signature');
  return { ok: true, device };
}
