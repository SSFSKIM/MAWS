// Environment (C8 spec *The summary*): the branch, the uncommitted change line (Review's own control, the card's one way
// into Review; UX wave U8b, l5-code-16), and the model row that opens Session info. The git facts are the git store's for
// the summary's directory (Summary.tsx holds the watch); a failed watch says why in words and draws no branch, a failed
// diff keeps the branch and says the change is unavailable. The heading says where it runs and its branch; why there is
// no branch is one of the five states (ui/standing.tsx), in the opened card.
// UX wave U8c-2 (§H; the owner's answers, Decision Log 14 of docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md):
// the folder row shows the agent's own folder (the selector's `cwd`), cut at its start when it does not fit and whole in
// its tooltip, so after a move it names the worktree; while the working folder is not the launch folder, one muted line
// "moved from <the launch folder's name>" sits directly under it. Every other row describes the checkout (`path`).
import { EffortSchema } from '@shared/engine/launch-spec';
import type { AppSessionId } from '@shared/graph/ids';
import { TRANSCRIPT_LAUNCH } from '@shared/engine/observed-facts';
import type { SessionRecord } from '@shared/graph/session';
import { modelName } from '@shared/sessions/model-label';
import type { WorkingFolder } from '@shared/sessions/working-folder';
import { useMachineMark, type MachineMark } from '../../app/machine-mark';
import { catalogueRoute } from '../../gateway/observed-route'; // P5 O7 M9
import { machineFor } from '../../ipc/machine';
import { useCommand } from '../../ipc/query';
import { NOT_A_REPOSITORY } from '../../sessions/branch-label'; // C4's message (W9: one constant for every reader)
import { GONE, type Gone } from '../../sessions/gone-folder';
import { GonePulls, OfferButton } from '../../sessions/GoneFolder';
import { FRESHNESS, useObservedFacts } from '../../sessions/observed';
import { useSessionControls } from '../../session/controls/controls-for';
import { entryOf, useGit, type GitEntry } from '../../stores/git';
import { useLaneAState } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import { Standing, type StandingState } from '../../ui/standing';
import { Tip } from '../../ui/tip';
import { CARDS_COPY, SUMMARY_COPY } from '../copy';
import { useSessionStanding } from '../session-standing';
import { changeWords } from './ChangeWords';
import { FloatingCard, type CardFold } from './FloatingCard';
import { Plugins } from './Plugins';
import { PushState } from './PushState';
import { Row, ToolButton, ToolSummary, useToolSummary } from './Section';

export function Environment({ appSessionId, record, folder, gone = null, fold }: { appSessionId: AppSessionId; record: SessionRecord; folder: WorkingFolder; gone?: Gone | null; fold: CardFold }) {
  const directory = folder.path; // the checkout
  const entry = useGit((s) => entryOf(s, machineFor(appSessionId), directory));
  const reviewSummary = useToolSummary('review');
  const status = gone === null ? (entry?.status ?? null) : null; // what git last said of a checkout that is gone says nothing now
  const machine = useMachineMark(appSessionId); // P5 O6 M5: where it runs, this Mac's as before, another's by name
  const where = machine.local ? 'This Mac' : machine.offline ? SUMMARY_COPY.machineOffline(machine.name) : machine.name;
  const missing = useSessionStanding(appSessionId, record, CARDS_COPY.environment.words); // no folder, or its machine is away
  const standing = missing ?? (gone === null && status === null ? gitStanding(entry, machine) : null);
  const branch = gone !== null ? GONE.mark(gone) : status !== null ? (status.branch ?? SUMMARY_COPY.detached(status.head)) : entry?.error === NOT_A_REPOSITORY ? SUMMARY_COPY.notRepository : null;
  return (
    <FloatingCard title="Environment" summary={[where, branch].filter(Boolean).join(' · ')} {...fold}>
      {folder.cwd !== '' && (
        <Row action={<ToolButton toolId="files" label="Files" appSessionId={appSessionId} />}>
          {/* the plain CSS cut at the start: right to left, the browser's ellipsis falls at the path's start; the path itself is isolated left to right */}
          <span data-testid="card-folder" dir="rtl" className="block truncate text-left" title={folder.cwd}>
            <bdi dir="ltr">{folder.cwd}</bdi>
          </span>
        </Row>
      )}
      {/* the launch folder's whole path its tooltip and description, the line taking the keyboard for it (ticket 815) */}
      {gone !== null && (
        <div data-testid="card-gone" className="flex flex-col gap-1 text-ui-sm text-fg-muted">
          <p className="m-0 text-ui text-fg">{GONE.title(gone)}</p>
          {gone.branch !== null && <p className="m-0 truncate" title={gone.branch}>{SUMMARY_COPY.branch(gone.branch)}</p>}
          {/* those it opened have a card of their own; with none, its branch's */}
          {(record.pullRequests ?? []).length === 0 && <GonePulls appSessionId={appSessionId} record={record} gone={gone} />}
          <p className="m-0 wrap-anywhere">{GONE.runs(gone)}</p>
          {gone.offer?.here === false && <div><OfferButton appSessionId={appSessionId} gone={gone} /></div>}
        </div>
      )}
      {gone === null && folder.moved && (
        <Tip content={folder.launch} description={folder.launch}>
          <p data-testid="moved-from" tabIndex={0} className="m-0 truncate rounded-sm text-ui-sm text-fg-muted outline-accent focus-visible:outline-2">
            {SUMMARY_COPY.movedFrom(lastSegment(folder.launch))}
          </p>
        </Tip>
      )}
      {standing !== null && <Standing inCard className="px-0! pb-0!" state={standing} />}
      {status && (
        <>
          <Row>
            <span className="block truncate">{status.branch === null ? SUMMARY_COPY.detached(status.head) : SUMMARY_COPY.branch(status.branch)}</span>
          </Row>
          {reviewSummary ? <ToolSummary toolId="review" appSessionId={appSessionId} component={reviewSummary} /> : <ChangeLine entry={entry!} />}
        </>
      )}
      {gone === null && directory !== '' && <PushState directory={directory} appSessionId={appSessionId} embedded />}
      <Row action={<ToolButton toolId="session-info" label={SUMMARY_COPY.sessionInfo} appSessionId={appSessionId} />}>
        <ModelLine record={record} directory={gone?.runsIn ?? directory} />
      </Row>
      {/* the plugins the session loaded, and the lines they keep */}
      <Plugins appSessionId={appSessionId} embedded />
    </FloatingCard>
  );
}

