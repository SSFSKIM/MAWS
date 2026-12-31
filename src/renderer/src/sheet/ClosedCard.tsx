// A previous question as it stood when it closed (the question sheet's C11; its §8, "Previous questions"): the open card's
// own parts (./card-parts.tsx) with nothing to answer by. Its options are rows that say which were picked; one with a
// preview is a button that shows it, by the open card's rule (the one pointed at or focused, else the one last pressed,
// else the picked one's, else the recommended one's), an HTML one in the same sealed frame. Under them the answer is read
// back whole with its pictures, and when it was given; a dismissed or withdrawn question says so and when. A text or a
// picture it captured is asked of the record through the question that names it, and a recording is named and not
// played, its bytes gone since it closed. A question closed before sminos kept whole ones, or whose file cannot be read,
// is what the record's short form has: its start and its answer, and the sentence that says so.
import { useMemo, useState } from 'react';
import { formatDateTime } from '@shared/app/date-format';
import { drawnStart, type SheetClosedQuestion } from '@shared/sheet/closed';
import { CARD, CardHead, CardTitle, OptionPreviews, OptionText, QueuedAnswer, ROW, ROW_PRESS, useCardSource, useUpload, type OptionHover } from './card-parts';
import { SHEET_WORDS } from './copy';
import type { SheetHistory, SheetHost } from './host';

const W = SHEET_WORDS.previous;
type Whole = Extract<SheetClosedQuestion, { kept: 'whole' }>;
type Start = Extract<SheetClosedQuestion, { kept: 'start' }>;

/** What the card asks of a surface; its files are the closed question's, read through `history`. */
export type ClosedCardHost = Pick<SheetHost, 'body' | 'openFile' | 'openLink' | 'openPath' | 'sessionHeld' | 'markdown' | 'frame'>;

export interface ClosedCardProps {
  session: string;
  closed: SheetClosedQuestion;
  host: ClosedCardHost;
  history: SheetHistory;
  model: unknown; // the sheet's, new at each reading of the record: a picture whose read failed is tried again then
  inView: boolean;
}

export function ClosedCard({ closed, ...rest }: ClosedCardProps) {
  return (
    <article data-sheet-previous-card={closed.id} className="@container min-w-0">
      {closed.kept === 'whole' ? <WholeCard closed={closed} {...rest} /> : <StartCard closed={closed} mac={rest.history.mac ?? null} />}
    </article>
  );
}

const When = ({ how, at }: { how: SheetClosedQuestion['how']; at: string }) => <p className="m-0 text-ui-sm text-fg-muted">{W.closed[how](formatDateTime(Date.parse(at)))}</p>;

function WholeCard({ session, closed, host, history, model, inView }: Omit<ClosedCardProps, 'closed'> & { closed: Whole }) {
  const { id, question, answer } = closed;
  // The host with the question's own files: each asked by the question that names it, a picture as the card asks one
  const own = useMemo((): ClosedCardHost & Pick<SheetHost, 'file'> => {
    const { file } = history;
    return {
      ...host,
      body: (of, request) => ('ref' in request ? history.body(of, id, request.ref) : host.body(of, request)),
      ...(file !== undefined && { file: (of, asked, signal) => file(of, id, asked, signal) }),
    };
  }, [host, history, id]);
  const { source, markdown, scoped } = useCardSource({ session, question, host: own, plays: false, model });
  const [pressed, setPressed] = useState<string | null>(null); // the option whose preview was asked for by a press, which gives no focus in every browser
  const picks = answer?.picks ?? [];
  const previews = !question.multiSelect; // a preview is a single-select question's (§1)

  const rows = (hover: OptionHover, shown: string | null) =>
    question.options.length === 0 ? null : (
      <ul aria-label={question.question} className="m-0 flex min-w-0 list-none flex-col gap-1 p-0">
        {question.options.map((option, i) => {
          const picked = picks.includes(option.label);
          const row = { 'data-state': picked ? 'checked' : 'unchecked', children: <OptionText n={i + 1} option={option} picked={picked} /> };
          return (
            <li key={option.label} className="min-w-0">
              {previews && option.preview !== undefined ? (
                <button type="button" aria-pressed={shown === option.label} onClick={() => setPressed(option.label)} className={`${ROW} ${ROW_PRESS}`} {...hover(option.label)} {...row} />
              ) : (
                <div className={ROW} {...row} />
              )}
            </li>
          );
        })}
      </ul>
    );

  return scoped(
    <div className={CARD}>
      <CardTitle head={<CardHead id={id} header={question.header} asker={question.asker} />} question={question.question} />
      {source}
      <OptionPreviews question={question} picks={pressed === null ? picks : [pressed]} host={host} inView={inView} markdown={markdown}>
        {rows}
      </OptionPreviews>
      {answer !== undefined && (answer.picks.length > 0 || answer.text !== '') && <QueuedAnswer picks={answer.picks} text={answer.text} />}
      {answer !== undefined && answer.images.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {answer.images.map((path, i) => (
            <AnswerImage key={path} session={session} path={path} n={i + 1} host={host} />
          ))}
        </div>
      )}
      <When how={closed.how} at={answer?.at ?? closed.at} />
    </div>,
  );
}

function StartCard({ closed, mac }: { closed: Start; mac: string | null }) {
  return (
    <div className={CARD}>
      <CardTitle head={<CardHead id={closed.id} header={closed.header} asker={closed.asker} />} question={drawnStart(closed.question)} />
      <p data-sheet-previous-start="" className="m-0 text-fg-muted">
        {closed.cut === true && mac !== null ? W.cut(mac) : W.start}
      </p>
      {closed.answer !== undefined && <QueuedAnswer picks={closed.answer.picks} text={closed.answer.picks.length > 0 ? closed.answer.text : closed.answer.text || W.images} />}
      <When how={closed.how} at={closed.at} />
    </div>
  );
}

// A picture pasted into the answer, scaled to the card
function AnswerImage({ session, path, n, host }: { session: string; path: string; n: number; host: Pick<SheetHost, 'body'> }) {
  const body = useUpload(session, path, host);
  if (body?.kind === 'image') return <img alt={SHEET_WORDS.image(n)} src={`data:${body.mediaType};base64,${body.data}`} data-sheet-answer-image={path} className="block h-auto max-h-60 max-w-full rounded-sm border border-border" />;
  return <p className="m-0 text-ui-sm text-fg-muted">{body === null ? SHEET_WORDS.loading : SHEET_WORDS.gone}</p>;
}
