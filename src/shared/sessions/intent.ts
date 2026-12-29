// The setup intent (C10 execution document, Terms "Setup intent", Interfaces "Shared shapes", intent.ts): the persisted
// description of a session that has not been launched yet, kept under its allocated `appSessionId` until the session
// is identity-bound, with the per-attempt `progress` a retry reuses and a restart reconciles. Strict: app shapes.
//
// The draft shape is C4's `Draft` (src/shared/ipc/schema/session.ts), restated here rather than imported: the X2
// module imports this one for the C10 block's `session.intent.*` shapes, and a back-import would make the two
// modules a cycle whose evaluation order decides whether a schema is still in its temporal dead zone. `intent.test-d.ts`
// pins the two types equal, so a change to C4's draft fails the typecheck here.
import * as z from 'zod';
import { PermissionModeSchema } from '../graph/enums';
import { ContentBlockSchema } from '../graph/events';
import { AppSessionIdSchema, MessageUuidSchema, ProjectIdSchema, SessionIdSchema } from '../graph/ids';
import { LaunchedBySchema, LineageSchema } from '../graph/session'; // E3; P5 O7 M4: LaunchedBySchema
import { EffortSchema } from '../engine/launch-spec';
import { RouteSchema } from '../engine/route';
import { ElsewhereSchema } from '../machine/folder-binding'; // RW9 F1
import { MawsToolSetSchema } from '../maws/tool-set'; // board ticket 421
import { SETUP_PHASES, SetupResourcesSchema } from './setup';

export const SetupDraftSchema = z.strictObject({
  doc: z.unknown(),
  attachments: z.array(z.strictObject({ path: z.string(), kind: z.string() })),
  updatedAt: z.string(),
});

export const BranchChoiceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('new'), name: z.string(), base: z.string() }), // base: 'HEAD', a local branch, or a typed ref; resolved by `git.worktree.add`
  z.strictObject({ kind: z.literal('existing'), name: z.string() }),
]);
export type BranchChoice = z.infer<typeof BranchChoiceSchema>;

export const LocationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('directory'), path: z.string() }), // realpathed by the service
  z.strictObject({ kind: z.literal('newWorktree'), repoRoot: z.string(), name: z.string(), branch: BranchChoiceSchema }),
  z.strictObject({ kind: z.literal('existingWorktree'), repoRoot: z.string(), path: z.string() }),
]);
export type Location = z.infer<typeof LocationSchema>;

export const TrustDecisionSchema = z.enum(['unanswered', 'accepted', 'declined']); // the tri-state; only `accepted` attests
export type TrustDecision = z.infer<typeof TrustDecisionSchema>;

export const FirstMessageSchema = z.strictObject({ content: z.union([z.string(), z.array(ContentBlockSchema)]), display: z.string() }); // C7's `start` argument, verbatim
export type FirstMessage = z.infer<typeof FirstMessageSchema>;

