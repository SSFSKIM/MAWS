// The Background card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 7): what the session left running,
// its agents apart: commands, workflows and monitors, the sessions it started, and its scheduled prompts, in the order
// they started. A command's row opens its last output in place (./output-tail.ts) and offers Stop, which asks no question,
// as in the Background tasks panel; a session's row goes to that session; a workflow's or a monitor's to the panel; a
// prompt's to the call that made it. What ended is a count that opens in place; the newest failures stay named, with their
// last two lines under them, until their rows are pressed or the same is started again. While the pointer is in the card no row leaves it. It reads what the panel reads: the graph of a session live
// here; else the graph's workflows with the jobs a terminal's transcript gives, merged by the panel's one rule.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { formatDayTime } from '@shared/app/date-format';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, TaskId } from '@shared/graph/ids';
import type { Peer } from '@shared/peers/model';
import { machineOf } from '@shared/machine/address';
import { useMachineMark } from '../../app/machine-mark';
import { readable, useHoldsWhileShown, useSameWhileShown, useShown, useWhileShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { useDrivenJobs } from '../../lane-a/jobs/lane-jobs';
import { stopSessionTask, useSessionControls } from '../../session/controls/controls-for';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useMachines } from '../../stores/machines';
import { machineName } from '../../stores/org-projects';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { withJobs, type BackgroundParams } from '../../tools/agents/background/BackgroundTool';
import { useScheduledFile } from '../../tools/agents/background/scheduled-file';
import { BACKGROUND_COPY } from '../../tools/agents/copy';
import { openLog } from '../../tools/agents/log/LogTool';
import { KindMark } from '../../tools/agents/marks';
import { elapsedOf, formatIn, spanWords } from '../../tools/agents/model/elapsed';
import { createdCrons, cronHistoryActivity, scheduledRows, sessionCrons, type ScheduledRow } from '../../tools/agents/model/scheduled';
import { emptyGraph, type TaskGraph, type TaskNode } from '../../tools/agents/model/task-graph';
import { useTaskGraph } from '../../tools/agents/store';
import { SLOW_TICK_MS, STOP_DOUBT_MS, useTicker } from '../../tools/agents/subagents/shared';
import { AGENT_TOOL_IDS } from '../../tools/agents/tool-ids';
import { PEERS_COPY } from '../../tools/peers/copy';
import { openPeerTab } from '../../tools/peers/PeerDrillIn';
import { PeersIcon } from '../../tools/peers/PeersIcon';
import { rowStateOf } from '../../tools/peers/row-state';
import { showPeers, usePeers } from '../../tools/peers/store';
import { goToCall } from '../../transcript/far/go';
import type { TurnId } from '../../transcript/model/rows';
import { EarlierNote, useLeftOut } from '../../lane-b/EarlierNote'; // RW10 G13
import { Mark } from '../../ui/Mark';
import { STANDING_COPY } from '../../ui/standing';
import { UnavailableButton } from '../../ui/tip';
import { CARDS_COPY } from '../copy';
import { panelHost } from '../host';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { backgroundList, withKept, type BackgroundItem, type BackgroundList } from './background-model';
import { TAIL_LINES, useOutputTail, type Tail } from './output-tail';
import { CardFrame, Counts, FOCUS, MoreButton, RunMark, useCardChoice, useHeldWhile } from './parts';
import { bringForward, useSaidAndDone, useTranscriptRead } from './session-transcript';

const COPY = CARDS_COPY.background;
const EMPTY_GRAPH = emptyGraph();
const NO_STOPS: ReadonlySet<string> = new Set();
const graphStore = readable(useTaskGraph);
const sessionsStore = readable(useSessions);
const transcripts = readable(useTranscriptStore);
const peersStore = readable(usePeers);

