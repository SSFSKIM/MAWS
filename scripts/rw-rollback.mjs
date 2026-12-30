// Staging 20/21 rollback preflight. Count only: no live store constructors (some repair
// their files by moving them aside), no request to another process, no raw errors or values.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import process from 'node:process';
import * as z from 'zod';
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

  // The presence alone blocks. In particular, never read the pending private key.
  if (exists('mawsd/endpoint/attempt.json')) pending('endpointEnrollment');
  const own = read('org/attempts.json', z.strictObject({ version: v, attempts: z.array(attempt) }));
  own?.attempts.forEach(() => pending('appEnrollment'));
  const registration = read('org/registration.json', z.custom(isRegistrationFile));
  const signing = read('org/signing.json', z.custom(isStoredSigningFile), registration?.signing === true);
  if (signing?.pending) pending('signedState');

  const file = read('intents/intents.json', messages, Boolean(exists('intents/intents.json.unread')));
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
    const remote = item.hidden || item.stands === 'out' || item.stands === 'taken';
    const media = item.less || item.attempt?.caption || item.attempt?.name === 'laneA.media';
    pending(media ? 'partial' : item.stands, remote ? ref : null);
  }
  const presses = read('machine-presses.json', z.strictObject({ version: v, departures: mark, presses: z.array(restart) }));
  for (const item of presses?.presses ?? []) pending('restart', item.ref);
  const setups = read('machine-setups.json', z.strictObject({ version: v, departures: mark, lists: z.array(setup) }));
  for (const item of setups?.lists ?? []) if (item.over === null) pending('setup', item.ref);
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
