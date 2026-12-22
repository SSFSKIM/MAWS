// The pending-send strip (P5 O9 M5, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, "Send in the composer"): above
// a lane A composer, each send whose fate the bridge had not named when `laneA.send` answered, with its own text, so no
// words are lost and the draft typed since is never touched. One on its way reads "Sending…"; one the session's bridge
// took and the session holds until it can take it reads "Queued" (a terminal's engine starts a prompt handed to it with
// no turn running only once it is idle, which can be long after the send), with Dismiss alone, which hides it: the
// words may yet arrive, and a bridge before sminos 1.70.1 names no entry for two held with one text, so only the person
// can clear such a row. While the bridge says a panel open in the terminal holds it (/usage, /model, ...: the engine
// starts nothing queued until a key closes the panel, and typing there goes to the panel), the row says how to let it
// in; while it says the send has waited past the time a prompt takes (`stalled`: with a background agent running the
// engine reports no panel), it says what most likely holds it (sminos 1.70.2's `delivered held`; an older bridge's row
// says Queued alone). An entry leaves once its words entered; a refused one shows the bridge's reason, and one whose stream went before
// it said shows "may not have arrived", each with Send again (a new key) and Dismiss. The lane A store keeps the entries
// (`pendingSends`), following the session's deliveries. Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md,
// §6): a send carried to the session's successor, once the engine moved the conversation to its background host, reads
// as moved while its new delivery is on its way, sending or held by the session, and leaves when its words enter.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { sessionControls } from '../session/controls/controls-for';
import { dismissPendingSend, useLaneA, type PendingSend } from '../stores/lane-a';
import { toast } from '../stores/notices';

export const PENDING_SEND = {
  label: 'Messages not confirmed yet',
  sending: 'Sending…',
  queued: 'Queued', // the app's word for a message the session holds to read later (the sidebar's quick reply says it too)
  panel: 'Close the panel open in the terminal (Esc) to send it.', // why a queued one waits: a panel there holds its input
  stalled: 'Waiting for the terminal. A panel open there holds it; Esc closes it.', // waited past the time a prompt takes
  refused: (reason: string | null) => (reason ? `Not sent: ${reason}` : 'Not sent'), // the word cut (C79)
  unconfirmed: 'May not have arrived',
  moved: 'Moved to the background · sending again', // board 940: the owner's words
  again: 'Send again',
  dismiss: 'Dismiss',
};

const NONE: readonly PendingSend[] = [];
const BUTTON = 'shrink-0 rounded-sm px-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

async function sendAgain(appSessionId: AppSessionId, send: PendingSend, client: MawsBridge): Promise<void> {
  const controls = sessionControls(appSessionId, client);
  if (!controls) return;
  try {
    const result = await controls.send(send.text, { origin: 'composer' });
    if (result.disposition === 'refused') toast({ level: 'warning', text: result.reason ?? 'The message was not sent', actions: [], dismissible: true });
    else dismissPendingSend(appSessionId, send.key); // entered, or held again under its new key
  } catch (error) {
    toast({ level: 'warning', text: error instanceof Error ? error.message : String(error), actions: [], dismissible: true });
  }
}

// Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §8): `sendAgain`, its mount's own Send again (the Peers
// drill-in's goes back through its boundary, so through the peer's route as it is then); absent, the composer's, which
// calls the session's port; null, none (an ended peer's lines, which nothing sends again).
export function PendingSends({ appSessionId, client = ipc, sendAgain: again }: { appSessionId: AppSessionId; client?: MawsBridge; sendAgain?: ((send: PendingSend) => Promise<void>) | null }) {
  const held = useLaneA((s) => s.pendingSends.get(appSessionId) ?? NONE);
  const sends = held.filter((send) => send.hidden !== true); // a dismissed Queued one is kept, not drawn
  if (sends.length === 0) return null;
  return (
    <ul aria-label={PENDING_SEND.label} className="m-0 flex list-none flex-col gap-1 p-0">
      {sends.map((send) => (
        <li key={`${send.key.writer}:${send.key.seq}`} data-pending-send={send.state} data-pending-moved={send.moved === true ? '' : undefined} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-bg-raised px-2.5 py-1.5 text-ui-sm">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-fg" title={send.text}>
              {send.text}
            </span>
            <span className={`shrink-0 ${send.state === 'refused' ? 'text-danger' : 'text-fg-muted'}`}>
              {send.moved === true && (send.state === 'sending' || send.state === 'queued')
                ? PENDING_SEND.moved
                : send.state === 'sending'
                  ? PENDING_SEND.sending
                  : send.state === 'queued'
                    ? PENDING_SEND.queued
                    : send.state === 'refused'
                      ? PENDING_SEND.refused(send.reason)
                      : PENDING_SEND.unconfirmed}
            </span>
            {again !== null && (send.state === 'refused' || send.state === 'unconfirmed') && (
              <button type="button" className={BUTTON} onClick={() => void (again ? again(send) : sendAgain(appSessionId, send, client))}>
                {PENDING_SEND.again}
              </button>
            )}
            {send.state !== 'sending' && (
              <button type="button" className={BUTTON} onClick={() => dismissPendingSend(appSessionId, send.key)}>
                {PENDING_SEND.dismiss}
              </button>
            )}
          </div>
          {send.state === 'queued' && send.hold !== undefined && (
            <p data-pending-hold={send.hold} className="m-0 text-fg-muted">
              {send.hold === 'panel' ? PENDING_SEND.panel : PENDING_SEND.stalled}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
