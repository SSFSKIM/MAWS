// How the session in view stands, gathered from the stores for the Now card and the line over a tab (./stand.ts has the
// rule, ./last-turn.ts the transcript's part). Followed only while what calls it is on screen.
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark, type MachineMark } from '../../app/machine-mark';
import { readable, useWhileShown } from '../../app/shown';
import { useSessionControls } from '../../session/controls/controls-for';
import { useRemoteStanding } from '../../lane-b/remote-standing';
import { listedStateOf } from '../../sessions/listed-state';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useCompactingSince } from '../../stores/compacting';
import { useLaneAState } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import { backgroundRunning, emptyGraph, runningAgents } from '../../tools/agents/model/task-graph';
import { useTaskGraph } from '../../tools/agents/store';
import { useBackgroundGraph } from './BackgroundWork';
import { digestWords, type SaidAndDone } from './last-turn';
import { useSaidAndDone, useTranscriptRead, type TranscriptRead } from './session-transcript';
import { askedSince, standOf, type Stand } from './stand';

const sessions = readable(useSessions);
const attention = readable(useAttention);
const graphs = readable(useTaskGraph);
const EMPTY_GRAPH = emptyGraph();

export interface SessionStand extends SaidAndDone {
  stand: Stand;
  machine: MachineMark;
  read: TranscriptRead;
  reason: string | null; // why the transcript could not be read
  line: string | null; // the listing's last line, for the time its transcript is not read
}

export function useSessionStand(session: AppSessionId): SessionStand {
  const machine = useMachineMark(session);
  const digest = useWhileShown(sessions, (s) => s.digests.get(session) ?? null);
  const listed = useWhileShown(sessions, (s) => s.listed.get(session));
  const record = useWhileShown(sessions, (s) => s.records.get(session));
  const asks = useWhileShown(attention, (s) => askedSince(selectPendingOf(s, session)));
  const compacting = useCompactingSince(session) !== null;
  const controls = useSessionControls(session);
  const bridge = useLaneAState(session)?.bridge;
  const agents = useWhileShown(graphs, (s) => runningAgents(s.entries.get(session)?.graph ?? EMPTY_GRAPH) > 0);
  const commands = backgroundRunning(useBackgroundGraph(session)).length > 0;
  const { read, reason } = useTranscriptRead(session);
  const said = useSaidAndDone(session);
  const kept = useRemoteStanding(session)?.kept ?? null; // RW5: then the record, the listing and the tasks may be as old as the transcript, and nothing says what runs
  const stand = standOf(
    {
      offline: !machine.local && machine.offline,
      away: machine.words,
      // only a live bridge knows the turn and mirrors what waits in it; without one the engine's record or the listing says
      turn: kept === null && bridge === 'live' ? (controls?.turn() ?? null) : null,
      digest,
      held: kept === null ? (record?.held ?? null) : null,
      listed: kept !== null ? null : record === undefined || listed?.lane === 'A' ? (listed?.state ?? null) : listedStateOf(digest, listed),
      asks,
      work: kept === null && (agents || commands),
      compacting,
      read: read === 'read',
      last: said.turn,
      kept,
    },
    machine.name,
  );
  return { ...said, stand, machine, read, reason, line: digestWords(digest?.lastAssistantLine ?? null) };
}
