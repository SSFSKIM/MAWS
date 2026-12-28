// The question body (C7 execution document, Request card; W4, the stepper after Claude Desktop's card): one question
// at a time under a pager (a dot per question, its "{n} of {N}" read to a screen reader; the word cut, C103), its
// options as numbered radios (or checkboxes when `multiSelect`) with their descriptions, the `Other…` free-text row
// the engine always accepts last, and a single-select question's option previews in a sandboxed frame (only the selected option's, so a preview frame exists only while it is shown). A
// pick always waits for Next, so it can be changed before moving on; Other does too; Skip leaves the question unanswered and moves on; the last step's
// Submit (or Skip) sends every answer as the one reply the wire takes (`question-roundtrip` seq 138), a skipped question
// left out of it. The picks live beside the request in the attention store, so a remount resumes them. Enter is Next or
// Submit once the question is answered, digits pick its options, and Esc declines the whole request with the plain
// permission deny the terminal's Escape writes: C3's broker admits it for a question, the engine hands the model
// `Denied by the user in MAWS.` and the turn goes on (pass3/question-deny seq 108 to 154), and the transcript records
// the question with no answers. P5 O9 M6: what the session's port can't carry is drawn disabled in place with its reason
// and bound to no key (a last Skip that leaves a terminal session's async question unanswered sends nothing).
//
// UX wave U1a (Interfaces §E): two behaviours a host asks for, both absent in desk web's use. `dismiss`, a Dismiss button
// in the foot apart from Submit, with no key: the app's card sends through it the decline Esc sends. `doubleClick`: a
// double-click on a single-choice option picks it and goes on (Next, or Submit on the last step, where the port carries
// it); a multi-choice option and Other never go on. An asynchronous question (an `async_input` item) binds no Esc, so
// its Dismiss is the one way to end it without an answer (O-22).
//
// UX wave U1b (the owner's answer "Form header" = "Two lines", 2026-11-15, changing the architect's ruling A5's default):
// a host that draws the form in a transcript hands `header`, and the form's header is two lines above its step, built
// in `FormHeader` alone: the kind line carrying the count ("? Question waiting · 2 questions"), naming who asks only when
// an agent other than the session itself asked, and the terminal note for a terminal session. The keys of an inline
// form are owned by its transcript row (the nearest ancestor that takes focus), as a session's status owns its card's.
import { Checkbox, RadioGroup } from 'radix-ui';
import { ATTENTION_HEADINGS } from '@shared/attention/headings';
import type { AttentionItem } from '@shared/graph/attention';
import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { Question } from '@shared/graph/events';
import { AttentionSymbol } from '../../ui/AttentionSymbol';
import { selectQuestion, useAttention } from '../../stores/attention';
import { normalizeQuestionSelections, questionAnswers, questionValue, toAnswer } from '../answers';
import { CardButton, Controls, Muted, TONE_CLASS } from '../controls';
import { CARD_WORDS } from '../copy';
import { SandboxedPreview } from '../preview/SandboxedPreview';
import { advance, answerOf, EMPTY_DRAFT, goTo, pick, setOther, skip, toggle, type QuestionDraft } from '../question-steps';
import { carried, gated, type VariantProps } from './types';

const OTHER = '\u0000other'; // the Other row's radio value: no option label can be it

const ROW = 'flex w-full items-start gap-2 rounded-sm border border-border px-2.5 py-1.5 text-left outline-accent hover:bg-bg-hover focus-visible:outline-2 data-[state=checked]:border-border-strong data-[state=checked]:bg-bg-active';

function OptionText({ n, label, description }: { n: number; label: string; description: string | null }) {
  return (
    <>
      <span aria-hidden className="w-3 shrink-0 text-fg-muted tabular-nums">
        {n}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-fg">{label}</span>
        {description && <span className="text-ui-sm text-fg-muted">{description}</span>}
      </span>
    </>
  );
}