export const SetupIntentSchema = z.strictObject({
  appSessionId: AppSessionIdSchema,
  projectId: ProjectIdSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  kind: z.enum(['create', 'fork']),
  source: z.strictObject({ appSessionId: AppSessionIdSchema, engineSessionId: SessionIdSchema, rewindTo: MessageUuidSchema.nullable() }).nullable(), // fork only; rewindTo from C7's resubmit seam
  // New chat (2026-10-01): null while no project is chosen (a `session.create` with neither a project nor a location);
  // the composer's project picker patches it, with the project, before the first send, and a start refuses it until then
  location: LocationSchema.nullable(),
  additionalDirectories: z.array(z.string()),
  model: z.string().nullable(), // null = engine default / settings
  effort: EffortSchema.nullable(),
  permissionMode: PermissionModeSchema.nullable(),
  gateway: z.enum(['gateway', 'direct']), // D-19 default 'gateway'
  route: RouteSchema.optional(), // P5 O7 M9: read before `gateway`, which keeps the legacy route (src/shared/engine/route.ts)
  trust: TrustDecisionSchema,
  trustKey: z.string().nullable(), // the trust key the decision answered (null while `unanswered`)
  message: FirstMessageSchema.nullable(), // retained from `start` until the handoff or a hand-back
  draft: SetupDraftSchema.nullable(), // C4's `Draft`, held here while unstarted; never touched by a start, a rejection or a hand-back
  progress: z.strictObject({
    engineSessionId: SessionIdSchema.nullable(), // the id pinned for the real launch, minted at the first attempt and kept across retries
    worktree: z.strictObject({ path: z.string(), branch: z.string().nullable(), head: z.string(), createdHere: z.boolean() }).nullable(),
    trustRecorded: z.boolean(), // the bootstrap confirmed `workspace_trust_recorded: true` for `trustKey`
    bootstrap: z.strictObject({ appSessionId: AppSessionIdSchema, at: z.string() }).nullable(), // the bootstrap id in flight or not yet forgotten
    launch: z.strictObject({ launchId: z.string(), at: z.string() }).nullable(), // C3 accepted the real launch: the pin may be in use from here on
    send: z
      .strictObject({ queueId: z.string(), messageUuid: MessageUuidSchema.nullable(), disposition: z.enum(['sent', 'queued']), at: z.string() })
      .nullable(), // the handoff: from here the message is C3's and is never sent again
    lastFailure: z.strictObject({ at: z.string(), phase: z.enum(SETUP_PHASES), message: z.string(), resources: SetupResourcesSchema }).nullable(),
  }),
  // E3 (X11): the lineage the launched record carries (a side thread's, or C10's Fork's); optional because persisted
  // intents are parsed strictly and the ones written before E3 have none
  lineage: LineageSchema.optional(),
  // P5 O7 M4: a remote spawn's requester and its signed action (`session.spawn`), which the launched record carries;
  // optional for the same reason as `lineage`, and never patched from the renderer
  launchedBy: LaunchedBySchema.optional(),
  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E): a create intent's set of MAWS's
  // tools, seeded from the machine's default and patched by the composer; absent, the full set, and written only when it
  // is not, so a default draft stays readable to a build that predates it. A fork's intent has none (its source's record
  // holds it).
  mawsTools: MawsToolSetSchema.optional(),
  // RW9 F1 (docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md): the chat is to run on another machine, there;
  // absent, on this one. It has no folder here then, whatever `location` says. Kept in a file of its own
  // (src/services/sessions/intents.ts), so a build that predates it still reads the intent and its draft.
  elsewhere: ElsewhereSchema.optional(),
});
export type SetupIntent = z.infer<typeof SetupIntentSchema>;

// `message` and `progress` are never patched from the renderer: `session.start` sets the message,
// `session.intent.release` clears it, the setup owns `progress`. New chat: a patched location is never null again;
// `projectId` is the project chip's choice, alone (main moves the location to the project's directory, or for null,
// "Don't work in a project", to the home directory) or with a location (the Worktree checkbox).
export const SetupIntentPatchSchema = SetupIntentSchema.pick({
  additionalDirectories: true,
  model: true,
  effort: true,
  permissionMode: true,
  gateway: true,
  route: true, // P5 O7 M9
  trust: true,
  mawsTools: true, // board ticket 421
  draft: true,
})
  .extend({ location: LocationSchema, projectId: ProjectIdSchema.nullable(), elsewhere: ElsewhereSchema.nullable() /* RW9 F1: null, on this machine again */ })
  .partial();
export type SetupIntentPatch = z.infer<typeof SetupIntentPatchSchema>;

// What a start answers, and the composer's Send says, while a New chat has no project (2026-10-01).
export const CHOOSE_PROJECT_FIRST = 'Choose a project first';

export const ForkTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('inPlace') }),
  z.strictObject({ kind: z.literal('newWorktree'), name: z.string(), branch: BranchChoiceSchema }),
]);
export type ForkTarget = z.infer<typeof ForkTargetSchema>;
