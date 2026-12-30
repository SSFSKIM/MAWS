// The update of another machine's MAWS, the look at a silent one over SSH, and the start or restart that look may offer
// (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Update", "A silent machine that is linked over SSH"):
// what main (src/main/upkeep/) tells the windows, and what they may ask. Everything is a value; the words are the windows'.
//
// The order of a press, for each of the three acts: a question (`ssh.upkeep.ask` for an update; for the others and for an
// update of a silent machine, what a look found), which main holds under an id with the person and the machine's keys it was
// asked under; then `ssh.upkeep.begin` with that id, which asks for the device's step-up itself; then a run, told as it
// goes; then what became of it, told with the machine's state (`MachineState.upkeep`) until the machine says it. A question
// is held for as long as that person may manage that machine under those keys: main says `ssh.upkeep.withdrawn` where that
// ends, and what the question showed is shown no longer. An update whose line is typed in a terminal there is begun the same
// way before each time it is typed, and begins nothing here.
//
// Two things are told apart throughout. A run's end is what this Mac saw. Whether the machine runs the build that was
// asked for is the machine's own word, and only `Upkeep.stands` says it.
import * as z from 'zod';
import { StopsAnswerSchema } from './press';
import { MachineRefSchema } from './ref';
import { SshPromptSchema } from './ssh-prompt';

export const UPKEEP_ACTS = ['update', 'start', 'restart'] as const;
export type UpkeepAct = (typeof UPKEEP_ACTS)[number];

/** A build by its version and its commit, as far as each is known. */
export const BuildSchema = z.strictObject({ version: z.string().nullable(), commit: z.string().nullable() });
export type Build = z.infer<typeof BuildSchema>;

// ---- Which way an update can go -----------------------------------------------------------------------------------------

/**
 * `ssh`: from here, over the link this Mac has. `line`: a Linux machine without one: its own install line, in a terminal
 * there or to copy, which is the window's. `there`: a Mac, whose newer MAWS is installed and opened at it. `unsaid`: no link, and it hasn't said what it is.
 */
export const WaySchema = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('ssh'), host: z.string() }),
  z.strictObject({ by: z.literal('line') }),
  z.strictObject({ by: z.literal('there') }),
  z.strictObject({ by: z.literal('unsaid') }),
]);
export type Way = z.infer<typeof WaySchema>;

/** Why a press isn't this person's to make now. `read-only` and `org-old` are the machine's own word (MachineMay's `closed`). */
export const BARRED = ['no-right', 'read-only', 'org-old'] as const;
export type Barred = (typeof BARRED)[number];

/**
 * What may be pressed for a machine now. `update`: it is older than this app, and this person may manage it; null: no
 * button. `look`: it is silent and linked over SSH. Both are null while something runs there from here. One that is in
 * neither list isn't listed.
 */
export const UpkeepOfferSchema = z.strictObject({ machine: MachineRefSchema, update: z.strictObject({ from: BuildSchema.nullable(), to: BuildSchema, way: WaySchema }).nullable(), look: z.strictObject({ host: z.string() }).nullable() });
export type UpkeepOffer = z.infer<typeof UpkeepOfferSchema>;

// ---- The question of an update ------------------------------------------------------------------------------------------

/**
 * What an update stops and what goes on, by the machine's own ids, as the restart's question has it (./press). `known`
 * false: it couldn't all be told; what is listed is true all the same. That other people's work there may be interrupted
 * always holds, and is the window's to say.
 */
const NamedSchema = StopsAnswerSchema.options[0].shape.stops;
const EndsSchema = z.strictObject({ stops: NamedSchema, goesOn: NamedSchema, known: z.strictObject({ stops: z.boolean(), goesOn: z.boolean() }) });
/** `from` null: it doesn't say which build it runs. `ends` null: what this stops isn't known. `asOf`: when it was read. */
const FactsSchema = z.strictObject({ from: BuildSchema.nullable(), to: BuildSchema, way: WaySchema, ends: EndsSchema.nullable(), asOf: z.string() });
export type UpdateFacts = z.infer<typeof FactsSchema>;

