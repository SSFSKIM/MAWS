// X2 `machines.*` (P5 O6 M3, docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "`machines.list` and
// `machines.changed`"; OX2): the app's connection manager (src/main/machines/manager.ts), so owned by main and graded
// `client`: every machine this app knows, with its link's state. The local machine is always `up`; a machine another
// profile serves is `connecting` from launch until its link first answers, then `up` or `down`. `generation` counts a
// machine's welcomes (+1 each), so the renderer can tell a restarted machine, whose counters start afresh (M4).
import * as z from 'zod';
import { DepartureMarkSchema, DepartureSchema } from '../../machine/departures';
import { PressedSchema, RESTART_PRESSES, RestartAnswerSchema, StopsAnswerSchema } from '../../machine/press';
import { MachineRefSchema } from '../../machine/ref';
import { StopsInputSchema } from '../../machine/restart';
import { FactsSchema, MaySchema } from '../../machine/says';
import { UpkeepSchema } from '../../machine/update';
import type { CommandSpec } from './common';
import { MACHINE_RIGHTS } from './remote';

export const MachineStateSchema = z.strictObject({
  ref: MachineRefSchema,
  name: z.string(), // a display attribute, never an identity (OX2)
  local: z.boolean(),
  state: z.enum(['connecting', 'up', 'down']),
  since: z.string(), // when it entered this state (ISO-8601)
  generation: z.number().int().nonnegative(),
  // P5 O7 M1 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §D): how main reaches the machine while
  // it is `up` (a profile's socket, or an RL2 channel direct over the tailnet or through the hub), and the permanent
  // verdict holding an RL2 link down (the machine removed this device). Main-to-renderer only; nothing draws them yet.
  carrier: z.enum(['socket', 'direct', 'relay']).optional(),
  refusal: z.string().optional(),
  // RW4: the machine last answered this Mac in a major version of the protocol it doesn't speak, on every route that
  // answered, since a channel to it last stood. It said so before it proved who it is, so nothing but words rests on it.
  incompatible: z.boolean().optional(),
  // 2026-11-06 (the New chat's machine first): while an RL2 link is up, this device's member's machine rights there (its
  // `caps`; absent until they are known) and what the machine's endpoint listed in its handshake (its `h2`), which the
  // machine menu reads (who may start a session there; `rl2.spawn-home`, a chat in its home). Main-to-renderer only.
  // For the local machine (panel scalpel-3#2), `capabilities` lists `rl2.project-acts` while its services serve the
  // project acts, as main reads its daemon's welcome (src/main/machines/project-acts-peer.ts), and nothing else; absent
  // while no daemon has welcomed.
  rights: z.array(z.enum(MACHINE_RIGHTS)).optional(),
  capabilities: z.array(z.string()).optional(),
  // The UX wave (U9, docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §8): the signed-in member is
  // one of this RL2 machine's owners, as main reads the org state it holds (`machineOwners`, `ownerMembers`); absent
  // signed out, for a machine the state does not place, and for this Mac and a socket-linked machine. It decides how a
  // control is drawn, never an authorisation (the machine decides every request again). Main-to-renderer only.
  owner: z.boolean().optional(),
  mine: z.literal(true).optional(), // RW10 G11: the member owns it themselves, not as an administrator of an organization that does
  setupChannel: z.number().int().positive().optional(), // A press in “On” must not follow a reconnect, even one inside the grace that keeps generation unchanged.
  bound: z.string().optional(), // beside `mine`: a word for who is signed in and this machine as it is enrolled now, another one once either is another; absent while that isn't known. Main-to-renderer only.
  // Add machine over SSH (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, Interfaces 6):
  // the build text this RL2 machine's endpoint named in its handshake (`<version>+<commit>`), while its link is up, which
  // §10's Update mawsd compares with this app's. RW11 H1: on the local machine this app's own. Main-to-renderer only.
  build: z.string().optional(),
  // RW11 H1 (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md): what another machine said of itself, for
  // ../../machine/condition, which makes every sentence of it. `heard`: its last statement and when, in this Mac's time;
  // `live`: the feed it came on stands on the channel there is now. `may` is of this run alone, `facts` are kept over a
  // restart. `older`: terminals run on there in the service of an older build, by the last answer that said it. `check`: what became of the last look. `signIn`: what a chat this person sees met there since that look.
  // Main-to-renderer only.
  said: z.strictObject({
    heard: z.strictObject({ at: z.string(), live: z.boolean(), may: MaySchema.optional(), facts: FactsSchema.optional(), older: z.literal(true).optional() }).optional(),
    check: z.enum(['asking', 'failed']).optional(),
    signIn: z.strictObject({ is: z.enum(['refused', 'answered']), at: z.string() }).optional(),
  }).optional(),
  // RW11 H5 (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): the restarts asked for from here whose end
  // isn't known, or is worth a word. Main-to-renderer only.
  pressed: z.array(PressedSchema).optional(),
  // RW11 H5: what became of an update, a start or a restart this app asked for over SSH (../../machine/update). Main-to-renderer only.
  upkeep: UpkeepSchema.optional(),
  // This machine's home (main's, which its daemon shares), which `~` in a link the window opens names; absent for every
  // other machine, whose home no link or handshake says yet, so a `~` link of its session is left as written.
  // Main-to-renderer only.
  home: z.string().optional(),
});
export type MachineState = z.infer<typeof MachineStateSchema>;
/** What the window has of a machine's own word (`said`). */
export type MachineSaid = NonNullable<MachineState['said']>;
// the whole list, the local machine first; RW10 G1: `reading`, at a start: the org's machines are not among it yet
export const MachinesSchema = z.strictObject({ machines: z.array(MachineStateSchema), reading: z.literal(true).optional() });

export const commands = {
  'machines.list': { input: z.void(), output: MachinesSchema, owner: 'main' },
  'machines.departures': { input: z.strictObject({ mark: z.unknown() }), output: z.strictObject({ told: z.record(z.string(), DepartureSchema), mark: DepartureMarkSchema }).nullable(), owner: 'main' }, // RW11 H3: what a window's store is to be told since its mark; null: nobody is signed in
  // RW11 H1: a person looks at the machine or presses Check again: one look there where its link stands, else the link is
  // asked to try now and the look follows if it comes up soon. `chats`: RW11 H5, those not started yet that hold terminals there. What it found comes as `machines.changed`.
  'machines.check': { input: z.strictObject({ machine: MachineRefSchema, chats: StopsInputSchema.shape.chats }), output: z.strictObject({ answered: z.boolean() }), owner: 'main' },
  // RW11 H5: what a restart of a part there would stop, asked of the machine now; and the restart that question was about.
  // It goes at once or not at all, and only while the person and the machine are those the question was asked under.
  'machines.stops': { input: z.strictObject({ machine: MachineRefSchema, press: z.enum(RESTART_PRESSES), chats: StopsInputSchema.shape.chats }), output: StopsAnswerSchema, owner: 'main' },
  'machines.restart': { input: z.strictObject({ machine: MachineRefSchema, question: z.string() }), output: RestartAnswerSchema, owner: 'main' },
  // RW11 H5: the machine's page is open on a restart that waits there: main asks whether it still does, once a minute at most.
  'machines.waiting': { input: z.strictObject({ machine: MachineRefSchema }), output: z.void(), owner: 'main' },
} as const satisfies Record<`machines.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'machines.changed': MachinesSchema, // on every transition, the whole list
  'machines.departuresChanged': z.strictObject({}), // RW11 H3: the org's state moved: what a window keeps of other machines asks `machines.departures`
} as const satisfies Record<`machines.${string}`, z.ZodType>;
