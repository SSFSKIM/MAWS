// Allow and Deny on a session's own cards (the owner's approved picture, mockups/right-panel.html; the charter's Decision
// Log, 2026-12-23, beside §5.1), for a permission the card shows whole (./whole-request.ts). Allow is the chat form's
// "Allow once" and Deny its plain Deny; nothing lasting is given from here. Only the pointer's own press on a block that
// has stood whole, uncovered and still answers (./steady-press.ts): a key on either button goes to the request instead,
// and none is a default. What they do is their description and no tip, which would lie over the command. Each is offered only where the session's port carries that answer; with neither, `fallback`.
import { useRef, type MouseEvent, type ReactNode } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import { RACE, settledWords, useRace } from '../lane-a/race';
import { useSessionControls } from '../session/controls/controls-for';
import { ANSWERED_ELSEWHERE } from '../stores/attention';
import { CardButton, Muted } from './controls';
import { CARD_WORDS, WAITING } from './copy';
import { ALLOW_ONCE, DENY, useDelivery } from './delivery';
import { useSteadyPress } from './steady-press';
import type { WholeRequest } from './whole-request';

export type PermissionRequest = Extract<SessionEvent, { kind: 'permission.requested' }>;

export function CardConsent({ item, request, whole, onReview, fallback }: { item: AttentionItem; request: PermissionRequest; whole: WholeRequest; onReview(): void; fallback: ReactNode }) {
  const block = useRef<HTMLDivElement>(null);
  const { phase, failed, submit, entry } = useDelivery(item, request, undefined);
  const controls = useSessionControls(item.appSessionId);
  const race = useRace(item);
  const allow = controls?.answerCapability(item, ALLOW_ONCE).available === true;
  const deny = controls?.answerCapability(item, DENY).available === true;
  const offered = (allow || deny) && !race.terminalOnly && race.settled === null;
  const steady = useSteadyPress(block, offered ? `${whole.ask}\n${whole.text}\n${entry?.phase ?? ''}` : null);
  const act = (event: MouseEvent<HTMLButtonElement>, run: () => void) => {
    const press = steady.read(event);
    if (press === 'press') run();
    else if (press === 'keyboard') onReview();
  };
  const settled = race.settled === null || phase === 'sent' ? null : settledWords(race.settled);
  return (
    <>
      <div ref={block} data-decision-buttons="" className="flex min-w-0 flex-col gap-1.5 px-2.5 pt-1">
        <p data-whole-request="" className="m-0 font-mono text-code [overflow-wrap:anywhere] whitespace-break-spaces text-fg select-text">{whole.text}</p>
        {whole.why !== null && <Muted className="[overflow-wrap:anywhere]">{whole.why}</Muted>}
        {request.decisionReason && <Muted className="[overflow-wrap:anywhere]">{request.decisionReason}</Muted>}
        {race.asked && race.settled === null && <Muted>{race.terminalOnly ? RACE.terminal : RACE.asked}</Muted>}
        {(settled !== null || phase === 'not_pending') && <Muted>{settled ?? ANSWERED_ELSEWHERE}</Muted>}
        {failed !== null && (
          <p role="alert" className="m-0 text-ui-sm text-danger">
            {failed.retry === null ? CARD_WORDS.changed : failed.unsure ? CARD_WORDS.unconfirmed : WAITING.undelivered}
            {failed.detail && `: ${failed.detail}`}
          </p>
        )}
        {entry?.phase === 'unconfirmed' && (
          <p role="alert" className="m-0 text-ui-sm text-warning">
            {CARD_WORDS.unconfirmed}. {CARD_WORDS.unconfirmedReview}.
          </p>
        )}
        {offered && (
          <div className="flex gap-1.5">
            {allow && (
              <CardButton aria-description={WAITING.allowTip} tone="primary" className="text-ui-sm" disabled={phase !== 'pending'} onMouseDown={steady.onMouseDown} onPointerDown={steady.onPointerDown} onClick={(event) => act(event, () => submit(ALLOW_ONCE, 'Allowed once'))}>
                {WAITING.allow}
              </CardButton>
            )}
            {deny && (
              <CardButton aria-description={WAITING.denyTip} className="text-ui-sm" disabled={phase !== 'pending'} onMouseDown={steady.onMouseDown} onPointerDown={steady.onPointerDown} onClick={(event) => act(event, () => submit(DENY, 'Denied'))}>
                {WAITING.deny}
              </CardButton>
            )}
          </div>
        )}
      </div>
      {!offered && fallback}
    </>
  );
}