export const ASK_REFUSALS = [...BARRED, 'not-older', 'busy', 'setup-running', 'unread'] as const; // `unread`: who is here, or the machine's keys, can't be told yet
/** `question`: what `begin` names; null: a Mac, which is updated at it and is asked nothing. */
export const UpdateAskedSchema = z.discriminatedUnion('answered', [
  z.strictObject({ answered: z.literal(true), question: z.string().nullable(), facts: FactsSchema }),
  z.strictObject({ answered: z.literal(false), why: z.enum(ASK_REFUSALS) }),
]);
export type UpdateAsked = z.infer<typeof UpdateAskedSchema>;

// ---- What a look found --------------------------------------------------------------------------------------------------

/** Why it couldn't be told whether MAWS runs there: ssh's own refusals, what the machine is, and what of its service isn't as MAWS leaves it. */
export const UNTOLD = [
  'auth', 'host-key-refused', 'host-key-changed', 'host-key-strict',
  'no-service', // there is no such service; the machine's ref and key lie there, so it is the one
  'not-loaded', // a Mac: the person isn't signed in at it, or MAWS wasn't opened since
  'no-key', // the ref lies there, and the machine's own key can't be read
  'unsupported', 'unusual-home', 'no-user-manager', 'other-profile', 'no-answer', // `no-answer`: the check itself didn't finish
  'unreadable', // it is MAWS there, and neither the system nor MAWS's own command said whether it runs and answers
] as const;
export const FoundSchema = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('ssh-silent'), why: z.enum(['no-such-host', 'unreachable', 'refused-port', 'connection-lost']) }),
  z.strictObject({ is: z.literal('another'), what: z.enum(['ref', 'key']) }),
  z.strictObject({ is: z.literal('stopped'), failing: z.boolean() }), // by the system's own word; `failing`: it ended again and again
  z.strictObject({ is: z.literal('no-answer') }),
  z.strictObject({ is: z.literal('runs') }),
  z.strictObject({ is: z.literal('untold'), why: z.enum(UNTOLD), values: z.record(z.string(), z.string()) }), // `origin`, `hostname` and `file`, `os` and `arch`, `home`, `profile`: as the reason has them (../ipc/schema/ssh's failures)
]);
export type Found = z.infer<typeof FoundSchema>;
/**
 * `build`: what is there, where it could be read. `press`: the one press that can help, by its question; `facts` are an
 * update's: of an older one, stopped, silent or answering, in place of the start or the restart. It mends the build and says
 * nothing of what is in the way of one that `runs`. `barred`: there would be one, and it isn't this person's.
 */
export const FindingSchema = z.strictObject({
  found: FoundSchema,
  at: z.string(),
  build: BuildSchema.nullable(),
  press: z.discriminatedUnion('act', [
    z.strictObject({ act: z.literal('start'), question: z.string() }),
    z.strictObject({ act: z.literal('restart'), question: z.string() }),
    z.strictObject({ act: z.literal('update'), question: z.string(), facts: FactsSchema }),
  ]).nullable(),
  barred: z.enum(BARRED).nullable(),
});
export type Finding = z.infer<typeof FindingSchema>;

// ---- A run --------------------------------------------------------------------------------------------------------------

/** `connecting` (ssh's questions come here), `checking`, `fetching` the release to this Mac, `copying` it there, `acting`: the machine has all it needs and does it. */
export const UPKEEP_STEPS = ['connecting', 'checking', 'fetching', 'copying', 'acting'] as const;
export type UpkeepStep = (typeof UPKEEP_STEPS)[number];

export const UPKEEP_REFUSALS = [
  ...BARRED,
  'rebound', // another person is signed in, or the machine's keys are others now
  'no-such-host', 'unreachable', 'refused-port', 'auth', 'host-key-refused', 'host-key-changed', 'host-key-strict', 'connection-lost',
  'stopped', // the person stopped it, or cancelled one of ssh's questions
  'unwritten', // this Mac couldn't write down how far it is, so it didn't go on
  'unreadable', // the check there didn't come to its end
  'another-ref', 'another-key', // the address leads to another machine
  'changed', // what runs there isn't what was confirmed; `version` and `commit` say what does, where that is known
  'newer', 'incomparable', 'unknown-release',
  'unsupported', 'old-glibc', 'no-user-manager', 'other-profile', 'unusual-home', 'linger', // as ../ipc/schema/ssh's failures have them, with their values
  'no-pack', 'download', 'damaged', 'no-room', 'copy', // `no-room`: `n`, the megabytes it needs, where that is known
  'setup-running', // a list of changes that restarting MAWS would interrupt
  'busy', // another install, or another start, holds the machine
  'late', // it took too long there, and gave up
  'install', // it failed there, and what ran before runs
  'not-running', // it failed there, and MAWS doesn't run there now
  'broken-off', // it was ended there in the middle: the old build runs or the new one does, and the next press completes it
  'service', // the system's service manager refused
] as const;
export type UpkeepRefusal = (typeof UPKEEP_REFUSALS)[number];

