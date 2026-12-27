// A question a session asked by another way than its sheet, answered where it stands: the older tool's over its terminal's
// bridge, and the engine's own in a session the app runs (docs/doperpowers/specs/2026-12-25-inbox-design.md). The card is
// the local page's (../sheet/AskCard.tsx). Its draft and its delivery are the attention store's, so the form in the
// session's chat shows the same draft and the first Send of the two stands.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { RequestAnswer } from '@shared/engine/answers';
import type { Question } from '@shared/graph/events';
import { answersOf, type AskDraft, type OpenAsk } from '@shared/sheet/asks';
import { useRace } from '../lane-a/race';
import { questionAnswers, questionValue } from '../request-card/answers';
import { DENY } from '../request-card/delivery';
import { EMPTY_DRAFT, type QuestionDraft } from '../request-card/question-steps';
import { AskCard, SHEET_WORDS, type AskStanding } from '../sheet';
import { incarnationOf, questionOutcome, selectPendingOf, selectQuestion, useAttention } from '../stores/attention';
import { sameValue } from '../stores/same';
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

interface AskWaitingProps {
  item: AskItem & { asks: QuestionsAsked };
  settled: boolean;
  aside: ReactNode; // how long it has waited
  onSent?(): void; // the session has the answer sent here
  line: (settled: string | null) => ReactNode; // the item as one line, which opens its session
}

export function AskWaiting({ item, settled, aside, onSent, line }: AskWaitingProps) {
  const { asked, asks, session, title } = item;
  const { questions } = asks;
  const record = useAttention((s) => selectQuestion(s, asked));
  const { terminalOnly } = useRace(asked);
  const held = useSessions((s) => s.records.has(session));
  const host = useMemo(() => appSheetHost(session, undefined, held), [session, held]);
  const key = incarnationOf(asked);
  const waiting = useAttention((s) => selectPendingOf(s, asked.appSessionId).some((one) => incarnationOf(one) === key));
  const closed = useAttention((s) => {
    const phase = s.deliveries.get(asked.id)?.phase;
    return phase === 'not_pending' || phase === 'closed';
  });
  const ask = useMemo((): OpenAsk => ({ id: asked.id, session: asked.sessionId ?? session, title, subagent: asked.request.agentId, askedAt: asked.createdAt, waits: asked.kind === 'question', questions: [...questions] }), [asked, session, title, questions]);
  const now = record?.draft ?? EMPTY_DRAFT;
  const draft = drawn(questions, now);
  const answers = answersOf(ask, draft);

  const reply: RequestAnswer = { kind: 'question', answers: Object.fromEntries(questions.flatMap(({ question }, i) => (answers[i] === null ? [] : [[question, answers[i]!]]))) };
  const written = answers.some((answer) => answer !== null);
  const give = (answer: RequestAnswer) => void useAttention.getState().deliver(asked, answer, asks.id);
  const outcome = questionOutcome(record);
  const sentHere = useRef(false);
  useEffect(() => {
    if (!sentHere.current || outcome.phase === 'answering') return;
    sentHere.current = false;
    if (outcome.phase === 'sent') onSent?.(); // of one that did not arrive, or may not have, this card says so
  }, [outcome.phase, onSent]);
  const card = (standing: AskStanding, inlineNote?: string) => (
    <AskCard
      ask={ask}
      draft={draft}
      standing={standing}
      {...(inlineNote && { inlineNote })}
      host={host}
      density="inline"
      aside={aside}
      onDraft={(next) => useAttention.getState().setDraft(asked, kept(questions, next, now))}
      onSend={() => {
        sentHere.current = true;
        give(reply);
      }}
      onDismiss={() => give(DENY)}
    />
  );

  // The list can hold this card in place while a dialog stands for the request, or the terminal alone can take
  // it. Keep the original words readable here, never as a draft (or an answer) of the other card.
  const open = waiting && !settled && !terminalOnly && !closed;
  // This card trims text and orders choices as listed. Chat sends the typed text verbatim and picks in draft
  // order. Compare with what either would actually send, not with the draft at the time of a Retry.
  const unsent = (answer: RequestAnswer) => written && !sameValue(reply, answer)
    && (answer.kind !== 'question' || !sameValue(answer.answers, questionAnswers({ kind: 'question', questions, selected: now.selected, other: now.other })));
  switch (outcome.phase) {
    case 'answering':
      return card({ is: 'sending' }, unsent(outcome.answer) ? INBOX.notSent : undefined);
    case 'sent': {
      const dismissed = outcome.answer.kind === 'permission' && outcome.answer.decision !== 'allow';
      if (unsent(outcome.answer)) return card({ is: 'gone' }, dismissed ? INBOX.dismissedDraft : INBOX.answeredDraft);
      if (!waiting || settled) return line(dismissed ? SHEET_WORDS.dismissed : INBOX.settled.questions);
      if (dismissed) return card({ is: 'dismissed' });
      const sent = outcome.answer;
      return sent.kind === 'question' ? card({ is: 'sent', submitted: questions.map(({ question }) => questionValue(sent.answers, question) ?? null) }) : line(INBOX.settled.stopped);
    }
    case 'unsure':
    case 'unconfirmed': {
      const retry = open && outcome.phase === 'unsure';
      const changed = unsent(outcome.answer);
      const note = outcome.answer.kind === 'permission' ? INBOX.unsureDismissal : INBOX.unsureAnswer;
      return card({ is: retry ? 'unsure' : changed ? 'gone' : 'closed-unsure' }, changed ? `${note} ${INBOX.notSent}` : note);
    }
    default:
      if (open) return card(outcome.phase === 'failed' ? { is: 'refused', why: outcome.detail ?? INBOX.notTaken } : { is: 'open' });
      if (written || (record?.attempt && !waiting)) return card({ is: 'gone' }, waiting ? INBOX.notSent : undefined);
      return line(waiting ? (settled ? '' : null) : INBOX.settled.stopped);
  }
}
