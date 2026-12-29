// Agents started one after another (spec 2026-12-23, binding 6): one line that says how many and how they stand, open
// while any of them works, and under it each by its name, with how it ended, the first line of its report or what it
// does now, and its time. One agent alone is that line itself. With C8's `openSubagent` supplied, pressing an agent opens
// it. What a working agent does is read from the child's own events, which are never rendered in the parent.
import { ticks, useTranscriptStore, workingDurationMs } from '../../../stores/transcript';
import { DisclosureBody } from '../../../ui/disclosure';
import { subagentActivity } from '../../model/activity';
import { AGENTS } from '../../model/copy';
import { SUBAGENT_GLYPHS } from '../../model/glyphs';
import type { Row, SubagentRef, SubagentStatus } from '../../model/rows';
import { duration } from '../../model/time';
import { NO_ACTIONS, useDisclosure, useTranscriptContext } from '../context';
import { ListLine } from './Listing';
import { Chevron, useTicker } from './parts';
import { FactText, GutterMark } from './Told';
import { useShapeTurn } from '../../surface/context'; // perf-under-load M5a
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

type SubagentRowData = Extract<Row, { kind: 'subagent' }>;

// A child's glyph (one of the eight marks, by the model's hash of the task id), as the agent tools show it
export function SubagentGlyph({ agent, className }: { agent: SubagentRef; className?: string }) {
  return <span className={className}>{SUBAGENT_GLYPHS[agent.glyph % SUBAGENT_GLYPHS.length]}</span>;
}

const ENDED = new Set<SubagentStatus>(['finished', 'finished_with_errors', 'stopped', 'unknown']);
const MARK: Record<SubagentStatus, string | null> = { started: null, working: null, finished: '✓', finished_with_errors: '✕', stopped: '–', unknown: '–' };

function AgentLine({ row, agent, turn, now, live }: { row: SubagentRowData; agent: SubagentRef; turn: ReturnType<typeof useShapeTurn>; now: number; live: boolean }) {
  const { storeKey, actions } = useTranscriptContext();
  const open = actions.openSubagent === NO_ACTIONS.openSubagent ? null : () => actions.openSubagent(agent);
  const status = row.statuses[agent.taskId] ?? 'started';
  const told = row.told?.[agent.taskId];
  let says = told?.said ?? null;
  let fact = told?.ms == null ? null : duration(told.ms);
  if (!ENDED.has(status) && turn) {
    const activity = subagentActivity(turn, agent);
    says = row.waits?.[agent.taskId] ?? row.phases?.[agent.taskId] ?? activity.doing;
    const ms = workingDurationMs(useTranscriptStore.getState().entries[storeKey], activity.startedAt ?? row.at, now, live);
    fact = [duration(ms), ...(activity.steps > 0 ? [AGENTS.steps(activity.steps)] : [])].join(' · ');
  }
  const mark = MARK[status];
  return (
    <ListLine
      mark={<span className="transcript-agent-mark" data-status={status} role="img" aria-label={AGENTS.state[status]}>{mark ?? <span className="transcript-subagent-ring" />}</span>}
      name={open === null ? agent.name : <button type="button" className="transcript-name-link" onClick={open}>{agent.name}</button>}
      says={says}
      fact={fact}
    />
  );
}

export function SubagentRow({ row }: { row: SubagentRowData }) {
  const { storeKey } = useTranscriptContext();
  const turn = useShapeTurn(row); // perf-under-load M5a (board 951): the turn's shape, which a streamed delta does not move
  const working = !ENDED.has(row.status);
  const live = useWhileShown(transcriptStore, (state) => ticks(state, storeKey));
  // The reader's own choice, one while any works (open unless closed) and one after (closed unless opened)
  const [flipped, toggle] = useDisclosure(`agents:${working ? 'working' : 'ended'}:${row.id}`);
  const open = working !== flipped;
  const now = useTicker(working && live && (open || row.agents.length === 1));
  const lines = row.agents.map((agent) => <AgentLine key={agent.taskId} row={row} agent={agent} turn={turn} now={now} live={live} />);
  if (lines.length === 1) {
    return <div className="transcript-subagent" data-status={row.status}><div className="transcript-subagent-one"><GutterMark name="agents" />{lines}</div></div>;
  }
  const count = (...of: SubagentStatus[]) => row.agents.filter((agent) => of.includes(row.statuses[agent.taskId] ?? 'started')).length;
  const [atWork, failed, stopped, unknown] = [count('started', 'working'), count('finished_with_errors'), count('stopped'), count('unknown')];
  return (
    <div className="transcript-subagent" data-status={row.status}>
      <button type="button" className="transcript-run-line" aria-expanded={open} onClick={toggle}>
        <GutterMark name="agents" />
        <span className="transcript-run-label">{AGENTS.started(row.agents.length)}</span>
        {atWork > 0 && <FactText>{AGENTS.working(atWork)}</FactText>}
        {failed > 0 && <FactText tone="bad">{AGENTS.failed(failed)}</FactText>}
        {stopped > 0 && <FactText>{AGENTS.stopped(stopped)}</FactText>}
        {unknown > 0 && <FactText>{AGENTS.unknown(unknown)}</FactText>}
        <Chevron />
      </button>
      <DisclosureBody open={open}>
        <ul className="transcript-list">{lines.map((line) => <li key={line.key}>{line}</li>)}</ul>
      </DisclosureBody>
    </div>
  );
}
