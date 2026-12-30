// RW10 G2 (docs/doperpowers/specs/2026-12-30-rw10-pressed-acts-report.md): what this window showed of a session as a press on
// it was made: the launch that ran, or none, and the conversation. The command client sends it beside the machine for
// every act that belongs to a launch, or that may start one of another machine's sessions; main holds the act to it
// (src/main/lane-b/remote.ts), so one made on something that has ended starts nothing and touches no successor.
import type { AppSessionId } from '@shared/graph/ids';
import type { Shown } from '@shared/ipc/schema';
import { REWIND_ACTS } from '@shared/sessions/waking';
import { rowsGiven } from '../intents/rows';
import { showPressedOn } from '../ipc/client';
import { useLaneA } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';

const RUNS: ReadonlySet<string> = new Set(['starting', 'initializing', 'ready']);

export function pressedOn(name: string, appSessionId: AppSessionId): Shown {
  if (name.startsWith('laneA.')) {
    const state = useLaneA.getState().states.get(appSessionId);
    return { launch: state?.launch ?? null, conversation: state?.engineSessionId ?? null };
  }
  const { engine, records } = useSessions.getState();
  const status = engine.get(appSessionId);
  const runs = status !== undefined && RUNS.has(status.process);
  const conversation = (runs ? status.engineSessionId : null) ?? records.get(appSessionId)?.engineSessionId ?? null;
  return { launch: runs ? (status.launchId ?? null) : null, conversation, ...((REWIND_ACTS.has(name) || name === 'session.acquire') && { rows: rowsGiven(appSessionId) }) };
}

export const connectPressedOn = (): (() => void) => showPressedOn(pressedOn);
