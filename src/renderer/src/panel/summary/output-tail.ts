// The end of a background command's output, for its row in the Background card (docs/doperpowers/specs/2026-12-23-right-
// sidebar-design.md, Binding 7): read while its row is open and on screen, and again every REREAD_MS while the command
// runs. On this Mac read the reported file. Elsewhere request the latest end of the named job (not a
// continuation); an older terminal retains its subscription tail, never an unrestricted path read.
import { useEffect, useMemo, useState } from 'react';
import { RESULTS_CAPABILITY, type ResultRef } from '@shared/ipc/schema/history';
import { ipc } from '../../ipc/client';
import { useMachines } from '../../stores/machines';
import { readResult, ResultError } from '../../transcript/source/result';
import { CARDS_COPY } from '../copy';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { stripAnsi } from '@shared/wire/ansi';
import { useShown } from '../../app/shown';
import { machineFor } from '../../ipc/machine';
import { OUTPUT_TAIL, type OutputView } from '../../lane-a/jobs/output-requests';
import { isRemoteLaneA } from '../../lane-a/remote-session';
import { agentWorkClient } from '../../tools/agents/client';
import { jobRef, type TaskNode } from '../../tools/agents/model/task-graph';

const REREAD_MS = 2_000;
export const TAIL_LINES = 10;

export type Tail =
  | { phase: 'reading' }
  | { phase: 'text'; text: string } // '': it wrote nothing yet
  | { phase: 'unnamed' } // the engine has not said where it goes
  | { phase: 'gone' }
  | { phase: 'failed'; reason: string; retry: boolean };

/** The last lines as a terminal would leave them: a line written over keeps its last writing. */
export function lastLines(content: string, lines = TAIL_LINES): string {
  const all = stripAnsi(content).replace(/\r\n/g, '\n').split('\n').map((line) => line.slice(line.lastIndexOf('\r') + 1).trimEnd());
  while (all.length > 0 && all.at(-1) === '') all.pop();
  return all.slice(-lines).join('\n');
}

const tailOfView = (view: OutputView | undefined): Tail => {
  switch (view?.phase) {
    case undefined:
    case 'checking':
      return { phase: 'reading' };
    case 'asking':
      return view.last === null ? { phase: 'reading' } : { phase: 'text', text: lastLines(view.last.text) };
    case 'ok':
      return { phase: 'text', text: lastLines(view.answer.text) };
    case 'missing':
      return view.path === null ? { phase: 'unnamed' } : { phase: 'gone' };
    case 'refused':
      return { phase: 'failed', reason: view.reason, retry: false };
    case 'unknown':
      return { phase: 'gone' };
  }
};

async function readTail(machine: MachineRef, path: string, known: number): Promise<{ text: string; bytes: number }> {
  const read = (offset: number) => agentWorkClient().readSpill(machine, { path, offset, length: OUTPUT_TAIL * 2 });
  let page = await read(Math.max(0, known - OUTPUT_TAIL));
  if (page.offset + page.length < page.bytes || page.bytes < known) page = await read(Math.max(0, page.bytes - OUTPUT_TAIL)); // it grew past the page, or started over
  return { text: lastLines(page.content), bytes: page.bytes };
}

// Another machine's terminal session's, over the page's subscription of it; its module loads with the first one asked for.
function followRemote(session: AppSessionId, taskId: string, running: boolean, say: (tail: Tail) => void): () => void {
  let release: (() => void) | null = null;
  let over = false;
  void import('../../lane-a/remote-source').then(({ holdRemoteTranscript, remoteTranscriptOf }) => {
    if (over) return;
    const plane = remoteTranscriptOf(session);
    const letGo = holdRemoteTranscript(session, plane);
    const place = () => say(tailOfView(plane.outputs.state.getState().open.get(taskId)));
    const off = plane.outputs.state.subscribe(place);
    plane.outputs.open(taskId);
    place();
    const timer = running ? setInterval(() => plane.outputs.refresh(taskId), REREAD_MS) : null;
    release = () => {
      if (timer !== null) clearInterval(timer);
      off();
      plane.outputs.close(taskId);
      letGo();
    };
  });
  return () => {
    over = true;
    release?.();
  };
}

export function useOutputTail(session: AppSessionId, node: TaskNode, open: boolean): { tail: Tail; again: () => void; ref?: ResultRef } {
  const shown = useShown() && open;
  const machine = machineFor(session);
  const remote = machine !== ipc.localMachine;
  const older = useMachines(s => s.machines.get(machine)?.capabilities?.includes(RESULTS_CAPABILITY) === false);
  const subscription = older && isRemoteLaneA(session);
  const { taskId, toolUseId, conversation, outputAgent } = node;
  const ref = useMemo(() => remote ? jobRef({ taskId, toolUseId, conversation, outputAgent }) : undefined, [remote, taskId, toolUseId, conversation, outputAgent]);
  const path = node.outputFile;
  const running = node.status === 'running';
  const [asked, setAsked] = useState(0);
  const [tail, setTail] = useState<Tail>({ phase: 'reading' });
  useEffect(() => {
    if (!shown) return;
    // asked again as the command ends: what was read stays drawn until the new answer
    if (subscription) return followRemote(session, taskId, running, (next) => setTail((last) => (next.phase === 'reading' && last.phase === 'text' ? last : next)));
    if (remote ? !ref : path === null) return;
    let over = false;
    let known = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      try {
        if (ref) {
          const part = await readResult(ipc, machine, { ...ref, offset: 0, length: OUTPUT_TAIL, tail: true });
          if (!over) setTail({ phase: 'text', text: lastLines(part.content) });
        } else {
          const { text, bytes } = await readTail(machine, path!, known);
          known = bytes;
          if (!over) setTail({ phase: 'text', text });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const reason = remote ? message : `${CARDS_COPY.background.couldNotOutput}. ${message}`;
        if (!over) setTail({ phase: 'failed', reason, retry: !remote || (error instanceof ResultError && error.retry) });
        return;
      }
      if (!over && running) timer = setTimeout(() => void read(), REREAD_MS);
    };
    void read();
    return () => {
      over = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [shown, remote, subscription, ref, machine, session, taskId, path, running, asked]);
  const unnamed = !subscription && (remote ? !ref : path === null);
  return { ref, tail: unnamed ? { phase: 'unnamed' } : tail, again: () => (setTail({ phase: 'reading' }), setAsked((n) => n + 1)) };
}
