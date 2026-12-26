// A question a session asked by another way than its sheet, answered where it stands: the older tool's over its terminal's
// bridge, and the engine's own in a session the app runs (docs/doperpowers/specs/2026-12-25-inbox-design.md). The card is
// the local page's (../sheet/AskCard.tsx). Its draft and its delivery are the attention store's, so the form in the
// session's chat shows the same draft and the first Send of the two stands.
import { useMemo, type ReactNode } from 'react';
import type { RequestAnswer } from '@shared/engine/answers';
import type { Question } from '@shared/graph/events';
import { answersOf, type AskDraft, type OpenAsk } from '@shared/sheet/asks';
import { useRace } from '../lane-a/race';
import { questionValue } from '../request-card/answers';
import { DENY } from '../request-card/delivery';
import { EMPTY_DRAFT, type QuestionDraft } from '../request-card/question-steps';
import { AskCard, SHEET_WORDS, type AskStanding } from '../sheet';
import { incarnationOf, selectPendingOf, selectQuestion, useAttention } from '../stores/attention';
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
  aside: ReactNode; // whose it is
  line: (settled: string | null) => ReactNode; // the item as one line, which opens its session
}

export function AskWaiting({ item, settled, aside, line }: AskWaitingProps) {
  const { asked, asks, session, title } = item;
  const { questions } = asks;
  const record = useAttention((s) => selectQuestion(s, asked));
  const { terminalOnly } = useRace(asked);
  const held = useSessions((s) => s.records.has(session));
  const host = useMemo(() => appSheetHost(session, undefined, held), [session, held]);
  const waiting = useAttention((s) => selectPendingOf(s, asked.appSessionId).some((one) => incarnationOf(one) === incarnationOf(asked)));
  const ask = useMemo((): OpenAsk => ({ id: asked.id, session: asked.sessionId ?? session, title, subagent: asked.request.agentId, askedAt: asked.createdAt, waits: asked.kind === 'question', questions: [...questions] }), [asked, session, title, questions]);
  const now = record?.draft ?? EMPTY_DRAFT;
  const draft = drawn(questions, now);
  const answers = answersOf(ask, draft);

  const reply: RequestAnswer = { kind: 'question', answers: Object.fromEntries(questions.flatMap(({ question }, i) => (answers[i] === null ? [] : [[question, answers[i]!]]))) };
  const written = answers.some((answer) => answer !== null);
  const give = (answer: RequestAnswer) => void useAttention.getState().deliver(asked, answer, asks.id);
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
      onSend={() => give(reply)}
      onDismiss={() => give(DENY)}
    />
  );

  // The list can hold this card in place while a dialog stands for the request, or the terminal alone can take
  // it. Keep the original words readable here, never as a draft (or an answer) of the other card.
  const open = waiting && !settled && !terminalOnly;
  const attempt = record?.attempt;
  const status = attempt?.status;
  if (attempt && status?.phase === 'answering') {
    return card({ is: 'sending' }, written && !sameValue(reply, attempt.answer) ? INBOX.notSent : undefined);
  }
  if (attempt && status?.phase === 'sent') {
    const dismissed = attempt.answer.kind !== 'question';
    if (written && !sameValue(reply, attempt.answer)) return card({ is: 'gone' }, dismissed ? INBOX.dismissedDraft : INBOX.answeredDraft);
    if (!waiting || settled) return line(dismissed ? SHEET_WORDS.dismissed : INBOX.settled.questions);
    return card({ is: dismissed ? 'dismissed' : 'sent' });
  }
  const uncertain = status?.phase === 'unsure' || status?.phase === 'unconfirmed' ? attempt?.answer : attempt?.earlier;
  if (uncertain) {
    const retry = open && status?.phase !== 'unconfirmed' && status?.phase !== 'not_pending';
    const changed = written && !sameValue(reply, uncertain);
    const note = uncertain.kind === 'question' ? INBOX.unsureAnswer : INBOX.unsureDismissal;
    return card({ is: retry ? 'unsure' : changed ? 'gone' : 'closed-unsure' }, changed ? `${note} ${INBOX.notSent}` : note);
  }
  if (open && status?.phase !== 'not_pending') {
    return card(status?.phase === 'failed' ? { is: 'refused', why: status.detail ?? INBOX.notTaken } : { is: 'open' });
  }
  if (written || (attempt && !waiting)) return card({ is: 'gone' }, waiting ? INBOX.notSent : undefined);
  return line(waiting ? (settled ? '' : null) : INBOX.settled.stopped);
}
