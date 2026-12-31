// The endpoint's state directory, `<profile>/mawsd/endpoint/` (Interfaces §E): one owner, this module, which loads it
// whole at start and writes each file through `writeAtomic`. At start it refuses (`refusing`, said by `status()`;
// nothing remote is served) a directory or file that is a symlink, owned by another uid or more open than 0700 / 0600, or
// a file that doesn't hold its shape. The machine key and the grant ledger are present together or not at all (the remote
// layer's Decision Log 24): either alone means unenrolled, and it is moved aside to `stale-<time>/` with the enrollment
// record whose key it was, which `stale` reports once. A pending provisioning (`provisioning.json`, O14 M1) owns the
// directory until its write set is whole: while it is held nothing is moved aside, and the endpoint's start completes the
// set from it (provision.ts). `unenroll` takes the directory back to unenrolled: the private keys destroyed, their ids
// kept, the enrollment's other files moved to a `stale-<time>/` of its own (state/unenroll.ts).
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import {
  importSigningKey,
  isCertificates,
  isCertRetirement,
  isGrant,
  isListing,
  isMachineCert,
  isProjectsRecord,
  isRootTransition,
  isSigned,
  isSignedOrgState,
  isPressAnswer,
  isStoreList,
  keyId,
  type Certificates,
  type CertRetirement,
  type Grant,
  type Listing,
  type MachineCert,
  type PressAnswer,
  type ProjectsRecord,
  type RootTransition,
  type Signed,
  type SignedOrgState,
} from 'org-protocol';
import * as z from 'zod';
import { assertPrivateDirectory, PrivatePathError } from '@shared/host/private-path';
import { checkPrivateFile, removeFile, StateFileError, sweepTemporaries, syncDirectory, writeAtomic } from './files';
import { MESSAGE_FILES, MESSAGES, moveAnsweredAside, moveRecordsAside, moveStoreAside, removeMessagesDirectory, STALE_DIRECTORY, staleDirectories, unenrollDirectory } from './unenroll';
import type { ListBody } from '../store/list';
import { joinOwner, judgedOwner, ownerEvidence, OwnerNoteSchema, rememberOwner, type OwnerNote } from './owner-note';
import { FleetPaceSchema } from '../fleet/kept';