// Enter in the box is the step's Enter (C5's dispatcher refuses text entry, so it never reaches the card's binding);
// Shift+Enter is a new line. A long answer wraps and the field grows with it, up to six lines, then scrolls.
function OtherInput({ question, value, onChange, onEnter, disabled }: { question: string; value: string; onChange(value: string): void; onEnter(): void; disabled: boolean }) {
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter();
  };
  return (
    <textarea
      rows={1}
      aria-label={`Other answer to ${question}`}
      placeholder="Type your own answer"
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className="max-h-[calc(6lh+0.5rem)] w-full resize-none rounded-sm border border-border-strong bg-bg px-2 py-1 text-ui text-fg outline-accent field-sizing-content focus-visible:outline-2"
    />
  );
}

interface StepProps {
  question: Question;
  draft: QuestionDraft;
  disabled: boolean;
  onPick(label: string): void; // single-select
  onChoose?: (label: string) => void; // single-select: a double-click on the option (U1a §E)
  onToggle(label: string, on: boolean): void; // multi-select
  onOther(text: string | null): void;
  onEnter(): void;
}

function SingleSelect({ question, draft, disabled, onPick, onChoose, onOther, onEnter }: StepProps) {
  const selected = questionValue(draft.selected, question.question) ?? [];
  const other = questionValue(draft.other, question.question) ?? null;
  const value = other !== null ? OTHER : (selected[0] ?? '');
  const preview = question.options.find((o) => o.label === selected[0])?.preview ?? null;
  const hasPreviews = question.options.some((o) => o.preview !== null);
  return (
    <div className={hasPreviews ? 'grid gap-2 @lg:grid-cols-2' : ''}>
      <RadioGroup.Root
        aria-label={question.question}
        value={value}
        disabled={disabled}
        onValueChange={(next) => (next === OTHER ? onOther('') : onPick(next))}
        className="flex min-w-0 flex-col gap-1"
      >
        {question.options.map((option, i) => (
          <RadioGroup.Item key={option.label} value={option.label} aria-label={option.label} className={ROW} onDoubleClick={onChoose && !disabled ? () => onChoose(option.label) : undefined}>
            <OptionText n={i + 1} label={option.label} description={option.description} />
          </RadioGroup.Item>
        ))}
        <RadioGroup.Item value={OTHER} aria-label="Other…" className={ROW}>
          <OptionText n={question.options.length + 1} label="Other…" description={null} />
        </RadioGroup.Item>
        {other !== null && <OtherInput question={question.question} value={other} onChange={onOther} onEnter={onEnter} disabled={disabled} />}
      </RadioGroup.Root>
      {hasPreviews &&
        (preview !== null ? (
          <SandboxedPreview preview={preview} title={`Preview of ${selected[0]}`} />
        ) : (
          <p className="m-0 self-center text-center text-ui-sm text-fg-faint">Select an option to preview it</p>
        ))}
    </div>
  );
}

function MultiSelect({ question, draft, disabled, onToggle, onOther, onEnter }: StepProps) {
  const selected = questionValue(draft.selected, question.question) ?? [];
  const other = questionValue(draft.other, question.question) ?? null;
  return (
    <div role="group" aria-label={question.question} className="flex flex-col gap-1">
      {question.options.map((option, i) => (
        <Checkbox.Root
          key={option.label}
          aria-label={option.label}
          checked={selected.includes(option.label)}
          disabled={disabled}
          onCheckedChange={(checked) => onToggle(option.label, checked === true)}
          className={ROW}
        >
          <OptionText n={i + 1} label={option.label} description={option.description} />
        </Checkbox.Root>
      ))}
      <Checkbox.Root aria-label="Other…" checked={other !== null} disabled={disabled} onCheckedChange={(checked) => onOther(checked === true ? '' : null)} className={ROW}>
        <OptionText n={question.options.length + 1} label="Other…" description={null} />
      </Checkbox.Root>
      {other !== null && <OtherInput question={question.question} value={other} onChange={onOther} onEnter={onEnter} disabled={disabled} />}
    </div>
  );
}

// The element that owns the card's keys for the placement (RequestCard's rule): the region around a session's status, or
// (U1b) the transcript row an inline form stands in. Hover and a docked notice own none.
function keyOwner(body: HTMLElement, placement: VariantProps<'question.requested'>['placement']): HTMLElement | null {
  if (placement === 'card' || placement === 'inline') return body.closest<HTMLElement>('[data-request-card]')?.parentElement?.closest<HTMLElement>('[tabindex]') ?? null;
  return null;
}

