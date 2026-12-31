// A question a session asked with the tool before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md),
// drawn as the sheet draws its own and marked as none of it: the ask's questions one under another, each with its
// choices and a field for the person's own words, and one Send for them all, since the tool takes one answer to the
// whole. What stands in it is the surface's (`draft`, `standing`), so any surface that lists such a question can draw it.
import { Checkbox, RadioGroup } from 'radix-ui';
import { answersOf, asSheetQuestion, type AskDraft, type OpenAsk } from '@shared/sheet/asks';
import { useMemo, type ReactNode } from 'react';
import { CardButton } from '../request-card/controls';
import { CARD, InlineHead, OptionPreviews, OptionText, QueuedAnswer, QUIET, ROW, ROW_PRESS, useCardSource, type OptionHover } from './card-parts';
import { SHEET_WORDS } from './copy';
import type { SheetHost } from './host';

const W = SHEET_WORDS.ask;

/** Where an ask stands with the person: open to answer (with why the last try did not land), or ended, and how. */
export type AskStanding =
  | { is: 'open' | 'sending' | 'unsure' }
  | { is: 'refused'; why: string }
  | { is: 'sent'; submitted?: readonly (string | null)[] } // the chat may join the same choices in a different order
  | { is: 'dismissed' | 'gone' | 'closed-unsure' };

type Host = Pick<SheetHost, 'body' | 'openFile' | 'openLink' | 'openPath' | 'sessionHeld' | 'markdown' | 'frame' | 'file'>;

export interface AskCardProps {
  ask: OpenAsk;
  draft: AskDraft;
  standing: AskStanding;
  host: Host;
  density?: 'full' | 'inline'; // inline: under its question alone, in a box of the surface's own (the Inbox)
  inlineNote?: string; // inline: what is known of a different answer or a card kept in place
  aside?: ReactNode; // inline: what the surface says of it beside its first question
  onDraft(draft: AskDraft): void;
  onSend(): void;
  onDismiss(): void;
}

