// The engine's requests to MAWS as its desktop surface, answered by this window (R2; the waves plan's R2 rulings): a
// plugin's `$.ui.copy` writes the clipboard and says "Copied"; its `$.prompt.read`, `$.prompt.fill` and
// `$.prompt.suggest` read, fill and suggest through the composer of the session, as a pane of this window shows it (the
// composer's prompt port, stores/composer.ts). A session shown with no composer mounted refuses at once; one no pane of
// this window shows is left to the host, which refuses for it just inside the engine's 5 s. Live batches only: a
// snapshot never answers a request twice. A request older than the host's refusal (less a margin for the answer's own
// trip) is skipped with no side effect and no answer: the plugin was already told no, so filling the draft or the
// clipboard then would act on a refused call. The age is the event's `at` (the host's clock, this machine's) against
// now; a request handled just inside the margin can still race the refusal, and then its answer finds nothing pending.
// Ticket 627: a session on another machine over RL2 takes no answer from here (the window's helper says so), so its asks
// are left unanswered, as that machine's mod sees them, with no refused round trip on each.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { SURFACE_ANSWER_MS, type SurfaceAnswer } from '@shared/engine/surface';
import type { MawsBridge } from '@shared/ipc/schema';
import { shownHere } from '../app/plugin-toasts';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { remoteUnavailableOf } from '../lane-b/remote-unavailable';
import { ipc } from '../ipc/client';
import { useComposerStore } from '../stores/composer';
import { toast } from '../stores/notices';

export const ASK_COPY = { copied: 'Copied' };

type Ask = Extract<SessionEvent, { kind: 'plugin.ask' }>;

// How old a request may be when handled: the host's refusal less the answer's trip back to it.
export const ASK_ACTIONABLE_MS = SURFACE_ANSWER_MS - 500;
const expired = (ask: Ask, now: number): boolean => {
  const at = Date.parse(ask.at);
  return Number.isFinite(at) && now - at > ASK_ACTIONABLE_MS;
};

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// The answer this window gives, or null when the request is not this window's to answer.
async function answerOf(appSessionId: AppSessionId, ask: Ask): Promise<SurfaceAnswer | null> {
  if (ask.ask === 'copy') {
    const copied = await copy(ask.text ?? '');
    if (copied) toast({ id: `plugin-copy:${ask.id}`, level: 'info', text: ASK_COPY.copied, actions: [], dismissible: true, durationMs: 2000 });
    return { ask: 'copy', copied };
  }
  if (!shownHere(appSessionId)) return null;
  const prompt = useComposerStore.getState().focusTargets.get(appSessionId)?.prompt;
  switch (ask.ask) {
    case 'prompt_read':
      return { ask: 'prompt_read', ...(prompt?.read() ?? { text: '', cursor: 0 }) };
    case 'prompt_fill':
      return { ask: 'prompt_fill', filled: prompt?.fill(ask.text ?? '', ask.mode ?? 'replace', ...(ask.cursor === undefined && ask.runs === undefined ? [] : [{ cursor: ask.cursor, runs: ask.runs }])) ?? false };
    case 'prompt_suggest':
      return { ask: 'prompt_suggest', shown: prompt?.suggest(ask.text ?? '') ?? false };
  }
}

export function connectSurfaceAsks(client: MawsBridge = ipc): () => void {
  // new ones alone: the engine waits 5 s for an answer, and a launch told leaves them out
  return listenToLaunch(client, { kinds: ['plugin.ask'] }, { playsNew({ appSessionId, events }) {
    for (const event of events) {
      if (event.kind !== 'plugin.ask' || expired(event, Date.now())) continue;
      if (remoteUnavailableOf(appSessionId as AppSessionId, 'session.ui.answer') !== null) continue;
      void answerOf(appSessionId as AppSessionId, event).then(async (answer) => {
        if (answer === null) return;
        const result = await client.invoke('session.ui.answer', { appSessionId, requestId: event.requestId, answer });
        if (!result.ok) console.warn(`[engine-surface] ${event.ask} not answered: ${result.error.message}`);
      });
    }
  } });
}