// U1b: the form's header in a transcript, the one place it is built (the owner's "Form header", "The look" card 5).
function FormHeader({ kind, count, from, note }: { kind: AttentionItem['kind']; count: number; from: string | null; note: string | null }) {
  const heading = ATTENTION_HEADINGS[kind];
  return (
    <div className="flex flex-col gap-1" data-form-header="">
      <div className={`flex items-center gap-1.5 ${TONE_CLASS[heading.tone]}`}>
        <AttentionSymbol char={heading.char} />
        <span>{heading.text}</span>
        {count > 1 && <span className="text-fg-muted">· {count} questions</span>}
        {from !== null && <span className="text-fg-muted">· from {from}</span>}
      </div>
      {note !== null && <Muted>{note}</Muted>}
    </div>
  );
}

const ARROW = 'rounded-sm px-1 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';

// The word cut (C103, the owner's exception to rule 4, seen on the question card): the position among several questions
// is a dot per question between the arrows, the current one darker; a screen reader hears it in words ("1 of 3"),
// announced as it changes.
function Position({ step, count }: { step: number; count: number }) {
  return (
    <span aria-live="polite" data-question-position="" className="flex items-center gap-1 px-0.5">
      <span className="sr-only">{CARD_WORDS.positionName(step + 1, count)}</span>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} aria-hidden="true" data-dot={i === step ? 'current' : ''} className={`size-1.5 rounded-full ${i === step ? 'bg-fg-muted' : 'bg-border-strong'}`} />
      ))}
    </span>
  );
}

// Why Next and Submit are greyed before an answer
const CHOOSE_FIRST = 'Choose an option or skip this question';

export interface QuestionHostProps {
  dismiss?: { disabled: boolean; reason: string | null; run(): void }; // the Dismiss button in the form's foot; no key
  doubleClick?: boolean; // a double-click on a single-choice option picks it and goes on
  header?: { from: string | null; note: string | null }; // U1b: the form in a transcript draws its two-line header (`FormHeader`)
}