// The graph the Background tasks panel lists (`BackgroundTool.tsx`'s list): a session a terminal drives through its
// bridge is not live here, whatever engine status MAWS kept from an earlier run of it; its jobs come from its watch.
// The markers under the composer (`composer/frame/RunningMarkers.tsx`) count and open through this file too.
export function useBackgroundGraph(appSessionId: AppSessionId): TaskGraph {
  const graph = useWhileShown(graphStore, (s) => s.entries.get(appSessionId)?.graph ?? EMPTY_GRAPH);
  const live = useLiveHere(appSessionId);
  const driven = useDriven(appSessionId);
  const jobs = useDrivenJobs(appSessionId, driven);
  return useMemo(() => (live ? graph : withJobs(graph, jobs ?? [], NO_STOPS, appSessionId)), [live, graph, jobs, appSessionId]);
}
function useDriven(appSessionId: AppSessionId): boolean {
  const controls = useSessionControls(appSessionId);
  return controls !== null && controls.turn() !== null;
}
function useLiveHere(appSessionId: AppSessionId): boolean {
  const known = useWhileShown(sessionsStore, (s) => s.engine.get(appSessionId) !== undefined);
  return !useDriven(appSessionId) && known;
}

export const openBackground = (appSessionId: AppSessionId, params: Omit<BackgroundParams, 'appSessionId'> = {}) =>
  panelHost.addTool(AGENT_TOOL_IDS.background, { appSessionId, params: { ...params, appSessionId } });

// The panel at one task: a workflow at its run.
export const openBackgroundTask = (appSessionId: AppSessionId, node: TaskNode) => openBackground(appSessionId, node.kind === 'workflow' ? { taskId: node.taskId, view: 'run' } : { taskId: node.taskId });

// ---- failures the person has not seen yet, for this run ------------------------------------------------------------
// A failure is named from the first reading of the session's cards on: of what ended before what was asked last nothing
// is claimed, since nobody can tell whether it was seen.
interface Failures {
  heard: ReadonlyMap<AppSessionId, string | null>;
  seen: ReadonlySet<string>;
}
export const useBackgroundFailures = create<Failures>()(() => ({ heard: new Map(), seen: new Set() }));
const seenKey = (session: AppSessionId, taskId: string) => `${session}\n${taskId}`;
const markSeen = (session: AppSessionId, taskId: string) => useBackgroundFailures.setState((s) => (s.seen.has(seenKey(session, taskId)) ? s : { seen: new Set(s.seen).add(seenKey(session, taskId)) }));

const NO_EVENTS: readonly SessionEvent[] = [];
const NO_TURNS: readonly TurnId[] = [];
const NO_EARLIER: readonly string[] = [];

/** The session's scheduled prompts, as the Background tasks panel reads them; its project's file only when one of them is kept there. */
function useScheduled(appSessionId: AppSessionId): ScheduledRow[] {
  const loaded = useWhileShown(transcripts, (s) => s.activity(appSessionId));
  const history = useWhileShown(transcripts, (s) => s.entries[appSessionId]?.cronHistory);
  const hidden = useWhileShown(transcripts, (s) => s.entries[appSessionId]?.state.hidden?.turns ?? NO_TURNS);
  const loose = useWhileShown(transcripts, (s) => s.entries[appSessionId]?.state.loose ?? NO_EVENTS);
  const activity = useMemo(() => {
    if (!history?.length) return loaded;
    const rewinds = loose.flatMap((event) => (event.kind === 'boundary.rewind' ? [event.targetMessageUuid] : []));
    return [...cronHistoryActivity(history, { hidden, rewinds }), ...loaded];
  }, [history, hidden, loose, loaded]);
  const created = useMemo(() => createdCrons(activity), [activity]);
  const now = useTicker(created.length > 0, SLOW_TICK_MS);
  const record = useHeldRecord(appSessionId);
  const shown = useShown();
  const file = useScheduledFile(appSessionId, shown && created.some((job) => job.durable) ? record : null);
  const durable = file?.status === 'ok' ? file.jobs : null;
  const live = useLiveHere(appSessionId);
  const driven = useDriven(appSessionId);
  return useMemo(
    () => (created.length === 0 ? [] : scheduledRows({ created, session: sessionCrons(activity, now), durable, engineSessionId: record?.engineSessionId ?? null, earlier: record?.continuedFrom ?? NO_EARLIER, live: live || driven, now })),
    [created, activity, durable, record, live, driven, now],
  );
}

