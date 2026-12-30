// Staging 20/21 rollback preflight. Count only: no live store constructors (some repair
// their files by moving them aside), no request to another process, no raw errors or values.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import process from 'node:process';
import * as z from 'zod';
import { OP_HORIZON_S } from '../apps/org-protocol/src/index';
import { EnrollmentSchema, OrgSchema, RemovedSchema } from '../src/endpoint/state/store';
import { KeptIntentSchema, KeptStartSchema } from '../src/main/intents/store';
import { isRegistrationFile, isStoredSigningFile } from '../src/main/org/files';
import { ChangingSchema } from '../src/shared/customized/list';
import { isAddress, machineOf } from '../src/shared/machine/address';
import { DepartureMarkSchema } from '../src/shared/machine/departures';
import { RESTART_PRESSES } from '../src/shared/machine/press';
import { MachineRefSchema } from '../src/shared/machine/ref';
import { BuildSchema, UPKEEP_ACTS } from '../src/shared/machine/update';

const v = z.literal(1);
const text = z.string();
const mark = DepartureMarkSchema.strict().optional();
const instant = z.iso.datetime();
const wait = z.strictObject({
  until: z.number(), lane: z.enum(['A', 'B']), mark: text, binding: text,
  point: z.strictObject({ name: text, mark: text }).nullable(), back: z.boolean(),
});
const messages = z.strictObject({
  version: v, mark, intents: z.array(KeptIntentSchema),
  waiting: z.array(KeptIntentSchema.extend({ stands: z.enum([...KeptIntentSchema.shape.stands.options, 'waits', 'asks']), wait })).optional(),
  starts: z.array(KeptStartSchema.strict()).optional(),
});
const attempt = z.strictObject({ id: text, name: text, hub: text, made: text, pub: text.optional() });
const op = z.strictObject({ opId: text, opCreated: instant, ledger: text.nullable() });
const machine = { ref: MachineRefSchema, at: instant, under: text };
const restart = z.strictObject({ ...machine, op, press: z.enum(RESTART_PRESSES), mark: z.strictObject({ start: text, at: z.number() }).nullable(), taken: z.boolean() });
const setup = z.strictObject({ ...machine, op, things: ChangingSchema.shape.things, over: instant.nullable(), lost: z.literal(true).optional(), refused: text.optional() });
const upkeep = z.strictObject({
  ...machine, act: z.enum(UPKEEP_ACTS), from: BuildSchema.nullable(), to: BuildSchema.nullable(), start: text.nullable(),
  last: instant, went: instant.nullable(), step: z.enum(['asked', 'checked', 'copying', 'let-go', 'in']),
});