export const PERMISSION_MODES = ['plan', 'default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
/** A spawn's permission-mode ceiling, or `settings`: the machine's own `defaultMode` (sminos's policy, which this mirrors). */
export type Ceiling = PermissionMode | 'settings';

const custom = <T>(check: (value: unknown) => boolean) => z.custom<T>((value) => check(value));
const Iso = z.string().min(1);

const Jwk = custom<JsonWebKey>((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
const PinsSchema = z.strictObject({ roots: z.array(z.string().min(1)).min(1), recoveryPub: z.string().min(1) });

const MachineKeySchema = z.strictObject({ version: z.literal(1), keyId: z.string().min(1), jwk: Jwk, created: Iso });
const LedgerSchema = z.strictObject({
  version: z.literal(1),
  heldKeys: z.array(z.string().min(1)),
  grants: z.record(z.string(), custom<Signed<Grant>>((v) => isSigned(v, isGrant))),
  /** The highest grant version kept per member, whether or not that grant is still in force (grants.ts). */
  highWater: z.record(z.string(), z.number().int().nonnegative()),
});
export const EnrollmentSchema = z.strictObject({
  version: z.literal(1),
  state: z.enum(['hub-confirmed', 'org-listed']),
  name: z.string().min(1),
  ref: z.string().min(1),
  org: z.string().min(1),
  hub: z.string().min(1),
  enrollment: z.string().min(1),
  credentials: z.strictObject({ clientId: z.string().min(1), clientSecret: z.string().min(1) }),
  at: Iso,
  /** A delegated machine's certificate (enrollDelegated): it is listed once `verifyMachineCert` accepts it. */
  cert: custom<Signed<MachineCert>>((v) => isSigned(v, isMachineCert)).optional(),
});
const ChainEntrySchema = z.union([
  z.strictObject({ state: custom<SignedOrgState>(isSignedOrgState) }),
  z.strictObject({ transition: custom<Signed<RootTransition>>((v) => isSigned(v, isRootTransition)) }),
]);
export const OrgSchema = z.strictObject({
  version: z.literal(1),
  org: z.string().min(1),
  pinned: PinsSchema,
  /** Null until the first sync. */
  head: custom<SignedOrgState>(isSignedOrgState).nullable(),
  /**
   * The chain window ending at the head, in chain order (org-sync.ts). It lives in the head's own file so the two are
   * one commit: a rewind replaces states below the head, which a window written apart could show without the head.
   */
  chain: z.array(ChainEntrySchema),
  /**
   * The hash of every state adopted since the first sync, by version (`hashes[v - 1]`), kept past the window: what a
   * rewind's base must hash to once its state has aged out of `chain` (org-sync.ts).
   */
  hashes: z.array(z.string().min(1)),
  certificates: custom<Certificates>(isCertificates),
  acceptedTransitions: z.array(custom<RootTransition>(isRootTransition)),
  highWater: z.number().int().nonnegative(),
});
const PolicySchema = z.strictObject({ read_only: z.boolean(), ceiling: z.enum([...PERMISSION_MODES, 'settings']), allow_peer_rpc: z.boolean().optional() });
/**
 * Each listed session's last listing (listings.ts): its revision, when it was issued, the hash of its fields, and the
 * signed record itself, which each welcome sends again byte for byte (the hub takes a resend of what it holds, and
 * refuses a new signature at a revision it holds).
 */
const ListingsSchema = z.record(
  z.string().min(1),
  z.strictObject({ revision: z.number().int().positive(), issued: Iso, hash: z.string().min(1), record: custom<Signed<Listing>>((v) => isSigned(v, isListing)) }),
);

/**
 * The sessions whose pending count the hub was last told above 0 (notify.ts), with their project: after a restart, a
 * pending set that leaves one out is told `settled 0`, which the hub would otherwise never hear. `owed`: the session was
 * withdrawn while no connection was up, and its `settled 0` goes at the next welcome. `lane: 'B'`: the count is the
 * engine host's (its broker items), settled by the engine host's set rather than a project's from sminos.
 */
const NotifiedSchema = z.record(
  z.string().min(1),
  z.strictObject({ project: z.string().min(1), pending: z.number().int().positive(), owed: z.literal(true).optional(), lane: z.literal('B').optional() }),
);

/**
 * The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V16 to V19): what the hub
 * is known to hold of each sheet, by engine session, moved only at the hub's confirmation of the frame that told it (or at
 * a disposition that tells nothing), and the watch's backoff. `listing`: the listing id `told` is held under (null:
 * never told); `told`: the sheet's part of the number the hub holds for it; `sum`: that listing's whole number in its
 * last confirmed frame; `ids`: the questions counted, each kept while it is live; `stamp`: the record's stamp as of what
 * `told` and `ids` say (null: none was taken). `sheets` null: nothing kept yet, so the first whole set is the baseline,
 * counted without a push. A file of its own: `notified.json` is strict, and a build before this one would drop it whole
 * for a field it does not know. Absent, or not holding its shape, it is nothing kept (it refuses nothing).
 */
const SheetRetrySchema = z.strictObject({ of: z.string().min(1), at: z.number().int().nonnegative(), tries: z.number().int().nonnegative() });
const SheetCountedSchema = z.strictObject({
  v: z.literal(1),
  sheets: z
    .record(
      z.string().min(1),
      z.strictObject({ listing: z.string().min(1).nullable(), told: z.number().int().nonnegative(), sum: z.number().int().nonnegative(), ids: z.array(z.string().min(1)), stamp: z.string().min(1).nullable() }),
    )
    .nullable(),
  retry: SheetRetrySchema.nullable(),
});

/** A web-cards passkey's last signature counter, by credential id (M5): an assertion's must rise where it keeps one. */
const WebAuthnSchema = z.record(z.string().min(1), z.number().int().nonnegative());

/**
 * The DX1 org key sminos handed over on RL10 (M6), for outbound dual-coding and legacy events; or, once the org state
 * retires it (O14 M5a), its tombstone: `retired` the head's mark's time, `key` the bytes kept until `legacy purge`, so a
 * head that drops the mark makes them the key again (rl10/legacy.ts).
 */
const LegacyKeyText = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const LegacySchema = z.union([
  z.strictObject({ org: z.string().min(1), key: LegacyKeyText }),
  z.strictObject({ org: z.string().min(1), retired: Iso, key: LegacyKeyText.optional() }),
]);

/**
 * The host events (sminos's to-human store) taken from RL10 (M6), as each writer's highest `seq` per project: sminos
 * sends each writer's in `seq` order, and every welcome again the last 50, so one at or below the mark was taken before
 * and raises no second `wrote`, a restart of the endpoint's included.
 */
const HostsSchema = z.record(z.string().min(1), z.record(z.string().min(1), z.number().int().nonnegative()));

/**
 * P5 O12 M11: the lane B sessions a sminos record was seen for (rl10/members.ts's handed-off mark), by app session, and
 * by engine session for a record that could not be placed under its app session, after which the bridge from the
 * spine's `launchedBy` never applies to them. Not the enrollment's: an unenroll leaves it, so a later enrollment never
 * hands a session back to its spawner.
 */
/**
 * MAWS #974: each lane B session's join, engine session to app session (rl10/members.ts's kept joins), so a member with
 * no live row after the engine host's restart (one MAWS released to save memory) is joined as before it. A machine's own
 * fact, not the enrollment's. A file of its own; absent, or not holding its shape, it is nothing kept (it refuses nothing).
 */
const LaneBJoinsSchema = z.strictObject({ version: z.literal(1), joins: z.record(z.string().min(1), z.string().min(1)) });
/**
 * The hosted store's H8 (question/archived.ts): what the last read of the question kind found MAWS's index to hold of each
 * sheet's session, by storage session, kept current by the index's word while the spine is loaded. A machine's own fact,
 * as the joins above. A file of its own; absent, or not holding its shape, it is nothing kept: losing it costs one read.
 */
const SheetSessionsSchema = z.strictObject({ version: z.literal(1), sheets: z.record(z.string().min(1), z.strictObject({ keeper: z.string().min(1), session: z.string().min(1).nullable(), archived: z.boolean() })) });
const HandedOffSchema = z.strictObject({ version: z.literal(1), appSessionIds: z.array(z.string().min(1)), engineSessionIds: z.array(z.string().min(1)) });

/**
 * A delegated machine's delegation (O14 M1, Interfaces §B): its id, name prefix and private key, written by `provision`
 * before its redemption; it signs the certificate's retirement, and `retire` destroys it.
 */
const DelegationSchema = z.strictObject({ version: z.literal(1), id: z.string().regex(/^[0-9a-f]{32}$/), prefix: z.string().min(1), privateJwk: Jwk });

/**
 * A provisioning's durable record from its redemption until its write set is complete (O14 M1, Interfaces §B): the
 * hub's whole answer, the machine key, the signed certificate and the code's pins, written before the first
 * authenticated request, so the set is rebuilt from it alone and nothing is redeemed twice.
 */
const ProvisioningSchema = z.strictObject({
  version: z.literal(1),
  redeemed: z.strictObject({
    org: z.string().min(1),
    machine: z.string().min(1),
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
    enrollment: z.string().min(1),
    use: z.number().int().positive(),
  }),
  machineKey: z.strictObject({ keyId: z.string().min(1), jwk: Jwk }),
  cert: custom<Signed<MachineCert>>((v) => isSigned(v, isMachineCert)),
  pins: PinsSchema,
  hub: z.string().min(1),
});

/**
 * The authority RL10's kept records (`signatures/`, `inbound/`) were made under (O14 M1, review round 2): the org, its
 * hub and its recovery key, the org's identity as the org file's pins keep it (its roots rotate under the same recovery
 * key). Written with an enrollment's set; it outlives an unenroll with the records it names.
 */
const AuthoritySchema = z.strictObject({ version: z.literal(1), org: z.string().min(1), hub: z.string().min(1), recoveryPub: z.string().min(1) });

/**
 * The hosted store's sync (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1; src/endpoint/store/): for
 * each kind, its last finished list with the stamp it was made under, its holes (files a record may lack that are not
 * yet sent, each with every record naming it) and the backoff of a pass that keeps failing. `of` names the enrollment it was made under (the
 * authority, as `records-authority.json` names one, and the machine's ref): one made under another is nothing held, so
 * a list of the org before is never sent to the hub after. Absent, or not holding its shape, it is nothing held (it
 * refuses nothing): losing it costs one read.
 */
const Hex64Text = z.string().regex(/^[0-9a-f]{64}$/);
const isListBody = (value: unknown): value is ListBody =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !('v' in value) && !('link' in value) && !('list' in value) && isStoreList({ ...value, v: 1, link: 1, list: 1 });
const StoreOfSchema = z.strictObject({ org: z.string().min(1), hub: z.string().min(1), recoveryPub: z.string().min(1), ref: z.string().min(1) });
const StoreSyncedSchema = z.strictObject({
  v: z.literal(1),
  of: StoreOfSchema,
  kinds: z.record(
    z.string().min(1),
    z.strictObject({
      held: z.strictObject({ stamp: z.string(), list: custom<ListBody>(isListBody) }).nullable(),
      holes: z.record(Hex64Text, z.strictObject({ size: z.number().int().nonnegative(), records: z.array(z.strictObject({ id: z.string().min(1), digest: Hex64Text })).min(1), lacked: z.boolean() })),
      retry: z.strictObject({ of: z.string().nullable(), at: z.number().int().nonnegative(), tries: z.number().int().positive(), what: z.enum(['pass', 'read']) }).nullable(),
    }),
  ),
});

/**
 * Fleet View's reader (FV2, src/endpoint/fleet/kept.ts): the pace and the copies it keeps, made under one enrollment (`of`,
 * as `store-synced.json`). Absent, or not holding its shape, it is nothing held: losing it costs one read.
 */
const FleetKeptSchema = FleetPaceSchema.extend({ of: StoreOfSchema });

/**
 * The hosted store's record of answers (the H2 plan, M3; src/endpoint/store/answered.ts): each press this machine
 * answered, by its key, with the answer's parts as they were sent and when the hub confirmed each. A press in shape is
 * kept with its fingerprint, kind, record and signing time, and its lines whose verdict follows (null: not read yet); one
 * out of shape with the hub's time alone. Made under one enrollment (`of`, as `store-synced.json`). It is a journal: once
 * the hub holds a receipt, the lines still owed a verdict are known only here, so one that does not hold its shape is
 * moved aside, never written over.
 */
/** The longest `about` an answered entry keeps (a kind's words for what its receipt is about). */
export const ANSWER_ABOUT_MAX = 256;
const AnsweredPartSchema = z.strictObject({ answer: custom<PressAnswer>(isPressAnswer), confirmed: z.number().int().nonnegative().nullable() });
// `heldBack`: the hub hands another press under the key, so nothing of the entry is sent while it does (road.ts);
// `about`: what the kind said its receipt is about, which its `leaves` is asked of before each send (store/kind.ts)
const AnsweredEntrySchema = z.union([
  z.strictObject({ fingerprint: Hex64Text, kind: z.string().min(1), record: z.string().min(1).nullable(), signed: z.string().min(1), first: AnsweredPartSchema, lines: z.record(z.string().min(1), AnsweredPartSchema.nullable()), heldBack: z.literal(true).optional(), about: z.string().min(1).max(ANSWER_ABOUT_MAX).optional() }),
  z.strictObject({ shapeless: z.literal(true), recorded: z.string().min(1), first: AnsweredPartSchema, heldBack: z.literal(true).optional() }),
]);
/**
 * Each part where it belongs: an entry's parts name its key; its first is a refusal or a receipt, a shapeless entry's a
 * refusal; a line's part is that line's verdict; only a receipt is owed verdicts. Each part alone can hold its guard and
 * still sit where nothing sends it right (a receipt for a press out of shape, a verdict as a first answer).
 */
function answeredCoherent(presses: Record<string, z.infer<typeof AnsweredEntrySchema>>): boolean {
  return Object.entries(presses).every(([key, entry]) => {
    const first = entry.first.answer;
    if (first.key !== key || first.part === 'verdict') return false;
    if ('shapeless' in entry) return first.part === 'refusal';
    const lines = Object.entries(entry.lines);
    if (lines.length > 0 && first.part !== 'receipt') return false;
    return lines.every(([line, part]) => part === null || (part.answer.part === 'verdict' && part.answer.key === key && part.answer.line === line));
  });
}
const StoreAnsweredSchema = z
  .strictObject({ v: z.literal(1), of: StoreOfSchema, presses: z.record(z.string().min(1), AnsweredEntrySchema) })
  .refine((file) => answeredCoherent(file.presses), 'a part is not where it belongs');

/**
 * An enrollment under way (RW11 H3; attempt.ts): its key, its credential and what the state that lists it will leave. The
 * MAC is the one posted with the key (the pairing secret it was made under is not here); `code` is the code's digest, by
 * which the same code entered again goes on with this attempt. `chain` is the org's state where the machine's own `org.json`
 * is of none or of another org, and `owner` what the states read for it, those no longer kept too, said of who owns
 * the machine (owner-note.ts). `taken` marks the change begun: from there the set is written from this file alone.
 */
const AttemptSchema = z.strictObject({
  version: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  ref: z.string().min(1),
  org: z.string().min(1),
  hub: z.string().min(1),
  credentials: z.strictObject({ clientId: z.string().min(1), clientSecret: z.string().min(1) }),
  pins: PinsSchema,
  machineKey: z.strictObject({ keyId: z.string().min(1), jwk: Jwk, created: Iso }),
  mac: z.string().min(1),
  code: Hex64Text,
  at: Iso,
  posted: Iso.optional(),
  chain: OrgSchema.optional(),
  owner: OwnerNoteSchema.optional(),
  taken: z.strictObject({ at: Iso, grants: z.boolean() }).optional(),
});

/**
 * RW11 H3: the org's state dropped the machine (`at`, its version), under the enrollment it then had. Written before that
 * state is, and before the grants end; `told`, the hub heard that it is on disk. It speaks for that enrollment alone, and
 * only while the head doesn't list the ref: a recovery may say that the state was forged. Not one of the enrollment's set:
 * a build before this one leaves it be.
 */
export const RemovedSchema = z.strictObject({ version: z.literal(1), enrollment: z.string().min(1), at: z.number().int().positive(), told: z.boolean() });

/** `retire`'s durable record (O14 M1, Interfaces §B): the same signed record and `notAfter` on every rerun. */
const RetirementSchema = z.strictObject({
  version: z.literal(1),
  record: custom<Signed<CertRetirement>>((v) => isSigned(v, isCertRetirement)),
  posted: z.boolean(),
  deleted: z.boolean(),
});

/**
 * The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §H): the machine's own projects
 * record and what it was made from (projects.ts). `indexId` the index the statements were last read from (null before
 * the first read); `sminosLocations` whether the last sminos on RL10 advertised `locations`; `record` the last one signed;
 * `statements` every row's stored statement whole, which a rebuilt index takes back; `locations` the org frame's
 * `locations` as sminos was last told them, whole with their `gen` (M9's review 1, F2: one value, never rebuilt from a
 * record and statements that a signing hold may have left apart).
 */
const AnchorSchema = z.strictObject({ dev: z.string().min(1), ino: z.string().min(1), birth: z.string().min(1) });
const KeptStatementSchema = z.strictObject({
  path: z.string().min(1),
  minted: z.string().min(1).nullable(),
  linked: z.string().min(1).nullable(),
  anchor: AnchorSchema.nullable(),
  name: z.string(),
  nameRev: z.number().int().positive().nullable(),
  hidden: z.boolean(),
});
const ProjectsKeptSchema = z.strictObject({
  version: z.literal(1),
  indexId: z.string().min(1).nullable(),
  sminosLocations: z.boolean(),
  record: custom<Signed<ProjectsRecord>>((v) => isSigned(v, isProjectsRecord)).nullable(),
  statements: z.array(KeptStatementSchema),
  locations: z
    .strictObject({
      gen: z.number().int().positive(),
      at: z.array(
        z.strictObject({
          path: z.string().min(1),
          project: z.string().min(1),
          hub: z.literal(false).optional(),
          stated: z.enum(['minted', 'linked']).optional(),
          anchor: AnchorSchema.optional(),
          state: z.enum(['missing', 'replaced']).optional(),
        }),
      ),
    })
    .nullable(),
});
/**
 * The other machines' projects records the endpoint verified and keeps (projects-held.ts), by machine ref: each one's
 * newest, with its mark (its revision, the hash of its canonical form, the key id that signed it).
 */
const ProjectsHeldSchema = z.strictObject({
  version: z.literal(1),
  machines: z.record(
    z.string().min(1),
    z.strictObject({ revision: z.number().int().positive(), hash: z.string().min(1), keyId: z.string().min(1), record: custom<Signed<ProjectsRecord>>((v) => isSigned(v, isProjectsRecord)) }),
  ),
});

export type MachineKeyFile = z.infer<typeof MachineKeySchema>;
export type LedgerFile = z.infer<typeof LedgerSchema>;
export type EnrollmentFile = z.infer<typeof EnrollmentSchema>;
export type OrgFile = z.infer<typeof OrgSchema>;
export type PolicyFile = z.infer<typeof PolicySchema>;
export type ListingsFile = z.infer<typeof ListingsSchema>;
export type NotifiedFile = z.infer<typeof NotifiedSchema>;
export type SheetCountedFile = z.infer<typeof SheetCountedSchema>;
export type StoreSyncedFile = z.infer<typeof StoreSyncedSchema>;
/** The enrollment a store file was made under: its authority and the machine's ref. */
export type StoreOf = StoreSyncedFile['of'];
export type StoreAnsweredFile = z.infer<typeof StoreAnsweredSchema>;
export type FleetKeptFile = z.infer<typeof FleetKeptSchema>;
export type WebAuthnFile = z.infer<typeof WebAuthnSchema>;
export type LegacyFile = z.infer<typeof LegacySchema>;
export type HostsFile = z.infer<typeof HostsSchema>;
export type SheetSessions = z.infer<typeof SheetSessionsSchema>['sheets'];
export type HandedOffFile = z.infer<typeof HandedOffSchema>;
export type DelegationFile = z.infer<typeof DelegationSchema>;
export type ProvisioningFile = z.infer<typeof ProvisioningSchema>;
export type AttemptFile = z.infer<typeof AttemptSchema>;
export type RemovedFile = z.infer<typeof RemovedSchema>;
export type RetirementFile = z.infer<typeof RetirementSchema>;
export type ProjectsKeptFile = z.infer<typeof ProjectsKeptSchema>;
export type ProjectsHeldFile = z.infer<typeof ProjectsHeldSchema>;
/** The kept file before anything was kept. */
export const NO_PROJECTS_KEPT: ProjectsKeptFile = { version: 1, indexId: null, sminosLocations: false, record: null, statements: [], locations: null };
export type Authority = Omit<z.infer<typeof AuthoritySchema>, 'version'>;
export type ChainEntry = z.infer<typeof ChainEntrySchema>;

/** The state's files by role (presence.ts names the enrollment's among them for mawsd, which reads none). */
export const FILES = {
  machineKey: 'machine-key.json',
  ledger: 'grants.json',
  enrollment: 'enrollment.json',
  org: 'org.json',
  policy: 'policy.json',
  legacy: 'legacy.json',
  listings: 'listings.json',
  notified: 'notified.json',
  sheetCounted: 'sheet-counted.json', // the question sheet's C6.3: what the hub holds of each sheet
  storeSynced: 'store-synced.json', // the hosted store's H2: what the sync holds of each kind
  storeAnswered: 'store-answered.json', // the hosted store's H2: what this machine answered of each press
  fleetKept: 'fleet-kept.json', // Fleet View's FV2: the reader's pace and copies
  webauthn: 'webauthn.json',
  hosts: 'hosts.json',
  delegation: 'delegation.json',
  provisioning: 'provisioning.json',
  attempt: 'attempt.json', // RW11 H3: an enrollment under way, and nothing else's
  removed: 'removed.json', // RW11 H3: the org dropped the machine
  retirement: 'retirement.json',
  authority: 'records-authority.json',
  handedOff: 'handed-off.json', // P5 O12 M11
  laneBJoins: 'lane-b-joins.json', // MAWS #974
  sheetSessions: 'sheet-sessions.json', // the hosted store's H8
  projects: 'projects.json', // the project registry: the machine's own record and its statements
  projectsHeld: 'projects-held.json', // the project registry: the other machines' records
} as const;

type Options = { uid?: number; now?: () => number; log?: (line: string) => void };

export class EndpointState {
  /** Why the state is refused (`state-<reason>`), or null. No path: the log line names it. */
  readonly refusing: string | null;
  /** The key or the ledger was found alone at this start and moved aside. */
  readonly stale: boolean;
  #machineKey: MachineKeyFile | null = null;
  #ledger: LedgerFile | null = null;
  #enrollment: EnrollmentFile | null = null;
  #ownerNote: OwnerNote = null;
  get ownerNote(): OwnerNote { return this.#ownerNote; }
  #org: OrgFile | null = null;
  #policy: PolicyFile | null = null;
  #listings: ListingsFile = {};
  #notified: NotifiedFile = {};
  #sheetCounted: SheetCountedFile | null = null;
  /** Read at its first use (by the store's engine, which exists only where a kind was given); undefined until then. */
  #storeSynced: StoreSyncedFile | null | undefined = undefined;
  /** The same for the record of answers. */
  #storeAnswered: StoreAnsweredFile | null | undefined = undefined;
  /** The same for Fleet View's reader (read only where its kinds are on). */
  #fleetKept: FleetKeptFile | null | undefined = undefined;
  #uid: number | undefined = undefined;
  #log: (line: string) => void = () => {};
  #now: () => number = Date.now;
  #webauthn: WebAuthnFile = {};
  #legacy: LegacyFile | null = null;
  #hosts: HostsFile = {};
  #handedOff: Omit<HandedOffFile, 'version'> = { appSessionIds: [], engineSessionIds: [] }; // P5 O12 M11
  #laneBJoins: Record<string, string> = {}; // MAWS #974
  /** Read at its first use, as the store's files are (by the question kind, where it is on). */
  #sheetSessions: SheetSessions | null | undefined = undefined;
  #delegation: DelegationFile | null = null;
  #provisioning: ProvisioningFile | null = null;
  #retirement: RetirementFile | null = null;
  #attempt: AttemptFile | null = null;
  #removed: RemovedFile | null = null;
  #authority: Authority | null = null;
  #projects: ProjectsKeptFile = NO_PROJECTS_KEPT;
  #projectsHeld: ProjectsHeldFile['machines'] = {};

  private constructor(
    readonly dir: string,
    refusing: string | null,
    stale: boolean,
  ) {
    this.refusing = refusing;
    this.stale = stale;
  }

  static open(dir: string, options: Options = {}): EndpointState {
    const log = options.log ?? (() => {});
    const refuse = (reason: string, message: string) => {
      log(`endpoint: refusing its state: ${message}`);
      return new EndpointState(dir, `state-${reason.replace(/_/g, '-')}`, false);
    };
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      assertPrivateDirectory(dir, { uid: options.uid });
      sweepTemporaries(dir);
      const read = <T>(name: string, schema: z.ZodType<T>): T | null => {
        if (!checkPrivateFile(join(dir, name), options.uid)) return null;
        const parsed = schema.safeParse(parseJson(fs.readFileSync(join(dir, name), 'utf8')));
        if (!parsed.success) throw new StateFileError(join(dir, name), 'malformed', 'does not hold its shape');
        return parsed.data;
      };
      const machineKey = read(FILES.machineKey, MachineKeySchema);
      const ledger = read(FILES.ledger, LedgerSchema);
      const enrollment = read(FILES.enrollment, EnrollmentSchema);
      const org = read(FILES.org, OrgSchema);
      const policy = read(FILES.policy, z.preprocess((value) => {
        if (typeof value === 'object' && value !== null && 'allow_peer_rpc' in value && typeof value.allow_peer_rpc !== 'boolean') {
          return { ...value, read_only: true, allow_peer_rpc: false };
        }
        return value;
      }, PolicySchema));
      const listings = read(FILES.listings, ListingsSchema);
      const notified = read(FILES.notified, NotifiedSchema);
      // C6.3: kept by this module alone; one that does not hold its shape is nothing kept, never a refusal
      const sheetCounted = checkPrivateFile(join(dir, FILES.sheetCounted), options.uid) ? (SheetCountedSchema.safeParse(parseJson(fs.readFileSync(join(dir, FILES.sheetCounted), 'utf8'))).data ?? null) : null;
      const webauthn = read(FILES.webauthn, WebAuthnSchema);
      const legacy = read(FILES.legacy, LegacySchema);
      const hosts = read(FILES.hosts, HostsSchema);
      const handedOff = read(FILES.handedOff, HandedOffSchema);
      const laneBJoins = checkPrivateFile(join(dir, FILES.laneBJoins), options.uid) ? (LaneBJoinsSchema.safeParse(parseJson(fs.readFileSync(join(dir, FILES.laneBJoins), 'utf8'))).data ?? null) : null; // MAWS #974
      const delegation = read(FILES.delegation, DelegationSchema);
      const provisioning = read(FILES.provisioning, ProvisioningSchema);
      const retirement = read(FILES.retirement, RetirementSchema);
      const authority = read(FILES.authority, AuthoritySchema);
      // an attempt is beside the machine in force: one this build cannot read is no reason to refuse that
      const attempt = checkPrivateFile(join(dir, FILES.attempt), options.uid) ? (AttemptSchema.safeParse(parseJson(fs.readFileSync(join(dir, FILES.attempt), 'utf8'))).data ?? null) : null;
      const removed = checkPrivateFile(join(dir, FILES.removed), options.uid) ? (RemovedSchema.safeParse(parseJson(fs.readFileSync(join(dir, FILES.removed), 'utf8'))).data ?? null) : null;
      const projects = read(FILES.projects, ProjectsKeptSchema);
      const projectsHeld = read(FILES.projectsHeld, ProjectsHeldSchema);

      const note = rememberOwner(dir, enrollment, org);
      // A pending provisioning's set, or a taken attempt's, may be half written: it is completed from its record, never moved aside.
      const alone = provisioning === null && attempt?.taken === undefined && (machineKey === null) !== (ledger === null);
      const state = new EndpointState(dir, null, alone);
      if (alone) {
        const aside = join(dir, STALE_DIRECTORY(options.now?.() ?? Date.now()));
        fs.mkdirSync(aside, { mode: 0o700 });
        for (const name of [FILES.machineKey, FILES.ledger, FILES.enrollment]) {
          if (fs.existsSync(join(dir, name))) fs.renameSync(join(dir, name), join(aside, name));
        }
        syncDirectory(dir);
        log(`endpoint: the machine key and the grant ledger were not found together; moved aside to ${aside}, unenrolled`);
      } else {
        state.#machineKey = machineKey;
        state.#ledger = ledger;
        state.#enrollment = enrollment;
      }
      state.#ownerNote = note;
      state.#org = org;
      state.#policy = policy;
      state.#listings = listings ?? {};
      state.#notified = notified ?? {};
      state.#sheetCounted = sheetCounted;
      state.#uid = options.uid;
      state.#log = log;
      if (options.now !== undefined) state.#now = options.now;
      state.#webauthn = webauthn ?? {};
      state.#legacy = legacy;
      state.#hosts = hosts ?? {};
      if (handedOff !== null) state.#handedOff = { appSessionIds: handedOff.appSessionIds, engineSessionIds: handedOff.engineSessionIds };
      if (laneBJoins !== null) state.#laneBJoins = laneBJoins.joins; // MAWS #974
      state.#delegation = delegation;
      state.#provisioning = provisioning;
      state.#retirement = retirement;
      state.#attempt = attempt;
      state.#removed = removed;
      state.#authority = authority === null ? null : { org: authority.org, hub: authority.hub, recoveryPub: authority.recoveryPub };
      state.#projects = projects ?? NO_PROJECTS_KEPT;
      state.#projectsHeld = projectsHeld?.machines ?? {};
      return state;
    } catch (error) {
      if (error instanceof PrivatePathError || error instanceof StateFileError) return refuse(error.reason, error.message);
      throw error;
    }
  }

  /** The key, the ledger and the enrollment record are all held. */
  get enrolled(): boolean {
    return this.#machineKey !== null && this.#ledger !== null && this.#enrollment !== null;
  }
  get machineKey(): MachineKeyFile | null {
    return this.#machineKey;
  }
  get ledger(): LedgerFile | null {
    return this.#ledger;
  }
  get enrollment(): EnrollmentFile | null {
    return this.#enrollment;
  }
  get org(): OrgFile | null {
    return this.#org;
  }
  get policy(): PolicyFile | null {
    return this.#policy;
  }
  /** Whether the DX1 org key is held in use (a tombstone's kept bytes are not). */
  get legacy(): boolean {
    return this.#legacy !== null && !('retired' in this.#legacy);
  }
  /** Whether `legacy.json` is the tombstone of a key the org state retired (O14 M5a). */
  get legacyRetired(): boolean {
    return this.#legacy !== null && 'retired' in this.#legacy;
  }
  /** The DX1 org key in use and its org, or null: none held, or its tombstone (never logged, never sent on). */
  get legacyKey(): { org: string; key: string } | null {
    return this.#legacy === null || 'retired' in this.#legacy ? null : this.#legacy;
  }
  /** `legacy.json` as held: the key and its org, its tombstone, or null (never logged, never sent on). */
  get legacyFile(): LegacyFile | null {
    return this.#legacy;
  }
  /** The delegation a delegated machine provisioned under (never logged, never sent on), or null. */
  get delegation(): DelegationFile | null {
    return this.#delegation;
  }
  /** A provisioning whose write set is not yet complete, or null. */
  get provisioning(): ProvisioningFile | null {
    return this.#provisioning;
  }
  /** The enrollment under way (never logged, never sent on), or null. */
  get attempt(): AttemptFile | null {
    return this.#attempt;
  }
  /** The org dropped the machine under the enrollment it holds, and the head still doesn't list it; else null (RW11 H3). */
  get removed(): RemovedFile | null {
    const [removed, enrollment, head] = [this.#removed, this.#enrollment, this.#org?.head ?? null];
    if (removed === null || enrollment === null || head === null || removed.enrollment !== enrollment.enrollment) return null;
    return head.state.machines.some((m) => m.ref === enrollment.ref) ? null : removed;
  }
  /** `retire`'s record while a retirement is under way, or null. */
  get retirement(): RetirementFile | null {
    return this.#retirement;
  }
  /** Each project's host writers' highest taken `seq`; empty when none was taken. */
  get hosts(): HostsFile {
    return this.#hosts;
  }
  /** P5 O12 M11: the lane B sessions handed off to sminos's records; empty when none was. */
  get handedOff(): Omit<HandedOffFile, 'version'> {
    return this.#handedOff;
  }
  /** Each listed session's last listing; empty when none was made. */
  get listings(): ListingsFile {
    return this.#listings;
  }
  /** The sessions whose pending count the hub was last told above 0; empty when none. */
  get notified(): NotifiedFile {
    return this.#notified;
  }
  /** C6.3: what the hub is known to hold of each sheet, and the watch's backoff; null when nothing was kept (or it did not parse). */
  get sheetCounted(): SheetCountedFile | null {
    return this.#sheetCounted;
  }
  /** The enrollment a store file is made under now: the enrollment's authority and its ref; null while none is held. */
  storeOf(): StoreOf | null {
    const authority = this.#enrolledAuthority();
    return authority === null || this.#enrollment === null ? null : { ...authority, ref: this.#enrollment.ref };
  }
  /** What the hosted store's sync holds of each kind, where it was made under `of`; null otherwise (or when nothing is). */
  storeSynced(of: StoreOf): StoreSyncedFile['kinds'] | null {
    const held = this.#readStoreSynced();
    return held !== null && sameStoreOf(held.of, of) ? held.kinds : null;
  }

  /**
   * `store-synced.json`, read once. It is read apart from the state's opening, and only where the store's engine asks:
   * an endpoint given no kind never reads it, and one that cannot be read safely (not private, not a regular file, out
   * of shape) is nothing held, never a refusal of the state; losing it costs one read.
   */
  #readStoreSynced(): StoreSyncedFile | null {
    if (this.#storeSynced !== undefined) return this.#storeSynced;
    const path = join(this.dir, FILES.storeSynced);
    try {
      this.#storeSynced = checkPrivateFile(path, this.#uid) ? (StoreSyncedSchema.safeParse(parseJson(fs.readFileSync(path, 'utf8'))).data ?? null) : null;
    } catch {
      this.#storeSynced = null;
    }
    return this.#storeSynced;
  }
  /** What Fleet View's reader kept, where it was made under `of`; null otherwise (or when nothing is, or it is out of shape). */
  fleetKept(of: StoreOf): FleetKeptFile | null {
    if (this.#fleetKept === undefined) {
      const path = join(this.dir, FILES.fleetKept);
      try {
        this.#fleetKept = checkPrivateFile(path, this.#uid) ? (FleetKeptSchema.safeParse(parseJson(fs.readFileSync(path, 'utf8'))).data ?? null) : null;
      } catch {
        this.#fleetKept = null;
      }
    }
    const held = this.#fleetKept;
    return held !== null && sameStoreOf(held.of, of) ? held : null;
  }
  /** What the hosted store answered of each press, where it was made under `of`; null otherwise (or when nothing is). */
  storeAnswered(of: StoreOf): StoreAnsweredFile['presses'] | null {
    const held = this.#readStoreAnswered();
    return held !== null && sameStoreOf(held.of, of) ? held.presses : null;
  }

  /**
   * `store-answered.json`, read once, where the store's engine asks. One that cannot be read safely or does not hold its
   * shape is moved aside under a `stale-` name and logged, never written over: it may hold the verdicts still owed.
   */
  #readStoreAnswered(): StoreAnsweredFile | null {
    if (this.#storeAnswered !== undefined) return this.#storeAnswered;
    const path = join(this.dir, FILES.storeAnswered);
    let parsed: StoreAnsweredFile | null = null;
    let present: boolean;
    try {
      present = checkPrivateFile(path, this.#uid);
      if (present) parsed = StoreAnsweredSchema.safeParse(parseJson(fs.readFileSync(path, 'utf8'))).data ?? null;
    } catch {
      present = fs.existsSync(path);
    }
    if (present && parsed === null) {
      try {
        const aside = moveAnsweredAside(this.dir, this.#now());
        this.#log(`endpoint: store-answered.json does not hold its shape; moved aside to ${aside}, and nothing of it is held`);
      } catch (error) {
        this.#log(`endpoint: store-answered.json does not hold its shape and could not be moved aside (${(error as Error).message}); nothing of it is held`);
      }
    }
    this.#storeAnswered = parsed;
    return parsed;
  }
  /** Each web-cards credential's last signature counter; empty when none was seen. */
  get webauthn(): WebAuthnFile {
    return this.#webauthn;
  }
  /** The project registry's kept file: the machine's own record and its statements (`NO_PROJECTS_KEPT` when none was kept). */
  get projects(): ProjectsKeptFile {
    return this.#projects;
  }
  /** The other machines' projects records held, by ref; empty when none is. */
  get projectsHeld(): ProjectsHeldFile['machines'] {
    return this.#projectsHeld;
  }

  setMachineKey(value: MachineKeyFile): void {
    this.#write(FILES.machineKey, MachineKeySchema.parse(value));
    this.#machineKey = value;
  }
  setLedger(value: LedgerFile): void {
    this.#write(FILES.ledger, LedgerSchema.parse(value));
    this.#ledger = value;
  }
  setEnrollment(value: EnrollmentFile): void {
    this.#refuseWrites();
    this.#ownerNote = rememberOwner(this.dir, EnrollmentSchema.parse(value), this.#org);
    this.#write(FILES.enrollment, value);
    this.#enrollment = value;
  }
  // open() is synchronous. Finish judging the kept certificates before the
  // first claim, replacement or unenrollment, including on a first upgrade.
  #evidence?: { org: OrgFile; enrollment: EnrollmentFile; facts: Awaited<ReturnType<typeof ownerEvidence>> };
  async checkedOwners() {
    for (;;) {
      const { org, enrollment } = this;
      if (!org?.head || !enrollment) return null;
      if (this.#evidence?.org === org && this.#evidence.enrollment === enrollment) return this.#evidence.facts;
      const facts = await ownerEvidence(org, enrollment);
      if (org !== this.org || enrollment !== this.enrollment) continue; // judged for what is held when it ends
      const note = rememberOwner(this.dir, enrollment, org, undefined, facts.claims);
      if (JSON.stringify(note) !== JSON.stringify(this.#ownerNote)) this.#ownerNote = note;
      this.#evidence = { org, enrollment, facts };
      return facts;
    }
  }

  /**
   * Writes what an adoption made of the org file held as it began. It runs in the adoptions' queue, as an enrollment's
   * writes do, so the org file stands; the enrollment's listing marker is written outside it, in answer to the head
   * before, and the owners are then judged again under the record as it is. `first` and `told` run in the step that writes,
   * before and after it: what has to be on disk no later than the state is, and nobody meets the head before those who
   * follow it.
   */
  async adoptOrg(value: OrgFile, beforePruning?: SignedOrgState[], told: () => void = () => {}, first: () => void = () => {}): Promise<void> {
    const { org } = this;
    for (;;) {
      const before = (await this.checkedOwners()) ?? (org?.head ? await ownerEvidence(org, {}) : null);
      const { enrollment } = this;
      const facts = await ownerEvidence(value, enrollment ?? {}, beforePruning);
      if (org !== this.org) throw new Error('the org file changed while an org state was adopted onto it');
      if (enrollment !== this.enrollment) continue;
      this.#judgeAttempt(org, before?.claims);
      this.#judgeAttempt(value, facts.claims, beforePruning);
      first();
      this.setOrg(value, beforePruning, facts.claims);
      return told();
    }
  }

  /**
   * RW11 H3: an attempt on this same org file is judged by the enrollment in force (`rememberOwner`), but where there is
   * none, or one by another name or ref: then for itself, and what was said stays with it until its enrollment is in force.
   */
  #judgeAttempt(org: OrgFile | null, claims?: Awaited<ReturnType<typeof ownerEvidence>>['claims'], states?: SignedOrgState[]): void {
    const [a, now] = [this.#attempt, this.#enrollment];
    if (a === null || a.chain !== undefined || (now?.org === a.org && now.ref === a.ref && now.name === a.name)) return;
    const owner = judgedOwner(a.owner ?? null, a, org, states, claims);
    if (owner !== null && owner !== a.owner) this.setAttempt({ ...a, owner });
  }
  /** Of an attempt whose change has begun: the machine's, though a write of the change failed. */
  #joinAttempt(): void {
    if (this.#attempt?.taken !== undefined && this.#attempt.owner !== undefined) this.joinOwner(this.#attempt.owner);
  }

  joinOwner(said: OwnerNote): void {
    this.#refuseWrites();
    this.#ownerNote = joinOwner(this.dir, said);
  }

  setOrg(value: OrgFile, beforePruning?: SignedOrgState[], claims?: Awaited<ReturnType<typeof ownerEvidence>>['claims']): void {
    this.#refuseWrites();
    const checked = OrgSchema.parse(value);
    this.#ownerNote = rememberOwner(this.dir, this.#enrollment, checked, beforePruning, claims);
    this.#write(FILES.org, checked);
    this.#org = value;
  }
  setPolicy(value: PolicyFile): void {
    this.#write(FILES.policy, PolicySchema.parse(value));
    this.#policy = value;
  }
  setListings(value: ListingsFile): void {
    this.#write(FILES.listings, ListingsSchema.parse(value));
    this.#listings = value;
  }
  setNotified(value: NotifiedFile): void {
    this.#write(FILES.notified, NotifiedSchema.parse(value));
    this.#notified = value;
  }
  setSheetCounted(value: SheetCountedFile): void {
    this.#write(FILES.sheetCounted, SheetCountedSchema.parse(value));
    this.#sheetCounted = value;
  }
  /** Writes what the hosted store's sync holds, made under `of`, which must be the enrollment held now (`storeOf`). */
  setStoreSynced(of: StoreOf, kinds: StoreSyncedFile['kinds']): void {
    const now = this.storeOf();
    if (now === null || !sameStoreOf(now, of)) throw new Error('store-synced.json is not written: it was made under another enrollment than the one held');
    const value = StoreSyncedSchema.parse({ v: 1, of, kinds });
    this.#write(FILES.storeSynced, value);
    this.#storeSynced = value;
  }
  /** Writes what Fleet View's reader keeps, made under its `of`, which must be the enrollment held now (`storeOf`). */
  setFleetKept(value: FleetKeptFile): void {
    const now = this.storeOf();
    if (now === null || !sameStoreOf(now, value.of)) throw new Error('fleet-kept.json is not written: it was made under another enrollment than the one held');
    const parsed = FleetKeptSchema.parse(value);
    this.#write(FILES.fleetKept, parsed);
    this.#fleetKept = parsed;
  }
  /**
   * Writes what the hosted store answered, made under `of`, which must be the enrollment held now (`storeOf`). A file
   * that could not be read is never written over: it was moved aside when it was read, and if that failed nothing is
   * written.
   */
  setStoreAnswered(of: StoreOf, presses: StoreAnsweredFile['presses']): void {
    const now = this.storeOf();
    if (now === null || !sameStoreOf(now, of)) throw new Error('store-answered.json is not written: it was made under another enrollment than the one held');
    // a file that could not be read was moved aside when it was; one still there is never written over
    if (this.#readStoreAnswered() === null && fs.existsSync(join(this.dir, FILES.storeAnswered))) throw new Error('store-answered.json is not written: the file there could not be read, and is not written over');
    const value = StoreAnsweredSchema.parse({ v: 1, of, presses });
    this.#write(FILES.storeAnswered, value);
    this.#storeAnswered = value;
  }
  setWebAuthn(value: WebAuthnFile): void {
    this.#write(FILES.webauthn, WebAuthnSchema.parse(value));
    this.#webauthn = value;
  }
  setLegacy(value: LegacyFile): void {
    this.#write(FILES.legacy, LegacySchema.parse(value));
    this.#legacy = value;
  }
  setHosts(value: HostsFile): void {
    this.#write(FILES.hosts, HostsSchema.parse(value));
    this.#hosts = value;
  }
  /** MAWS #974: the kept lane B joins, engine session to app session; empty when none was kept (or it did not parse). */
  get laneBJoins(): Readonly<Record<string, string>> {
    return this.#laneBJoins;
  }
  setLaneBJoins(value: Record<string, string>): void {
    const file = LaneBJoinsSchema.parse({ version: 1, joins: { ...value } });
    this.#write(FILES.laneBJoins, file);
    this.#laneBJoins = file.joins;
  }
  /** H8: what the question kind keeps of each sheet's session; null when none was kept, or it cannot be read safely or does not hold its shape. */
  sheetSessions(): SheetSessions | null {
    if (this.#sheetSessions === undefined) {
      const path = join(this.dir, FILES.sheetSessions);
      try {
        this.#sheetSessions = checkPrivateFile(path, this.#uid) ? (SheetSessionsSchema.safeParse(parseJson(fs.readFileSync(path, 'utf8'))).data?.sheets ?? null) : null;
      } catch {
        this.#sheetSessions = null;
      }
    }
    return this.#sheetSessions;
  }
  setSheetSessions(value: SheetSessions): void {
    const file = SheetSessionsSchema.parse({ version: 1, sheets: value });
    this.#write(FILES.sheetSessions, file);
    this.#sheetSessions = file.sheets;
  }
  setHandedOff(value: { appSessionIds: readonly string[]; engineSessionIds: readonly string[] }): void {
    const file = HandedOffSchema.parse({ version: 1, appSessionIds: [...value.appSessionIds], engineSessionIds: [...value.engineSessionIds] });
    this.#write(FILES.handedOff, file);
    this.#handedOff = { appSessionIds: file.appSessionIds, engineSessionIds: file.engineSessionIds };
  }
  setProjects(value: ProjectsKeptFile): void {
    this.#write(FILES.projects, ProjectsKeptSchema.parse(value));
    this.#projects = value;
  }
  setProjectsHeld(value: ProjectsHeldFile['machines']): void {
    this.#write(FILES.projectsHeld, ProjectsHeldSchema.parse({ version: 1, machines: value }));
    this.#projectsHeld = value;
  }
  setDelegation(value: DelegationFile): void {
    this.#write(FILES.delegation, DelegationSchema.parse(value));
    this.#delegation = value;
  }
  setProvisioning(value: ProvisioningFile): void {
    this.#write(FILES.provisioning, ProvisioningSchema.parse(value));
    this.#provisioning = value;
  }
  /** The write set is complete: the record goes, last. */
  removeProvisioning(): void {
    this.#refuseWrites();
    removeFile(this.dir, FILES.provisioning);
    this.#provisioning = null;
  }
  setAttempt(value: AttemptFile): void {
    this.#write(FILES.attempt, AttemptSchema.parse(value));
    this.#attempt = value;
  }
  /** The attempt ended, or its set is written: its file goes, and its key with it. */
  removeAttempt(): void {
    this.#refuseWrites();
    this.#joinAttempt();
    removeFile(this.dir, FILES.attempt);
    this.#attempt = null;
  }
  setRemoved(value: RemovedFile): void {
    this.#write(FILES.removed, RemovedSchema.parse(value));
    this.#removed = value;
  }
  setRetirement(value: RetirementFile): void {
    this.#write(FILES.retirement, RetirementSchema.parse(value));
    this.#retirement = value;
  }

  /**
   * Claims RL10's kept records for the authority an enrollment's set is about to be written under: records made under
   * another, or under none this directory can name, are moved aside with their marker first, and the marker then names
   * `authority`. True when records were moved (their in-memory caches are then stale). Called before the set is
   * written. The records' authority is their marker, or else the enrollment held before this one; never anything of the
   * enrollment being claimed (a pending provisioning's record is written before its set), so unmarked records with no
   * earlier enrollment to name them fail closed: aside.
   */
  claimRecords(authority: Authority, now: number): boolean {
    this.#refuseWrites();
    const held = this.#authority ?? this.#enrolledAuthority();
    if (held !== null && sameAuthority(held, authority)) {
      if (this.#authority === null) this.#setAuthority(authority);
      return false;
    }
    // the message journal of the authority before is destroyed first: it holds text, and nothing of it is sent after
    this.removeMessages();
    this.removeMessageFiles();
    const moved = moveRecordsAside(this.dir, now) !== null;
    // the hosted store's files of the authority before: nothing of them is sent to the hub after
    if (moveStoreAside(this.dir, now) !== null) {
      this.#storeSynced = null;
      this.#storeAnswered = null;
      this.#fleetKept = null;
    }
    this.#setAuthority(authority);
    return moved;
  }

  /**
   * The authority of the enrollment held, for records made before the marker was kept. Only an enrollment whose set is
   * written made records; a pending provisioning made none, and is never taken as their authority.
   */
  #enrolledAuthority(): Authority | null {
    if (this.#enrollment === null || this.#org === null) return null;
    return { org: this.#enrollment.org, hub: this.#enrollment.hub, recoveryPub: this.#org.pinned.recoveryPub };
  }

  #setAuthority(authority: Authority): void {
    this.#write(FILES.authority, AuthoritySchema.parse({ version: 1, ...authority }));
    this.#authority = authority;
  }

  /**
   * Takes the directory back to unenrolled (`mawsd endpoint unenroll`, and `retire`'s local part; O14 M1): every private
   * key it holds, at its top and under each earlier `stale-*\/`, destroyed, their ids kept in the new `stale-<time>/`'s
   * `keys.json`; the enrollment's files moved there; the message journal (`messages/`) and the files sent from messages destroyed; `signatures/`,
   * `inbound/`, `policy.json`, `hosts.json` and the profile's `machine.json` kept.
   * The key ids are read before anything is touched; the pending provisioning's record goes first, so no crash can leave
   * a record that would write a destroyed key back.
   */
  async unenroll(now: number): Promise<{ aside: string; keyIds: string[] }> {
    this.#refuseWrites();
    await this.checkedOwners();
    this.#joinAttempt();
    // The kept records outlive the enrollment: their marker names its authority, for the next one to compare.
    const authority = this.#authority === null ? this.#enrolledAuthority() : null;
    if (authority !== null) this.#setAuthority(authority);
    const ids = new Set<string>();
    for (const dir of [this.dir, ...staleDirectories(this.dir)]) for (const id of await privateKeyIds(dir)) ids.add(id);
    this.removeMessages(); // destroyed, not set aside, before the enrollment is retired
    this.removeMessageFiles();
    const aside = unenrollDirectory(this.dir, now, [...ids]);
    this.#machineKey = null;
    this.#ledger = null;
    this.#enrollment = null;
    this.#evidence = undefined;
    this.#org = null;
    this.#legacy = null;
    this.#listings = {};
    this.#notified = {};
    this.#sheetCounted = null;
    this.#storeSynced = null;
    this.#storeAnswered = null;
    this.#fleetKept = null;
    this.#projectsHeld = {};
    this.#delegation = null;
    this.#provisioning = null;
    this.#attempt = null;
    this.#removed = null;
    this.#retirement = null;
    return { aside, keyIds: [...ids] };
  }

  /** Deletes `legacy.json` (a key of another org than the enrollment's; a tombstone without bytes the head no longer marks). */
  removeLegacy(): void {
    this.#refuseWrites();
    removeFile(this.dir, FILES.legacy);
    this.#legacy = null;
  }

  /** The `legacy.json` copies an earlier enrollment left under `stale-<time>/`, by their name under the state directory. */
  staleLegacyCopies(): string[] {
    const copies: string[] = [];
    for (const entry of fs.readdirSync(this.dir, { withFileTypes: true })) {
      // A symlink is no directory of this module's: passed over, never followed.
      if (!entry.isDirectory() || !entry.name.startsWith('stale-')) continue;
      const name = join(entry.name, FILES.legacy);
      if (fs.lstatSync(join(this.dir, name), { throwIfNoEntry: false })?.isFile()) copies.push(name);
    }
    return copies.sort();
  }

  /**
   * Deletes the key's bytes (`mawsd endpoint legacy purge`, O14's final brief; irreversible): from the tombstone, which
   * stays as the mark, and every stale copy, which goes whole. Answers what it deleted, by name under the directory.
   */
  purgeLegacy(): string[] {
    this.#refuseWrites();
    const deleted: string[] = [];
    const held = this.#legacy;
    if (held !== null && 'retired' in held && held.key !== undefined) {
      this.setLegacy({ org: held.org, retired: held.retired });
      deleted.push(FILES.legacy);
    }
    for (const name of this.staleLegacyCopies()) {
      fs.unlinkSync(join(this.dir, name));
      syncDirectory(join(this.dir, dirname(name)));
      deleted.push(name);
    }
    return deleted;
  }

  /**
   * The message journal's directory for the enrollment `of` (`messages/<digest of of>/`), which the journal makes at its
   * first write: a journal is read only under the enrollment it was made under. Makes nothing.
   */
  messageJournalDir(of: StoreOf): string {
    const named = createHash('sha256').update(JSON.stringify([of.org, of.hub, of.recoveryPub, of.ref])).digest('hex').slice(0, 32);
    return join(this.dir, MESSAGES, named);
  }

  /**
   * Destroys the message journal, every enrollment's (`messages/`), where it is a private directory of its own; makes
   * nothing where there is none, and leaves a link, or a directory another uid owns or more open than 0700, as it is,
   * said in the log. A journal that cannot be read is removed as any other. The message kind calls it when it is off;
   * an unenrollment and a claim under another authority call it before the enrollment is retired.
   */
  removeMessages(): void {
    this.#removeDirectory(MESSAGES, 'endpoint: the message journal was removed');
  }

  /** Where the copies of the files sent from the hosted Messages page are kept, made when absent. */
  messageFilesDir(): string {
    return this.subdirectory(MESSAGE_FILES);
  }

  /** Destroys those copies, as `removeMessages` does the journal: they are of the enrollment they were sent under. */
  removeMessageFiles(): void {
    this.#removeDirectory(MESSAGE_FILES);
  }

  #removeDirectory(name: string, said?: string): void {
    this.#refuseWrites();
    try {
      if (removeMessagesDirectory(this.dir, this.#uid, name) && said !== undefined) this.#log(said);
    } catch (error) {
      if (!(error instanceof PrivatePathError)) throw error;
      this.#log(`endpoint: ${name}/ is not a private directory of its own (${error.reason}); left as it is`);
    }
  }

  /**
   * A private subdirectory of the state directory (`signatures/`, `inbound/`), made 0700 when absent; refused (thrown)
   * when it is a symlink, another uid's or more open, as the directory itself is.
   */
  subdirectory(name: string): string {
    this.#refuseWrites();
    const path = join(this.dir, name);
    if (!fs.existsSync(path)) {
      fs.mkdirSync(path, { mode: 0o700 });
      syncDirectory(this.dir);
    }
    assertPrivateDirectory(path);
    return path;
  }

  #write(name: string, value: unknown): void {
    this.#writeText(name, `${JSON.stringify(value, null, 2)}\n`);
  }
  #writeText(name: string, text: string): void {
    this.#refuseWrites();
    writeAtomic(this.dir, name, text);
  }
  #refuseWrites(): void {
    if (this.refusing !== null) throw new Error(`the endpoint's state is refused (${this.refusing}): nothing is written`);
  }
}

/** The ids of the private keys in `dir`'s key files (a file that doesn't parse names none, and is destroyed all the same). */
async function privateKeyIds(dir: string): Promise<string[]> {
  const ids: string[] = [];
  const parsed = (name: string): Record<string, unknown> | null => {
    const path = join(dir, name);
    if (!fs.existsSync(path) || !fs.lstatSync(path).isFile()) return null;
    const value = parseJson(fs.readFileSync(path, 'utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  };
  const named = (value: unknown) => (typeof value === 'string' && value !== '' ? ids.push(value) : 0);
  named(parsed(FILES.machineKey)?.keyId);
  named((parsed(FILES.provisioning)?.machineKey as { keyId?: unknown } | undefined)?.keyId);
  named((parsed(FILES.attempt)?.machineKey as { keyId?: unknown } | undefined)?.keyId);
  const jwk = parsed(FILES.delegation)?.privateJwk;
  if (typeof jwk === 'object' && jwk !== null) {
    try {
      ids.push(await keyId((await importSigningKey(jwk as JsonWebKey)).pub));
    } catch {
      // a key that doesn't import names no id; its file is destroyed all the same
    }
  }
  return ids;
}

const sameAuthority = (a: Authority, b: Authority) => a.org === b.org && a.hub === b.hub && a.recoveryPub === b.recoveryPub;
const sameStoreOf = (a: StoreOf, b: StoreOf) => sameAuthority(a, b) && a.ref === b.ref;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
