// The question sheet's components: the renderer half of the composite's X5 (the C3 plan's §G). A consumer imports this
// module and `src/shared/sheet/`, and nothing else of the sheet; it supplies a `SheetHost`, the model or the summaries,
// a place to keep each session's memory, and for styles the app's tokens (R/styles/app.css), the Markdown's two
// stylesheets (R/transcript/view/transcript.css, streamdown/styles.css) and a Tailwind `@source` naming this directory.
export { AskCard, type AskCardProps, type AskStanding } from './AskCard'; // a question asked with the tool before the sheet
export { QuestionCard, type QuestionCardProps } from './QuestionCard';
export { OutcomeCard, type OutcomeCardProps } from './OutcomeCard';
export { SessionSheet, type DoorSessionSheetProps, type SessionSheetProps, type StoreSessionSheetProps } from './SessionSheet';
export { SheetKeysHint, useSheetKeys, type SheetRound } from './keys';
export { countsOf, listed, needsPerson, settledOf, SheetOverview, type SheetOverviewProps } from './SheetOverview';
export type { RowDismissal } from './RowDismiss';
export { SHEET_ROW, SheetFold } from './SheetFold';
export { summaryUnder } from './press-words';
export { SheetOutline, type SheetOutlineProps } from './outline/SheetOutline';
export { useChosenLine, useOutline, type Outline } from './outline/state';
export { ReferenceView, type ReferenceViewProps } from './ReferenceView';
export { SheetStubView, type SheetStubViewProps } from './SheetStubView'; // the hosted store's H7: a sheet too large to send, in the sheet's place
export { CopyAge, type CopyAgeProps } from './CopyAge'; // KS3's line, the Task Board's too
export { SheetMarkdown, sheetLinkAction, type SheetLinkAction, type SheetMarkdownProps } from './SheetMarkdown';
export type { SheetHistory, SheetHost, SheetPart, SheetSendResult, StoreSheetHost } from './host';
export type { SheetShown } from '@shared/sheet/store-host';
export type { PartCopy, PressHost, Pressed, PressStanding, StoreMachine, StorePress } from '@shared/store-host/host'; // Z7's neutral part, for a store's host
export { EMPTY_MEMORY, endWords, movedAway, putOfPressed, reconcile, recallSend, unrecallSend, type SentAct, type SheetMemory } from './memory';
export { SHEET_WORDS } from './copy';
export { dropAttempt } from './attempts';