const NO_PEERS: readonly Peer[] = [];
/** Everything the card and the line over a tab count of the session's background, and the holds they read it by. */
export function useBackground(appSessionId: AppSessionId): BackgroundList {
  const graph = useBackgroundGraph(appSessionId);
  useHoldsWhileShown([appSessionId], (key) => showPeers(key as AppSessionId));
  const peers = useSameWhileShown(peersStore, (s) => {
    const read = s.answers.get(appSessionId);
    return read?.ok ? read.spawned : NO_PEERS;
  });
  const { asked } = useSaidAndDone(appSessionId);
  const { read } = useTranscriptRead(appSessionId);
  const heard = useBackgroundFailures((s) => s.heard.get(appSessionId));
  useEffect(() => {
    if (read === 'read') useBackgroundFailures.setState((s) => (s.heard.has(appSessionId) ? s : { heard: new Map(s.heard).set(appSessionId, asked) }));
  }, [appSessionId, read, asked]);
  const seen = useBackgroundFailures((s) => s.seen);
  const scheduled = useScheduled(appSessionId);
  return useMemo(() => {
    const own = new Set([...seen].filter((key) => key.startsWith(`${appSessionId}\n`)).map((key) => key.slice(appSessionId.length + 1)));
    return backgroundList({ graph, peers, scheduled, since: asked, heard: heard === undefined ? asked : heard, seen: own });
  }, [graph, peers, scheduled, asked, heard, seen, appSessionId]);
}

const ROWS = 8;
const failedTask = (item: BackgroundItem | undefined): boolean => item?.kind === 'task' && item.node.status === 'failed';

export function BackgroundCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const list = useBackground(appSessionId);
  const { items, finished } = list;
  const [inside, setInside] = useState(false);
  const [output, setOutput] = useState<string | null>(null); // the row whose output is open
  const all = useMemo(() => new Map([...items, ...finished].map((item) => [item.id, item])), [items, finished]);
  // Rows keep their places while the pointer is in the card or their output is open
  const wanted = items.map((item) => item.id);
  const [kept, setKept] = useState<readonly string[]>(wanted);
  const stay = kept.filter((id) => all.has(id) && (inside || id === output));
  const drawn = withKept(stay.length === 0 ? [] : kept.filter((id) => stay.includes(id) || wanted.includes(id)), wanted);
  if (drawn.join('\n') !== kept.join('\n')) setKept(drawn);
  const goesOn = useHeldWhile(drawn.length > 0, inside);
  const fold = useCardChoice(appSessionId, 'background', goesOn);
  const done = useCardChoice(appSessionId, 'background-done', false);
  const rest = useCardChoice(appSessionId, 'background-all', false);
  const now = useTicker(fold.open, SLOW_TICK_MS);
  const leftOut = useLeftOut(appSessionId, 'jobs', list.scheduled); // RW10 G13
  if (drawn.length === 0 && finished.length === 0) return null;
  const over = drawn.length > ROWS + 1 && !rest.open ? drawn.length - ROWS : 0;
  const ended = finished.filter((item) => !drawn.includes(item.id));
  const failed = drawn.filter((id) => failedTask(all.get(id))).length; // one whose output is open too, though it is seen
  const row = (item: BackgroundItem, named: boolean) => (
    <BackgroundRow
      key={item.kind === 'task' ? JSON.stringify([appSessionId, item.node.conversation, item.node.outputAgent, item.id, item.node.toolUseId]) : item.id}
      appSessionId={appSessionId}
      item={item}
      now={now}
      open={output === item.id}
      named={named}
      onOutput={() => {
        setOutput(output === item.id ? null : item.id);
        markSeen(appSessionId, item.id);
      }}
    />
  );
  return (
    <CardFrame
      title={COPY.title}
      onInside={setInside}
      fold={fold}
      right={
        <Counts
          parts={[
            { n: list.running, words: COPY.running },
            { n: list.running === 0 ? list.scheduled : 0, words: COPY.scheduled },
            { n: failed, words: COPY.failed, tone: 'text-danger' },
            { n: list.running + list.scheduled + failed === 0 ? ended.length : 0, words: COPY.ended },
          ]}
        />
      }
    >
      {drawn.slice(0, drawn.length - over).map((id) => row(all.get(id)!, true))}
      {over > 0 && <MoreButton expanded={false} onClick={rest.onToggle}>{COPY.more(over)}</MoreButton>}
      {ended.length > 0 && (
        <MoreButton expanded={done.open} onClick={done.onToggle}>
          {COPY.finished(ended.length, ended.filter(failedTask).length)}
        </MoreButton>
      )}
      {done.open && ended.map((item) => row(item, false))}
      <EarlierNote appSessionId={appSessionId} count={list.scheduled} missing={leftOut} className="pr-2 pl-[29px]" />
    </CardFrame>
  );
}

