// The spine's project channel (P5 O8 M7b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces §O):
// the journal of this machine's to-human entries per org project (./journal.ts), fed by lane B's source (./lane-b.ts) from
// the owner channel's event batches and states, and by lane A through `record`, which the endpoint's seam calls with
// sminos's sub-less RL10 host messages (O8 M7b Task 2). `channel.history` pages a project's entries; `channel.changed`
// tells each entry once, as it is recorded. An entry is validated here, at the journal's boundary, whichever lane sent
// it. A session's project is sminos's project id of its checkout, through the org-project join (OX3's `smnsId`). Lane B
// also reads the question sheet's records (`sheet`, the sheet's service; the question sheet's C5, §Z) for the outcomes of
// the sheet questions recorded.
//
// The question sheet's C7 (one wording): a sheet question's outcome reads the same in the channel whichever lane tells it
// first, in MAWS's words, made here from its structure (`sheetOutcomeWords`): lane B hands the record's (`outcome`); lane
// A hands a closing's kind as sminos's event names it, and an answer's structure is read from the record sminos projected
// it from, the one lane B reads (`sheetOutcomeOf`). sminos's own line (`"<question>" → <labels>.`) is kept only for an
// answer whose record shows it to no read here (removed before it was read, or no sheet service in this process), which
// lane B cannot tell either.
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { HISTORY_LIMIT_MAX, NewHostEntrySchema, sheetOfSrc, sheetSrc, type NewHostEntry, type SheetOutcomeFacts } from '@shared/ipc/schema/channel';
import type { ServicesBus } from '@shared/spine/bus';
import type { Index } from '../index/index';
import type { HostEvents } from '../sessions/context';
import { LaneBSource, sheetOutcomeOf, type LaneBDeps, type LaneBPlace } from './lane-b';

export interface ChannelDeps {
  index: Pick<Index, 'channel' | 'sessions' | 'projects' | 'unavailable'>;
  onEvent: HostEvents; // the engine host's
  onEmitted: ServicesBus['onEmitted']; // the owner channel's states
  register: ServicesBus['register'];
  emit: ServicesBus['emit'];
  sheet?: LaneBDeps['sheet']; // the question sheet's service, where it runs
  now?: () => number; // epoch ms; the tests' clock
  log?: (line: string) => void;
}

// What the endpoint's seam hands lane A's entries to (`EndpointServices.channel`, O8 M7b Task 2).
export interface ChannelRecorder {
  record(entry: NewHostEntry): void;
}