// W9 (H4): the model as the composer's chip names it over the route's catalogue (the same `engine.models` read the chip
// makes), with the exact id the engine reported in the tooltip, a Tip the line takes the keyboard for (ticket 815);
// Session info has the rest. UX wave U4a (decision 19): in
// `modelName`'s words, "Opus 5.5 High", and "Fast" while a live process's status says fast mode is on (the record holds
// no fast-mode state, so a session with no live process says none).
// A session a terminal runs is read from its bridge's port, and at rest from its transcript's last request, with when in
// the tooltip: its record holds at best an earlier MAWS run's model.
function ModelLine({ record, directory }: { record: SessionRecord; directory: string }) {
  const status = useSessions((s) => s.engine.get(record.appId) ?? null);
  const fast = status !== null && status.process !== 'exited' && status.fastMode.state === 'on';
  const route = catalogueRoute(null, record); // P5 O7 M9: the catalogue of what the session was observed reaching
  const catalogue = useCommand('engine.models', route === null ? { refresh: false } : { refresh: false, gateway: route, cwd: directory }, { staleTime: 60_000 }, { machine: machineFor(record.appId) });
  const controls = useSessionControls(record.appId);
  const terminal = useLaneAState(record.appId);
  const bridged = controls !== null && controls.turn() !== null;
  const driven = bridged ? (controls.bindings().model.name ?? null) : null; // null: not driven, or its bridge has not said yet
  // no process here and no bridge to ask: what the transcript last said, over the record of an earlier MAWS run
  const { facts } = useObservedFacts(record.appId, { enabled: status?.process !== 'ready' && driven === null });
  const own = bridged ? null : (record.model.resolved ?? record.model.requested);
  const last = driven === null && facts?.model && (own === null || facts.model.launchId === TRANSCRIPT_LAUNCH) ? facts.model : null;
  const id = driven !== null ? (terminal?.override?.model ?? terminal?.model ?? null) : (last?.value ?? own);
  const effort = last ? (facts?.effort?.value ?? null) : bridged ? null : (EffortSchema.safeParse(record.effort).data ?? null);
  const named = driven ?? modelName(id, catalogue.data?.models ?? [], { effort, fast });
  const tip = last ? `${last.value} · ${FRESHNESS.lastObserved(last.at)}` : id;
  return (
    <Tip content={tip} description={tip}>
      <span tabIndex={id ? 0 : undefined} className="block truncate rounded-sm text-fg-muted outline-accent focus-visible:outline-2">
        {named?.text ?? SUMMARY_COPY.modelUnknown}
      </span>
    </Tip>
  );
}

const lastSegment = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

// No status: git has not answered yet, its machine is away, the folder is in no repository, or the read failed.
function gitStanding(entry: GitEntry | undefined, machine: MachineMark): StandingState {
  const words = CARDS_COPY.environment;
  if (!machine.local && machine.offline) return { kind: 'away', machine: machine.name, since: machine.since, returns: words.returns };
  if (!entry?.error) return { kind: 'reading', what: words.reading, held: 2 };
  if (entry.error === NOT_A_REPOSITORY) return { kind: 'nothing', title: SUMMARY_COPY.notRepository };
  return { kind: 'failed', title: words.gitFailed, reason: entry.error, retry: null };
}

// The read-only change line (ChangeWords.tsx), its uncounted files its tooltip and description, on the line itself, which
// takes the keyboard while it has them (Review's own line is a button already: ReviewSummary.tsx).
function ChangeLine({ entry }: { entry: GitEntry }) {
  const { words, uncounted } = changeWords(entry);
  return (
    <p className="text-ui-sm text-fg-muted">
      <Tip content={uncounted} description={uncounted}>
        <span data-testid="change-line" tabIndex={uncounted ? 0 : undefined} className="rounded-sm outline-accent focus-visible:outline-2">
          {words}
        </span>
      </Tip>
    </p>
  );
}