const LINE = 'group/bg relative flex min-h-[29px] min-w-0 items-center gap-2 rounded-md px-1.5 py-[3px] hover:bg-bg-hover';

interface RowProps { appSessionId: AppSessionId; item: BackgroundItem; now: number; open: boolean; named: boolean; onOutput(): void }
function BackgroundRow({ appSessionId, item, now, open, named, onOutput }: RowProps) {
  if (item.kind === 'session') return <SessionRow appSessionId={appSessionId} peer={item.peer} />;
  if (item.kind === 'scheduled') return <PromptRow appSessionId={appSessionId} row={item.row} now={now} />;
  return <TaskRow appSessionId={appSessionId} node={item.node} now={now} open={open} named={named} onOutput={onOutput} />;
}

function Line({ icon, name, detail, right, tone = 'text-fg-muted', data, expanded, onPress, act }: {
  icon: ReactNode; name: string; detail?: string | null; right: ReactNode; tone?: string; data: string; expanded?: boolean; onPress: () => void; act?: ReactNode;
}) {
  return (
    <div data-background-row={data} className={LINE}>
      <button type="button" aria-expanded={expanded} title={detail ?? name} aria-label={[name, detail, typeof right === 'string' ? right : null].filter(Boolean).join(', ')} onClick={onPress} className={`absolute inset-0 rounded-md ${FOCUS}`} />
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-2">
        <span aria-hidden className="grid size-[15px] shrink-0 place-items-center text-fg-muted">{icon}</span>
        <span className="min-w-0 truncate">
          {name}
          {detail != null && <span className="ml-1.5 text-fg-muted">{detail}</span>}
        </span>
      </span>
      <span data-part="right" className={`pointer-events-none relative shrink-0 text-ui-sm whitespace-nowrap tabular-nums ${tone} ${act ? 'group-has-[:focus-visible]/bg:hidden group-hover/bg:hidden' : ''}`}>{right}</span>
      {act && <span className="relative hidden shrink-0 group-has-[:focus-visible]/bg:block group-hover/bg:block">{act}</span>}
    </div>
  );
}

const ENDED: Partial<Record<TaskNode['status'], { words: string; tone: string }>> = { failed: { words: COPY.failedWord, tone: 'text-danger' }, stopped: { words: BACKGROUND_COPY.status.stopped, tone: 'text-fg-muted' } };