export function QuestionBody({ item, request, placement, busy, submit, bindKeys, capability = carried, dismiss, doubleClick = false, header }: VariantProps<'question.requested'> & QuestionHostProps) {
  const { questions } = request;
  const count = questions.length;
  const storedDraft = useAttention((s) => selectQuestion(s, item)?.draft) ?? EMPTY_DRAFT;
  const draft = { ...storedDraft, ...normalizeQuestionSelections(questions, storedDraft) };
  const save = (next: QuestionDraft) => useAttention.getState().setDraft(item, next);
  const step = Math.min(draft.step, count - 1);
  const question = questions[step];
  const last = step === count - 1;
  const answered = answerOf(draft, question) !== null;
  const bodyRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const saveStep = (next: QuestionDraft) => {
    if (next.step !== draft.step) restoreFocus.current = bodyRef.current?.contains(document.activeElement) ?? false;
    save(next);
  };

  const replyOf = (final: QuestionDraft) => toAnswer({ kind: 'question', questions, selected: final.selected, other: final.other });
  const reply = (final: QuestionDraft) => {
    const answers = questionAnswers({ kind: 'question', questions, selected: final.selected, other: final.other });
    submit(replyOf(final), Object.keys(answers).length > 0 ? 'Submitted' : 'Skipped');
  };
  // M6: on the last step, Submit and Skip send; each is closed where the port can't carry what it would send
  const forwardGate = gated(last && answered ? capability(replyOf(draft)) : { available: true });
  const skipGate = gated(last ? capability(replyOf(skip(draft, question, count))) : { available: true });
  const declining = toAnswer({ kind: 'permission', decision: 'deny', message: '' });
  const declineGate = gated(capability(declining));
  const forward = () => {
    if (!answered || forwardGate.disabled) return;
    if (last) reply(draft);
    else saveStep(advance(draft, count));
  };
  const skipStep = () => {
    if (skipGate.disabled) return;
    const skipped = skip(draft, question, count);
    saveStep(skipped);
    if (last) reply(skipped);
  };
  const decline = () => !declineGate.disabled && submit(declining, 'Skipped');

  // U1a §E: the option's own label, not the state the click left (Radix's radio changes on the first click)
  const onChoose = (label: string) => {
    if (busy) return;
    const picked = pick(draft, question, label);
    if (!last) return saveStep(advance(picked, count));
    save(picked);
    if (!gated(capability(replyOf(picked))).disabled) reply(picked);
  };
  const onPick = (label: string) => save(pick(draft, question, label));
  const onToggle = (label: string, on: boolean) => save(toggle(draft, question, label, on));
  // Drafts follow the request across placements and remounts. Only the placement in which
  // the user chose Other (by option or digit) should move focus into the new field.
  const focusOther = useRef(false);
  const onOther = (text: string | null) => {
    focusOther.current = text !== null && questionValue(draft.other, question.question) === undefined;
    save(setOther(draft, question, text));
  };
  useLayoutEffect(() => {
    if (!focusOther.current) return;
    focusOther.current = false;
    if (!busy) bodyRef.current?.querySelector('textarea')?.focus();
  });
  const show = (to: number) => saveStep(goTo(draft, to, count));

  useLayoutEffect(() => { // in the commit that draws the buttons
    bindKeys({
      accept: forward,
      decline: item.kind === 'async_input' || declineGate.disabled ? null : decline, // O-22: Esc never ends an async question
      digit: (n) => {
        const option = question.options[n - 1];
        if (option) {
          if (question.multiSelect) onToggle(option.label, !(questionValue(draft.selected, question.question) ?? []).includes(option.label));
          else onPick(option.label);
        } else if (n === question.options.length + 1) onOther(questionValue(draft.other, question.question) ?? '');
      },
    });
  });

  // Restoring focus keeps Enter and digits working after the focused option is removed, but another placement
  // following the shared draft must not take focus (and the active pane) away. Focus elsewhere is left be.
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    if (busy) return;
    const body = bodyRef.current;
    const active = document.activeElement;
    if (!body || (active !== null && active !== document.body)) return;
    (keyOwner(body, placement) ?? body.querySelector<HTMLElement>('[role="radio"], [role="checkbox"]'))?.focus();
  }, [step, placement, busy]);

  const Step = question.multiSelect ? MultiSelect : SingleSelect;
  return (
    <div ref={bodyRef} data-question-step={step + 1} className="@container flex flex-col gap-3">
      {header && <FormHeader kind={item.kind} count={count} from={header.from} note={header.note} />}
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-ui-sm text-fg-muted">{question.header}</span>
          {count > 1 && (
            <span className="flex shrink-0 items-center gap-0.5 text-ui-sm text-fg-muted">
              <button type="button" aria-label="Show previous question" className={ARROW} disabled={busy || step === 0} onClick={() => show(step - 1)}>
                ‹
              </button>
              <Position step={step} count={count} />
              <button type="button" aria-label="Show next question" className={ARROW} disabled={busy || step >= draft.reached} onClick={() => show(step + 1)}>
                ›
              </button>
            </span>
          )}
        </div>
        <span className="text-fg">{question.question}</span>
      </div>
      <Step key={question.question} question={question} draft={draft} disabled={busy} onPick={onPick} onChoose={doubleClick ? onChoose : undefined} onToggle={onToggle} onOther={onOther} onEnter={forward} />
      <Controls>
        {dismiss && (
          <CardButton disabled={busy} unavailable={dismiss.reason} onClick={dismiss.run} className="mr-auto">
            Dismiss
          </CardButton>
        )}
        <CardButton disabled={busy} unavailable={skipGate.reason} onClick={skipStep}>
          Skip
        </CardButton>
        {/* board ticket 815: greyed, Next and Submit keep the keyboard, their reason their tip */}
        <CardButton tone="primary" disabled={busy} unavailable={!answered ? CHOOSE_FIRST : forwardGate.reason} onClick={forward}>
          {last ? 'Submit' : 'Next'}
        </CardButton>
      </Controls>
    </div>
  );
}