export function AskCard({ ask, draft, standing, host, density = 'full', inlineNote, aside, onDraft, onSend, onDismiss }: AskCardProps) {
  const answers = (density === 'inline' && standing.is === 'sent' ? standing.submitted : undefined) ?? answersOf(ask, draft);
  const written = answers.some((answer) => answer !== null);
  const busy = standing.is === 'sending';
  const ended = standing.is === 'sent' || standing.is === 'dismissed' || standing.is === 'gone' || standing.is === 'closed-unsure';
  const said = (density === 'inline' ? inlineNote : undefined) ?? {
    open: null, sending: null, dismissed: null, sent: W.sent, unsure: W.unsure, 'closed-unsure': W.closedUnsure,
    gone: written ? `${W.gone} ${W.goneAnswer}` : W.gone,
    refused: standing.is === 'refused' ? SHEET_WORDS.notSentNote(standing.why) : null,
  }[standing.is];
  const inline = density === 'inline';
  const marks = (
    <>
      <span className="shrink-0 rounded-full border border-border-strong px-1.5">{W.mark}</span>
      {ask.subagent !== null && <span className="shrink-0">{W.subagent}</span>}
      {ask.waits && !ended && <span className="min-w-0">{W.waits}</span>}
    </>
  );
  return (
    <article data-ask={ask.id} data-ask-standing={standing.is} className="@container min-w-0 rounded-md">
      <div className={`${inline ? 'flex min-w-0 flex-col gap-3 text-ui text-fg' : CARD} ${ended ? 'text-fg-muted' : ''}`}>
        {!inline && <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-ui-sm text-fg-muted">{marks}</div>}
        {ask.questions.map((question, i) => (
          <AskQuestion
            key={i}
            ask={ask}
            at={i}
            part={draft[i] ?? { picks: [], text: '' }}
            answer={answers[i] ?? null}
            ended={ended}
            dismissed={standing.is === 'dismissed'}
            busy={busy}
            host={host}
            head={inline ? <InlineHead question={question.question} aside={i === 0 ? aside : undefined} under={i === 0 ? marks : undefined} /> : undefined}
            onPart={(part) => onDraft(ask.questions.map((_, j) => (j === i ? part : (draft[j] ?? { picks: [], text: '' }))))}
          />
        ))}
        {said !== null && (
          <p role="status" className={`m-0 text-ui-sm ${ended ? 'text-fg-muted' : 'text-fg'}`}>
            {said}
          </p>
        )}
        {!ended && (
          <div className="flex items-center justify-end gap-2">
            {!ask.waits &&
              (inline ? (
                <button type="button" disabled={busy} onClick={onDismiss} className={`mr-auto shrink-0 ${QUIET}`}>
                  {SHEET_WORDS.dismiss}
                </button>
              ) : (
                <CardButton disabled={busy} onClick={onDismiss} className="mr-auto">
                  {SHEET_WORDS.dismiss}
                </CardButton>
              ))}
            <CardButton data-ask-send="" tone="primary" disabled={busy || !written} onClick={onSend}>
              {W.send}
            </CardButton>
          </div>
        )}
      </div>
    </article>
  );
}

type Part = AskDraft[number];

function AskQuestion({ ask, at, part, answer, ended, dismissed, busy, host, head, onPart }: { ask: OpenAsk; at: number; part: Part; answer: string | null; ended: boolean; dismissed: boolean; busy: boolean; host: Host; head?: ReactNode; onPart(part: Part): void }) {
  const question = useMemo(() => asSheetQuestion(ask, at), [ask, at]);
  // the scope of files is the ask's own: nothing an ask names is a file of the session's sheet
  const { markdown, scoped } = useCardSource({ session: ask.id, question, host });
  const { picks, text } = part;
  const rows = (hover: OptionHover) =>
    question.multiSelect ? (
      <div role="group" aria-label={question.question} className="flex min-w-0 flex-col gap-1">
        {question.options.map((option, i) => (
          <Checkbox.Root key={option.label} aria-label={option.label} checked={picks.includes(option.label)} disabled={busy} onCheckedChange={(checked) => onPart({ picks: checked === true ? [...picks, option.label] : picks.filter((pick) => pick !== option.label), text })} className={`${ROW} ${ROW_PRESS}`} {...hover(option.label)}>
            <OptionText n={i + 1} option={option} />
          </Checkbox.Root>
        ))}
      </div>
    ) : (
      <RadioGroup.Root aria-label={question.question} value={picks[0] ?? ''} disabled={busy} onValueChange={(label) => onPart({ picks: [label], text })} className="flex min-w-0 flex-col gap-1">
        {question.options.map((option, i) => (
          <RadioGroup.Item key={option.label} value={option.label} aria-label={option.label} onClick={() => picks.includes(option.label) && onPart({ picks: [], text })} className={`${ROW} ${ROW_PRESS}`} {...hover(option.label)}>
            <OptionText n={i + 1} option={option} />
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    );
  return scoped(
    <div data-ask-question={at + 1} tabIndex={-1} className={`flex min-w-0 flex-col gap-3 rounded-sm outline-accent focus-visible:outline-2 focus-visible:outline-offset-4 ${at > 0 ? 'border-t border-border pt-3' : ''}`}>
      {head ?? (
        <div className="flex min-w-0 flex-col gap-1">
          {question.header && <span className="min-w-0 truncate text-ui-sm text-fg-muted">{question.header}</span>}
          <p className="m-0 font-medium whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{question.question}</p>
        </div>
      )}
      {ended ? (
        <QueuedAnswer picks={[]} text={dismissed ? SHEET_WORDS.dismissed : (answer ?? W.skipped)} />
      ) : (
        <>
          {question.options.length > 0 && (
            <OptionPreviews question={question} picks={picks} host={host} inView markdown={markdown}>
              {rows}
            </OptionPreviews>
          )}
          <textarea
            aria-label={W.answerName(question.header || question.question)}
            placeholder={SHEET_WORDS.placeholder}
            value={text}
            rows={head === undefined ? 2 : 1}
            maxLength={20_000} // the sheet's own bound
            disabled={busy}
            onChange={(event) => onPart({ picks, text: event.target.value })}
            className="w-full resize-y rounded-sm border border-border-strong bg-bg px-2 py-1.5 text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
          />
        </>
      )}
    </div>,
  );
}