export interface ProjectChannel extends ChannelRecorder {
  stop(): void;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type SheetOf = NonNullable<ReturnType<typeof sheetOfSrc>>;

/** A sheet question's outcome in the project's channel, from its structure, whichever lane told it (the question sheet's C7). */
export function sheetOutcomeWords(outcome: SheetOutcomeFacts): string {
  if (outcome.how === 'answered') return 'receipt' in outcome ? outcome.receipt : [outcome.picks.join(', '), outcome.text].filter((part) => part !== '').join('; ');
  return outcome.how === 'dismissed' ? 'Dismissed' : outcome.how === 'withdrawn' ? 'Withdrawn' : 'Removed with its sheet';
}

export function startChannel(deps: ChannelDeps): ProjectChannel {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line) => console.warn(`[channel] ${line}`));
  const journal = deps.index.channel;
  let stopped = false;

  let laneB: LaneBSource | null = null;
  const record = (entry: NewHostEntry): void => {
    const parsed = NewHostEntrySchema.safeParse(entry);
    if (!parsed.success) {
      log(`an entry from lane ${String((entry as { lane?: unknown } | null)?.lane)} is not one, and is dropped: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
      return;
    }
    const { outcome, ...said } = parsed.data;
    const sheet = sheetOfSrc(said.src);
    if (sheet === null || sheet.kind === 'question') return keep(said, sheet);
    if (outcome !== undefined) return keep({ ...said, text: sheetOutcomeWords(outcome) }, sheet);
    // lane A's answer: its structure from the record, unless the outcome is already kept (sminos's resend)
    const source = deps.sheet;
    try {
      if (source === undefined || journal.has(onQuestionsProject(said, sheet).src)) return keep(said, sheet);
    } catch (error) {
      return log(`an entry of ${said.project} could not be recorded: ${messageOf(error)}`);
    }
    source.read(sheet.engineSessionId).then(
      (model) => {
        if (stopped) return;
        // the record stored under the event's session, and no other the address resolves to (a keeper's own record)
        const found = model === null || model.session !== sheet.engineSessionId ? null : sheetOutcomeOf(model, sheet.id);
        keep(found === null ? said : { ...said, text: sheetOutcomeWords(found.outcome) }, sheet);
      },
      (error: unknown) => {
        if (stopped) return;
        log(`the sheet of ${sheet.engineSessionId} could not be read for an outcome lane A told: ${messageOf(error)}`);
        keep(said, sheet);
      },
    );
  };
  const keep = (entry: NewHostEntry, sheet: SheetOf | null): void => {
    try {
      const stored = journal.record(sheet === null ? entry : onQuestionsProject(entry, sheet), now());
      if (stored === null) return;
      deps.emit('channel.changed', { project: stored.project, entry: stored });
      // a sheet question recorded, by either lane: its outcome may already be in the record (the question sheet's C5, §Z)
      if (sheet !== null && sheet.kind === 'question') {
        const appSessionId = stored.appSessionId ?? deps.index.sessions.getByEngineId(sheet.engineSessionId as SessionId)?.appId ?? null;
        if (appSessionId !== null) laneB?.questionRecorded(appSessionId, sheet.engineSessionId);
      }
    } catch (error) {
      log(`an entry of ${entry.project} could not be recorded: ${messageOf(error)}`);
    }
  };
  // A sheet entry goes to the project its question was first recorded under, whichever lane tells it and whatever
  // project the session joins by then (the question sheet's composite, §11): the journal's unique src then keeps it once.
  const onQuestionsProject = (entry: NewHostEntry, sheet: SheetOf): NewHostEntry => {
    const project = journal.sheetQuestionProject(sheet.engineSessionId, sheet.id);
    return project === null || project === entry.project ? entry : { ...entry, project, src: sheetSrc(project, sheet.engineSessionId, sheet.id, sheet.kind) };
  };

  // The org-project join: the session's checkout, and its sminos id; 'pending' until the checkout's org project is derived.
  const place = (appSessionId: AppSessionId): LaneBPlace | 'pending' | null => {
    const session = deps.index.sessions.get(appSessionId);
    if (session === null || session.projectId === null) return null;
    const org = deps.index.projects.org(session.projectId);
    if (org === null) return 'pending';
    return org.smnsId === null ? null : { project: org.smnsId, engineSessionId: session.engineSessionId };
  };

  deps.register('channel.history', ({ project, before, limit }) => journal.history({ project, ...(before === undefined ? {} : { before }), limit: limit ?? HISTORY_LIMIT_MAX }, now()));

  const offs: (() => void)[] = [];
  if (deps.index.unavailable === null) {
    try {
      journal.prune(now());
    } catch (error) {
      log(`the journal could not be pruned at start: ${messageOf(error)}`);
    }
    const source = new LaneBSource({ place, record, recorded: (src) => journal.has(src), sheetPlace: (session, id) => journal.sheetPlace(session, id), log, ...(deps.sheet === undefined ? {} : { sheet: deps.sheet }) });
    laneB = source;
    const guarded = (what: string, read: () => void) => {
      try {
        read();
      } catch (error) {
        log(`${what} could not be read: ${messageOf(error)}`);
      }
    };
    offs.push(
      deps.onEvent('session.eventBatch', ({ appSessionId, events }) => guarded(`a batch of ${appSessionId}`, () => source.onEvents(appSessionId as AppSessionId, events))),
      deps.onEmitted('ownerChannel.changed', ({ appSessionId, state }) => guarded(`the owner channel's state of ${appSessionId}`, () => source.ownerChanged(state))),
      deps.index.projects.onChange(() => guarded('the held entries', () => source.placesChanged())),
      () => source.stop(),
    );
  } else log(`lane B's entries are not kept: index unavailable: ${deps.index.unavailable}`);

  return {
    record,
    stop: () => {
      stopped = true;
      offs.splice(0).forEach((off) => off());
    },
  };
}
