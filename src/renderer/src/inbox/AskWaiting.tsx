// A question a session asked by another way than its sheet, answered where it stands: the older tool's over its terminal's
// bridge, and the engine's own in a session the app runs (docs/doperpowers/specs/2026-12-25-inbox-design.md). The card is
// the local page's (../sheet/AskCard.tsx). Its draft and its delivery are the attention store's, so the form in the
// session's chat shows the same draft and the first Send of the two stands; what is known once the request has left its
// session's list is ./ask-fates.ts's.
import { useMemo, type ReactNode } from 'react';
import type { RequestAnswer } from '@shared/engine/answers';
import type { Question } from '@shared/graph/events';
import { answersOf, type AskDraft, type OpenAsk } from '@shared/sheet/asks';
import { useRace } from '../lane-a/race';
import { questionValue } from '../request-card/answers';
import { DENY } from '../request-card/delivery';
import { EMPTY_DRAFT, type QuestionDraft } from '../request-card/question-steps';
import { LANE_A_WORDS } from '../session/controls/lane-a';
import { AskCard, SHEET_WORDS, type AskStanding } from '../sheet';
import { selectPendingOf, useAttention, type Delivery } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { appSheetHost } from '../tools/sheet/host';
import { fateOf, giveAsk, useAskFates, type AskFate } from './ask-fates';
import { INBOX } from './copy';
import type { AskItem, QuestionsAsked } from './model';

const drawn = (questions: readonly Question[], { selected, other }: QuestionDraft): AskDraft => questions.map(({ question }) => ({ picks: questionValue(selected, question) ?? [], text: questionValue(other, question) ?? '' }));
const kept = (questions: readonly Question[], draft: AskDraft, held: QuestionDraft): QuestionDraft => ({
  ...held,
  selected: Object.fromEntries(questions.map(({ question }, i) => [question, [...draft[i]!.picks]])),
  other: Object.fromEntries(questions.flatMap(({ question }, i) => (draft[i]!.text === '' ? [] : [[question, draft[i]!.text]]))),
});

// While the request waits. With no delivery, an answer that was taken is not confirmed after all: it left the list and is asked again
function standingOf(entry: Delivery | undefined, tried: AskFate['tried']): AskStanding {
  switch (entry?.phase) {
    case undefined:
      return { is: tried === null ? 'open' : 'unsure' };
    case 'answering':
      return { is: 'sending' };
    case 'sent':
      return { is: tried?.as ?? 'sent' };
    case 'failed':
      return entry.detail === LANE_A_WORDS.unknownAnswer ? { is: 'unsure' } : { is: 'refused', why: entry.detail ?? INBOX.notTaken };
    default: // it waits no more, and an answer before this one may be why
      return { is: tried === null ? 'gone' : 'closed-unsure' };
  }
}

interface AskWaitingProps {
  item: AskItem & { asks: QuestionsAsked };
  settled: boolean;
  aside: ReactNode; // whose it is
  line: (settled: string | null) => ReactNode; // the item as one line, which opens its session
}

export function AskWaiting({ item, settled, aside, line }: AskWaitingProps) {
  const { asked, asks, session, title } = item;
  const { questions } = asks;
  const entry = useAttention((s) => s.deliveries.get(asked.id));
  const stored = useAttention((s) => s.drafts.get(asked.id));
  const receipt = useAttention((s) => (asked.request.toolUseId === null ? undefined : s.receipts.get(asked.appSessionId)?.get(asked.request.toolUseId)));
  const { terminalOnly } = useRace(asked);
  const held = useSessions((s) => s.records.has(session));
  const host = useMemo(() => appSheetHost(session, undefined, held), [session, held]);
  const fate = useAskFates((s) => fateOf(s, asked));
  const tried = fate?.tried ?? null;
  // whether the request still waits: an answer taken takes it off its session's list at once, and one that is off this list
  // alone (its Mac went offline, its session was put away) has not been answered
  const waiting = useAttention((s) => selectPendingOf(s, asked.appSessionId).some((one) => one.id === asked.id));
  const ask = useMemo((): OpenAsk => ({ id: asked.id, session: asked.sessionId ?? session, title, subagent: asked.request.agentId, askedAt: asked.createdAt, waits: asked.kind === 'question', questions: [...questions] }), [asked, session, title, questions]);
  const now = stored ?? fate?.draft ?? EMPTY_DRAFT;
  const draft = drawn(questions, now);
  const answers = answersOf(ask, draft);

  const give = (answer: RequestAnswer, as: 'sent' | 'dismissed') => giveAsk(asked, answer, asks.id, as);
  const card = (standing: AskStanding) => (
    <AskCard
      ask={ask}
      draft={draft}
      standing={standing}
      host={host}
      density="inline"
      aside={aside}
      onDraft={(next) => useAttention.getState().setDraft(asked.id, kept(questions, next, now))}
      onSend={() => give({ kind: 'question', answers: Object.fromEntries(questions.flatMap(({ question }, i) => (answers[i] === null ? [] : [[question, answers[i]!]]))) }, 'sent')}
      onDismiss={() => give(DENY, 'dismissed')}
    />
  );
  if (waiting) {
    if (settled) return line('');
    // one only its terminal takes now, or whose answer on another Mac is not known to have arrived, is settled in its session
    return terminalOnly || entry?.phase === 'unconfirmed' ? line(null) : card(standingOf(entry, tried));
  }
  const dismissed = receipt !== undefined && 'dismissed' in receipt;
  const ended = line(dismissed || (receipt === undefined && tried?.as === 'dismissed') ? SHEET_WORDS.dismissed : receipt === undefined && tried === null ? INBOX.settled.stopped : INBOX.settled.questions);
  const written = answers.some((answer) => answer !== null);
  // what was written after an answer went with none, whatever became of that one
  if (fate?.later === true && tried?.known !== null && written) return card({ is: 'gone' });
  // a receipt can say later what the answer's own outcome could not
  if (tried?.known === true || (receipt !== undefined && 'answers' in receipt) || (dismissed && (tried?.as === 'dismissed' || tried?.known === null))) return ended;
  if (tried !== null) return card({ is: tried.known === null ? 'sending' : 'closed-unsure' });
  return written ? card({ is: 'gone' }) : ended;
}
