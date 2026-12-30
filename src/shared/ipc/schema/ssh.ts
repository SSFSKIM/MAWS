// X2 `ssh.*` (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5,
// Interfaces 6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): the
// hosts of the person's SSH config, the links this Mac keeps of machines it added over SSH, and the one run that adds a
// machine or updates its mawsd (src/main/ssh-add/run.ts), owned by main. No command or event carries the enrollment code,
// and nothing the step that carries it printed: its failure's `technical` is composed in main from validated fields.
// `ssh.add.answer` carries the answer to one of ssh's questions, and is never logged.
import * as z from 'zod';
import { MachineRefSchema } from '../../machine/ref';
import type { CommandSpec } from './common';
import { ENROLL_REFUSALS } from './org';

export const STEP_IDS = ['connecting', 'checking', 'installing', 'enrolling', 'approving', 'done'] as const;
export const StepIdSchema = z.enum(STEP_IDS);
export type StepId = z.infer<typeof StepIdSchema>;

const OriginSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('host'), host: z.string(), destination: z.boolean() }),
  z.strictObject({ kind: z.literal('this-mac') }),
  z.strictObject({ kind: z.literal('unknown') }),
]);
const id = z.number().int().positive();
/** One of ssh's questions (A13), as the dialog asks it; `id` names it to `ssh.add.answer`. */
export const SshPromptSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('host-key'), origin: OriginSchema, keyType: z.string().nullable(), fingerprint: z.string().nullable(), kept: z.boolean().nullable(), text: z.string(), id }),
  z.strictObject({ kind: z.literal('passphrase'), origin: z.strictObject({ kind: z.literal('this-mac') }), key: z.string(), again: z.boolean(), id }),
  z.strictObject({ kind: z.literal('password'), origin: OriginSchema, again: z.boolean(), id }),
  z.strictObject({ kind: z.literal('challenge'), origin: OriginSchema, text: z.string(), again: z.boolean(), id }),
  z.strictObject({ kind: z.literal('confirm'), text: z.string(), id }),
  z.strictObject({ kind: z.literal('notice'), text: z.string(), id }),
]);
export type SshPromptShown = z.infer<typeof SshPromptSchema>;

/**
 * The run, as the sheet draws it (§4, §11): its step, each listed step's own mark (so a sheet opened after a failure draws
 * it right), the question open, the name step, the quiet line's progress, the keys once they matched, the approval's
 * state, and how it ended. `failure.reason` is one of §12's, or `enroll-problem`, `start-refused` or `sign-refused` with
 * the org's own reason in `values.reason`; `failure.left` and `outcome: pending` are A34's rows (`left` null for a
 * failure before the code was written).
 */
export const SshAddStatusSchema = z
  .strictObject({
    run: id,
    purpose: z.enum(['add', 'update']),
    host: z.string(),
    // how the run was started, which its Try again starts again (Interfaces 6, amended by M6's review): an add's alias
    // or typed target, an update's machine
    target: z.union([z.strictObject({ alias: z.string() }), z.strictObject({ typed: z.string() }), z.strictObject({ machine: MachineRefSchema })]),
    step: z.enum([...STEP_IDS, 'ready', 'failed']),
    steps: z.array(z.strictObject({ id: StepIdSchema, state: z.enum(['waiting', 'running', 'done', 'failed']) })),
    prompt: SshPromptSchema.nullable(),
    ready: z.strictObject({ platform: z.enum(['linux', 'darwin']), installs: z.boolean(), name: z.string(), nameLocked: z.boolean(), claude: z.boolean() }).nullable(),
    progress: z.strictObject({ phase: z.enum(['download', 'copy', 'install']), done: z.number().nonnegative(), total: z.number().nonnegative().nullable() }).nullable(),
    keys: z.strictObject({ name: z.string(), ref: z.string(), keyId: z.string() }).nullable(),
    approval: z.enum(['open', 'cancelled']).nullable(),
    outcome: z
      .discriminatedUnion('kind', [
        // `ref`: the machine the sheet's last step waits for and looks at (RW11 H2)
        z.strictObject({ kind: z.literal('added'), ref: MachineRefSchema, name: z.string(), version: z.number().int().positive(), synced: z.boolean(), claude: z.boolean() }),
        // A34: signed and in the signer's slot, and what it waits on (Decision Log 42): the signer posting it again
        // (`retrying`), the hub's use disabled (`blocked`), or a refusal of the hub's the Org page shows (`refused`)
        z.strictObject({ kind: z.literal('pending'), name: z.string(), waits: z.enum(['retrying', 'blocked', 'refused']) }),
        z.strictObject({ kind: z.literal('already'), ref: MachineRefSchema, name: z.string() }),
        z.strictObject({ kind: z.literal('updated') }),
        z.strictObject({ kind: z.literal('current') }),
      ])
      .nullable(),
    failure: z
      .strictObject({
        reason: z.string(),
        step: StepIdSchema,
        values: z.record(z.string(), z.string()),
        technical: z.string(),
        // RW11 H3: `ended`: the hub ended the enrollment, and nothing of it is left; `unended`: the hub couldn't be told yet.
        // The others stand where the hub keeps no attempts, or where a signature was asked for and no answer proves it unused.
        left: z.enum(['unsigned', 'signed-fork', 'unsure', 'unknown', 'ended', 'unended']).nullable(),
        // RW11 H3: the enrollments in the way that a press can end, by their ids at the hub; the run then goes on: Try again with
        // them as `end`. None that comes in the way later is ended by that press.
        canEnd: z.array(z.string()),
      })
      .nullable(),
  })
  .nullable();
