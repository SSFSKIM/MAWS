// A question a session asked by another way than its sheet, answered where it stands: the older tool's over its terminal's
// bridge, and the engine's own in a session the app runs (docs/doperpowers/specs/2026-12-25-inbox-design.md). The card is
// the local page's (../sheet/AskCard.tsx). What is written in it and what became of an answer are the attention store's,
// kept by the request, so the form in the session's chat shows the same draft and the first Send of the two stands.
import { useMemo, useState, type ReactNode } from 'react';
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
import { INBOX } from './copy';
import type { AskItem, QuestionsAsked } from './model';

const drawn = (questions: readonly Question[], { selected, other }: QuestionDraft): AskDraft => questions.map(({ question }) => ({ picks: questionValue(selected, question) ?? [], text: questionValue(other, question) ?? '' }));
const kept = (questions: readonly Question[], draft: AskDraft, held: QuestionDraft): QuestionDraft => ({
  ...held,
  selected: Object.fromEntries(questions.map(({ question }, i) => [question, [...draft[i]!.picks]])),
  other: Object.fromEntries(questions.flatMap(({ question }, i) => (draft[i]!.text === '' ? [] : [[question, draft[i]!.text]]))),
});

/** An answer or a dismissal given here. `known`: whether the session took it; null until that is told, false where nobody can say. */
interface Given { as: 'sent' | 'dismissed'; known: boolean | null }

// While the request waits. `back`: it had left the list since the answer from here, so the session did not confirm it
function standingOf(entry: Delivery | undefined, given: Given | null, back: boolean): AskStanding {
  switch (entry?.phase) {
    case undefined:
      return { is: back && given !== null ? 'unsure' : 'open' };
    case 'answering':
      return { is: 'sending' };
    case 'sent':
      return { is: given?.as ?? 'sent' };
    case 'failed':
      return entry.detail === LANE_A_WORDS.unknownAnswer ? { is: 'unsure' } : { is: 'refused', why: entry.detail ?? INBOX.notTaken };
    default:
      return { is: 'gone' };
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
  // the store lets a request's draft go with the request; this card may still have to say what became of the words
  const [last, setLast] = useState(stored);
  if (stored !== undefined && stored !== last) setLast(stored);
  const [given, setGiven] = useState<Given | null>(null);
  // whether the request still waits: an answer taken takes it off its session's list at once, and one that is off this list
  // alone (its Mac went offline, its session was put away) has not been answered
  const waiting = useAttention((s) => selectPendingOf(s, asked.appSessionId).some((one) => one.id === asked.id));
  const [away, setAway] = useState(false);
  if (!waiting && !away) setAway(true);
  const ask = useMemo((): OpenAsk => ({ id: asked.id, session: asked.sessionId ?? session, title, subagent: asked.request.agentId, askedAt: asked.createdAt, waits: asked.kind === 'question', questions: [...questions] }), [asked, session, title, questions]);
  const now = stored ?? last ?? EMPTY_DRAFT;
  const draft = drawn(questions, now);
  const answers = answersOf(ask, draft);

  const give = (answer: RequestAnswer, as: Given['as']) => {
    setGiven({ as, known: null });
    setAway(false);
    void useAttention.getState().deliver(asked, answer, asks.id).then((outcome) => {
      const entry = useAttention.getState().deliveries.get(asked.id);
      const unknown = outcome === 'unconfirmed' || (outcome === 'write_failed' && (entry === undefined || (entry.phase === 'failed' && entry.detail === LANE_A_WORDS.unknownAnswer)));
      setGiven(outcome === 'delivered' ? { as, known: true } : unknown ? { as, known: false } : null);
    });
  };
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
    return terminalOnly || entry?.phase === 'unconfirmed' ? line(null) : card(standingOf(entry, given, away));
  }
  if (given?.known === false) return card({ is: 'closed-unsure' });
  if (given !== null) return settled ? line(given.as === 'sent' ? INBOX.settled.questions : SHEET_WORDS.dismissed) : card({ is: given.known === null ? 'sending' : given.as });
  if (receipt !== undefined && 'answers' in receipt) return line(INBOX.settled.questions); // from its form in the chat
  if (answers.some((answer) => answer !== null)) return card({ is: 'gone' });
  return line(receipt === undefined ? INBOX.settled.stopped : 'dismissed' in receipt ? SHEET_WORDS.dismissed : INBOX.settled.questions);
}