/**
 * `found`: a look's. `in`: the machine did what was asked; whether it answers is for it to say. `current`: nothing had to be
 * done: the build asked for runs there already, or a start found it running. `unknown`: the machine has all it needs, and
 * its answer didn't come. `refused`: nothing was changed there, but for `install`, `not-running` and `broken-off`; `step`: where.
 */
export const RunEndSchema = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('found'), finding: FindingSchema }),
  z.strictObject({ is: z.enum(['in', 'current', 'unknown']) }),
  z.strictObject({ is: z.literal('refused'), why: z.enum(UPKEEP_REFUSALS), step: z.enum(UPKEEP_STEPS), values: z.record(z.string(), z.string()), technical: z.string() }),
]);
export type RunEnd = z.infer<typeof RunEndSchema>;

const runId = z.number().int().positive();
/**
 * One run, the last of its machine: it stays, ended, until the next one or `dismiss`. `stoppable`: a stop ends it with
 * nothing begun there; once false it can't be taken back. `progress`: of `fetching` and `copying`, in bytes.
 */
export const UpkeepRunSchema = z.strictObject({
  run: runId,
  machine: MachineRefSchema,
  host: z.string(),
  act: z.enum(['look', ...UPKEEP_ACTS]),
  step: z.enum(UPKEEP_STEPS),
  progress: z.strictObject({ done: z.number().nonnegative(), total: z.number().nonnegative().nullable() }).nullable(),
  prompt: SshPromptSchema.nullable(),
  stoppable: z.boolean(),
  end: RunEndSchema.nullable(),
});
export type UpkeepRun = z.infer<typeof UpkeepRunSchema>;
export const UpkeepStatusSchema = z.strictObject({ offers: z.array(UpkeepOfferSchema), runs: z.array(UpkeepRunSchema) });
export type UpkeepStatus = z.infer<typeof UpkeepStatusSchema>;

export const BEGIN_REFUSALS = [...BARRED, 'rebound', 'changed', 'busy', 'setup-running', 'no-link', 'not-confirmed', 'unwritten'] as const; // `changed`: the question isn't held any more; `not-confirmed`: the step-up was cancelled or can't be asked for; `unwritten`: this Mac couldn't write it down, so it wasn't begun
export const BegunSchema = z.discriminatedUnion('is', [z.strictObject({ is: z.literal('begun'), run: runId.nullable() }), z.strictObject({ is: z.literal('refused'), why: z.enum(BEGIN_REFUSALS) })]);
/** `run` null: the line may be typed there now, which is the window's to do. */
export type Begun = z.infer<typeof BegunSchema>;
export const WithdrawnSchema = z.strictObject({ question: z.string() });

// ---- What became of it, with the machine's state ------------------------------------------------------------------------

/**
 * `going`: a run of this app is at it. `in`: it was done there, and the machine hasn't answered since. `unknown`: nobody
 * said, and until `until` it may still be going on there. `closed`: MAWS closed before anything began there, so nothing did
 * and nothing will. Then by the machine's own word: `done`; `undone`: it runs what it ran; `other`: it runs `build`, which is
 * neither; `lost`: it answers, and can't say whether this did it. The last five stay until the next press or `dismiss`.
 */
export const UPKEEP_STANDS = ['going', 'in', 'unknown', 'closed', 'done', 'undone', 'other', 'lost'] as const;
/**
 * `at`: when it was asked. `to`: the build asked for, an update's. `quiet`: a silence that began since then is this act's
 * doing: the surfaces say "being updated" or "restarting" for it, for no longer than five minutes. `until`: when an older
 * build that answers is an answer.
 */
export const UpkeepSchema = z.strictObject({ act: z.enum(UPKEEP_ACTS), at: z.string(), to: BuildSchema.nullable(), stands: z.enum(UPKEEP_STANDS), build: BuildSchema.nullable(), quiet: z.string().nullable(), until: z.string().nullable() });
export type Upkeep = z.infer<typeof UpkeepSchema>;