export type SshAddStatus = z.infer<typeof SshAddStatusSchema>;

/** A link this Mac keeps (Interfaces 7), as the window reads it: the machine, its host as written, and whether to offer Update mawsd. */
export const SshLinksSchema = z.strictObject({ links: z.array(z.strictObject({ ref: MachineRefSchema, host: z.string(), update: z.boolean() })) });
export type SshLinks = z.infer<typeof SshLinksSchema>;

export const SshHostsSchema = z.strictObject({
  hosts: z.array(
    z.strictObject({
      alias: z.string(),
      literal: z.strictObject({ user: z.string().nullable(), hostname: z.string().nullable(), port: z.number().int().nullable() }),
      machine: z.strictObject({ ref: MachineRefSchema, name: z.string(), update: z.boolean() }).nullable(),
    }),
  ),
  problem: z.string().nullable(),
});
export type SshHosts = z.infer<typeof SshHostsSchema>;

export const SSH_START_REFUSALS = [...ENROLL_REFUSALS, 'sign-pending', 'no-link'] as const;
export const SshAddStartInputSchema = z.union([
  z.strictObject({ target: z.union([z.strictObject({ alias: z.string().min(1).max(255) }), z.strictObject({ typed: z.string().min(1).max(300) })]), purpose: z.literal('add'), end: z.array(z.string()).optional() }), // `end` (RW11 H3): the enrollments in the way the person said to end (`failure.canEnd`)
  z.strictObject({ machine: MachineRefSchema, purpose: z.literal('update') }),
]);
export type SshAddStartInput = z.input<typeof SshAddStartInputSchema>;
export const SshAddStartResultSchema = z.union([z.strictObject({ ok: z.literal(true), run: id }), z.strictObject({ ok: z.literal(false), reason: z.enum(SSH_START_REFUSALS), detail: z.string() })]);
export type SshAddStartResult = z.infer<typeof SshAddStartResultSchema>;
export const SshNameResultSchema = z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), reason: z.enum(ENROLL_REFUSALS), detail: z.string(), suggest: z.string().optional() })]);
export type SshNameResult = z.infer<typeof SshNameResultSchema>;
const NameInputSchema = z.strictObject({ run: id, name: z.string().max(256) });

export const commands = {
  'ssh.hosts': { input: z.void(), output: SshHostsSchema, owner: 'main' }, // reads ~/.ssh/config and its includes, runs nothing (A6)
  'ssh.links': { input: z.void(), output: SshLinksSchema, owner: 'main' },
  'ssh.add.start': { input: SshAddStartInputSchema, output: SshAddStartResultSchema, owner: 'main' }, // one run at a time (§11)
  'ssh.add.status': { input: z.void(), output: SshAddStatusSchema, owner: 'main' },
  'ssh.add.checkName': { input: NameInputSchema, output: SshNameResultSchema, owner: 'main' }, // the name step's refusals as typed (A22)
  'ssh.add.install': { input: NameInputSchema, output: SshNameResultSchema, owner: 'main' }, // Install or Enroll: ok moves the run on from `ready`
  'ssh.add.answer': { input: z.strictObject({ run: id, prompt: id, answer: z.string().max(4096).nullable() }), output: z.void(), owner: 'main' }, // never logged (A15)
  'ssh.add.approve': { input: z.strictObject({ run: id }), output: z.void(), owner: 'main' }, // Approve…, after a cancelled confirmation (A30)
  'ssh.add.cancel': { input: z.strictObject({ run: id }), output: z.void(), owner: 'main' }, // Cancel, and the sheet's close
} as const satisfies Record<`ssh.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'ssh.add.changed': SshAddStatusSchema, // at every change of the run, the whole status
  'ssh.links.changed': SshLinksSchema, // the links, at every change of one or of what decides its Update mawsd
} as const satisfies Record<`ssh.${string}`, z.ZodType>;