function TaskRow({ appSessionId, node, now, open, named, onOutput }: { appSessionId: AppSessionId; node: TaskNode; now: number; open: boolean; named: boolean; onOutput(): void }) {
  const running = node.status === 'running';
  const live = useLiveHere(appSessionId);
  const { stop, state, error } = useStop(appSessionId, node, live);
  const capability = useSessionControls(appSessionId)?.capability('stop-task') ?? null;
  const gap = capability !== null && !capability.available ? capability.reason : null;
  const elapsed = elapsedOf(node, now);
  const time = elapsed === null ? '' : spanWords(elapsed);
  const shell = node.kind === 'shell';
  const stopping = node.stopping || state === 'stopping';
  return (
    <>
      <Line
        icon={<KindMark kind={node.kind} className="size-3.5" />}
        data={node.taskId}
        name={node.description}
        right={running ? (stopping ? COPY.stopping : time) : (ENDED[node.status]?.words ?? time)}
        tone={ENDED[node.status]?.tone}
        expanded={shell ? open : undefined}
        onPress={shell ? onOutput : () => (markSeen(appSessionId, node.taskId), openBackgroundTask(appSessionId, node))}
        act={
          running && (live || capability !== null) ? (
            <UnavailableButton reason={gap}>
              <button type="button" aria-label={COPY.stopName(node.description)} disabled={gap === null && stopping} onClick={stop} className={`rounded-sm px-1 text-ui-sm text-fg-muted ${FOCUS} hover:text-fg aria-disabled:text-fg-faint disabled:text-fg-faint`}>
                {stopping ? COPY.stopping : COPY.stop}
              </button>
            </UnavailableButton>
          ) : undefined
        }
      />
      {error !== null && <p role="alert" className="m-0 py-0.5 pr-1.5 pl-[29px] text-ui-sm wrap-anywhere text-danger">{BACKGROUND_COPY.stopFailed(error)}</p>}
      {state === 'doubt' && running && <p role="status" className="m-0 py-0.5 pr-1.5 pl-[29px] text-ui-sm text-warning">{BACKGROUND_COPY.stopUncertain}</p>}
      {shell && named && !open && node.status === 'failed' && <LastWords appSessionId={appSessionId} node={node} />}
      {shell && open && <Output appSessionId={appSessionId} node={node} live={live} />}
    </>
  );
}

// A stop asked for from the row: MAWS's own session's marks its node stopping until the engine ends it; a terminal's goes
// to its bridge, whose answer may be that nobody knows, which the row says until the job ends or Stop is offered again.
function useStop(appSessionId: AppSessionId, node: TaskNode, live: boolean): { stop: () => void; state: 'idle' | 'stopping' | 'doubt'; error: string | null } {
  const [state, setState] = useState<'idle' | 'stopping' | 'doubt'>('idle');
  const [error, setError] = useState<string | null>(null);
  const stop = () => {
    setError(null);
    if (live) {
      void useTaskGraph.getState().stop(appSessionId, node.taskId as TaskId).then((result) => setError(result.ok ? null : result.message));
      return;
    }
    setState('stopping');
    void stopSessionTask(appSessionId, node.taskId).then((result) => {
      if (result.state === 'refused') {
        setState('idle');
        setError(result.message);
      } else if (result.state === 'unknown') setTimeout(() => setState('doubt'), STOP_DOUBT_MS);
    });
  };
  return { stop, state, error };
}

// The last two lines of a command that failed, under its row until the person has seen it; read once, and nothing where
// there are none or they cannot be read, which its whole output says when the row is pressed.
function LastWords({ appSessionId, node }: { appSessionId: AppSessionId; node: TaskNode }) {
  const { tail } = useOutputTail(appSessionId, node, true);
  const lines = tail.phase === 'text' ? tail.text.split('\n').filter((line) => line.trim() !== '').slice(-2) : [];
  if (lines.length === 0) return null;
  return (
    <pre data-part="last-words" className="mt-0 mr-1.5 mb-1.5 ml-[29px] line-clamp-4 rounded-md bg-bg-hover px-2 py-[7px] font-mono text-[length:var(--text-code)] leading-[17px] whitespace-pre-wrap wrap-anywhere text-fg-muted">
      {lines.join('\n')}
    </pre>
  );
}