function check([root, ...options]) {
  if (!isAbsolute(root) || !lstatSync(root).isDirectory()) throw Error();
  // Do not follow a dangling link and mistake it for an absent file. A missing optional store is normal.
  const exists = (name) => lstatSync(join(root, name), { throwIfNoEntry: false });
  function stopped() {
    if (exists('SingletonLock') || exists('mawsd/mawsd.lock') || exists('spine.lock')) throw Error();
  }
  for (const dir of ['mawsd', 'mawsd/endpoint', 'org', 'intents']) {
    const stat = exists(dir);
    if (stat && !stat.isDirectory()) throw Error();
  }
  stopped();
  function read(name, schema, required = false) {
    const found = exists(name);
    if (!required && !found) return;
    if (!found?.isFile()) throw Error();
    return schema.parse(JSON.parse(readFileSync(join(root, name), 'utf8')));
  }
  const local = read('machine.json', z.strictObject({ version: v, ref: MachineRefSchema, mintedAt: text }), true).ref;
  const accepted = new Set();
  for (let i = 0; i < options.length; i += 2) {
    const ref = MachineRefSchema.parse(options[i + 1]);
    if (options[i] !== '--accept-offline' || local === ref) throw Error();
    accepted.add(ref);
  }

  const counts = {};
  let actionable = false;
  let away = false;
  function pending(kind, ref) {
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (!ref || ref === local) actionable = true;
    else if (!accepted.has(ref)) away = true;
    else counts.accepted = (counts.accepted ?? 0) + 1;
  }

  // Neither half-written flow may be interrupted. Don't open either pending private key.
  const writing = ['attempt', 'provisioning'].some((name) => {
    const file = exists('mawsd/endpoint/' + name + '.json');
    if (file && !file.isFile()) throw Error();
    return Boolean(file);
  });
  if (writing) pending('endpointEnrollment');
  else {
    const enrollment = read('mawsd/endpoint/enrollment.json', EnrollmentSchema);
    // An enrollment on a legacy hub also waits here. Losing a listing writes the same
    // state, so recognize a completed removal just as EndpointState.removed does.
    if (enrollment?.state === 'hub-confirmed') {
      const removed = read('mawsd/endpoint/removed.json', RemovedSchema);
      const head = read('mawsd/endpoint/org.json', OrgSchema)?.head;
      if (removed?.enrollment !== enrollment.enrollment || !head || head.state.machines.some((m) => m.ref === enrollment.ref)) pending('endpointEnrollment');
    }
  }
  const own = read('org/attempts.json', z.strictObject({ version: v, attempts: z.array(attempt) }));
  own?.attempts.forEach(() => pending('appEnrollment'));
  const known = (shape, keys) => z.custom(shape).refine((value) => Object.keys(value).every((key) => keys.includes(key)));
  const registration = read('org/registration.json', known(isRegistrationFile, [
    'version', 'hub', 'org', 'member', 'device', 'pins', 'anchor', 'registered', 'signedOut', 'signing', 'rekey', 'grants',
  ]));
  const signing = read('org/signing.json', known(isStoredSigningFile, [
    'version', 'pending', 'deliveries', 'abandoned', 'lastAsked', 'lastNotified',
  ]), registration?.signing === true);
  if (signing?.pending) pending('signedState');

  const file = read('intents/intents.json', messages, Boolean(exists('intents/intents.json.unread')));
  const pinned = new Set(file?.starts?.map((start) => start.message));
  for (const start of file?.starts ?? []) pending('chatStart', start.stands === 'started' ? start.machine : null);
  // A message that waited and might have left is written twice. Only the waiting copy has its wait.
  const entries = new Map();
  for (const item of file?.intents ?? []) {
    if (entries.has(item.id)) throw Error();
    entries.set(item.id, item);
  }
  for (const item of file?.waiting ?? []) {
    const prior = entries.get(item.id);
    if (prior && ('wait' in prior || !isDeepStrictEqual({ ...prior, wait: item.wait }, item))) throw Error();
    entries.set(item.id, item);
  }
  for (const item of entries.values()) {
    if (item.stands === 'landed') continue;
    // machine is a display name, never the identity. A dismissal can hide a terminal delivery
    // while the app waits for its receipt or for the draft on its machine to clear.
    const ref = item.machine !== null && isAddress(item.to) ? machineOf(item.to) : null;
    const { attempt } = item;
    // Quit can save a dismissal before IntentBook.#settled drops it. No further
    // answer or user action will clear this record on the next launch.
    if (item.hidden && item.stands === 'unknown' && !('wait' in item) && item.draft === null && !attempt?.key && !pinned.has(item.id)) continue;
    const query = attempt && !('plain' in attempt) && attempt.executor !== 'machine'
      && Date.now() < Date.parse(instant.parse(attempt.opCreated)) + OP_HORIZON_S * 1000;
    // Without a usable remote ledger the current app can settle a visible submission
    // to unknown on its own. An offline waiver is no substitute for checking it.
    const remote = item.hidden || (query && (item.stands === 'out' || item.stands === 'taken'));
    const media = item.less || item.attempt?.caption || item.attempt?.name === 'laneA.media';
    pending(media ? 'partial' : item.stands, remote ? ref : null);
  }
  const presses = read('machine-presses.json', z.strictObject({ version: v, departures: mark, presses: z.array(restart) }));
  for (const item of presses?.presses ?? []) pending('restart', item.ref);
  const setups = read('machine-setups.json', z.strictObject({ version: v, departures: mark, lists: z.array(setup) }));
  for (const item of setups?.lists ?? []) if (item.over === null) pending('setup', item.ref);
  // A changed setup of this machine. An interrupted swap can hold the only copy of a skill or of
  // the settings, and only a build that knows the record puts it back. Files that were on their
  // way may be keys, and only such a build empties their folder.
  const names = (folder) => {
    try { return readdirSync(folder); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  };
  const claude = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  if (names(claude).some((name) => /^\.maws-swap-.*\.json$/.test(name))) pending('interruptedSetup');
  if (names(join(root, 'mawsd/endpoint/customize-files')).length > 0) pending('setupFiles');
  const jobs = read('machine-upkeep.json', z.strictObject({ version: v, departures: mark, asked: z.array(upkeep) }));
  for (const item of jobs?.asked ?? []) if (item.step === 'let-go' || item.step === 'in') pending('upkeep', item.ref);
  stopped();
  return { counts, exit: actionable ? 1 : away ? 2 : 0 };
}

try {
  const result = check(process.argv.slice(2));
  process.stdout.write(JSON.stringify(result.counts) + '\n');
  process.exitCode = result.exit;
} catch {
  process.stdout.write('{"unreadableOrRunning":1}\n');
  process.exitCode = 3;
}