function Output({ appSessionId, node, live }: { appSessionId: AppSessionId; node: TaskNode; live: boolean }) {
  const { tail, again, ref } = useOutputTail(appSessionId, node, true);
  const machine = useMachineMark(appSessionId);
  const words = tail.phase === 'reading' && !machine.local && machine.offline ? STANDING_COPY.offline(machine.name) : outputWords(tail);
  return (
    <div data-part="output" className="mr-1.5 mb-1.5 ml-[29px] flex min-w-0 flex-col items-start">
      {/* its room is taken from the first line, so what is under it does not jump as it is read */}
      <pre aria-label={COPY.output(node.description)} tabIndex={0} style={{ maxHeight: `calc(${TAIL_LINES} * 17px + 14px)` }} className={`m-0 min-h-[31px] w-full overflow-auto rounded-md bg-bg-hover px-2 py-[7px] font-mono text-[length:var(--text-code)] leading-[17px] whitespace-pre-wrap wrap-anywhere text-fg-muted ${FOCUS}`}>
        {words}
      </pre>
      <span className="flex gap-2">
        {tail.phase === 'failed' && tail.retry && <button type="button" onClick={again} className={QUIET}>{COPY.retry}</button>}
        {(ref || (live && node.outputFile !== null)) && <button type="button" onClick={() => openLog(appSessionId, node.outputFile, node.description, ref)} className={QUIET}>{COPY.whole}</button>}
        {!live && <button type="button" onClick={() => openBackgroundTask(appSessionId, node)} className={QUIET}>{COPY.details}</button>}
      </span>
    </div>
  );
}
const QUIET = `mt-1 rounded-sm text-ui-sm text-fg-muted ${FOCUS} hover:text-fg`;

const outputWords = (tail: Tail): string => {
  switch (tail.phase) {
    case 'reading':
      return COPY.readingOutput;
    case 'text':
      return tail.text === '' ? COPY.noOutput : tail.text;
    case 'unnamed':
      return COPY.noPath;
    case 'gone':
      return COPY.outputGone;
    case 'failed':
      return tail.reason;
  }
};

// A session it started, in the words the Peers tool has for it; pressing goes to that session.
function SessionRow({ appSessionId, peer }: { appSessionId: AppSessionId; peer: Peer }) {
  const digest = useWhileShown(sessionsStore, (s) => s.digests.get(peer.target));
  const listed = useWhileShown(sessionsStore, (s) => s.listed.get(peer.target));
  const pending = useAttention((s) => selectPendingOf(s, peer.target));
  const machine = useMachines((s) => (peer.machine === machineOf(appSessionId) ? null : machineName(s.machines, peer.machine, ipc.localMachine)));
  const { state, word, waiting } = rowStateOf(peer, digest, listed, pending);
  const alias = peer.alias === '' ? PEERS_COPY.unnamed : peer.alias;
  return (
    <Line
      icon={state === 'working' ? <RunMark state="running" named={false} /> : <PeersIcon className="size-3.5" />}
      data={peer.target}
      name={machine === null ? alias : COPY.on(alias, machine)}
      detail={peer.worksOn === '' ? null : peer.worksOn}
      right={word ?? COPY.atRest}
      tone={waiting === null ? 'text-fg-muted' : waiting.tone === 'calm' ? 'text-info' : 'text-warning'}
      onPress={() => openPeerTab(peer.target)}
    />
  );
}

function PromptRow({ appSessionId, row, now }: { appSessionId: AppSessionId; row: ScheduledRow; now: number }) {
  const { link } = row;
  const open = () => {
    if (link === null) return void openBackground(appSessionId);
    bringForward(appSessionId);
    goToCall(appSessionId, link);
  };
  return (
    <Line
      icon={<ClockIcon />}
      data={row.id}
      name={row.prompt === '' ? row.schedule : row.prompt}
      right={row.dormant ? COPY.withSession : row.next === null ? row.schedule : row.next - now < 24 * 60 * 60 * 1000 ? COPY.next(formatIn(row.next - now)) : COPY.next(formatDayTime(row.next))}
      onPress={open}
    />
  );
}

const ClockIcon = () => (
  <Mark className="size-3.5">
    <circle cx="10" cy="10" r="7.3" />
    <path d="M10 5.8V10l2.8 1.9" />
  </Mark>
);
