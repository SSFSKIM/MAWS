// The request card's copy that lives outside its components (the repository's copy convention). E1 M4b: the card of a
// blocking `maws` ask (`variants/Ask.tsx`, and the title `RequestCard.tsx` reads for it).
export const ASK_CARD = {
  untitled: 'Questions from the agent',
  count: (n: number) => `${n} ${n === 1 ? 'question' : 'questions'}`,
  open: 'Answer…', // the word cut (C108): the action, where it said "Open the Question sheet"
} as const;

// The word cut (M2 task 3; `docs/doperpowers/specs/2026-11-16-word-cut/session.md`, the request cards). Where the card
// draws a mark or a spinner in place of words, the words stay here as what a screen reader hears (`…Name`).
export const CARD_WORDS = {
  loadingName: 'Loading the request…', // C86: the quiet spinner's name while the request is read
  positionName: (step: number, count: number) => `${step} of ${count}`, // C103: a question's dots, in words
  requiredName: ' (required)', // C116: after a required field's label, which draws an asterisk
  cannotDraw: 'MAWS can’t show this prompt · answer it in a terminal, or deny', // C93
  cannotAnswer: 'MAWS can’t answer this prompt; it will time out', // C114
  declined: (model: string, category: string | null) => `${model} declined to continue${category ? ` · ${category}` : ''}`, // C112: the declined card's one title
  // RW1: main could not tell whether a remote answer was applied; the card offers no Retry and no second answer
  promptNotRead: 'Couldn’t load the prompt to edit. Try again.', // RW5: it stands before what is drawn, and its read failed
  unconfirmed: 'Couldn’t confirm the answer · it may have been applied',
  unconfirmedReview: 'Check the session before you answer again',
  unconfirmedOn: (machine: string) => `${machine} hasn’t said whether it received your answer`,
  // RW1: the machine sent the request again under a new event; the card shows it as it stands, to be answered afresh
  changed: 'The request changed · review it and answer again',
} as const;

// C99: every long preview of a card (a command, a diff, a plan) opens and folds with the same two words.
export const SHOW = { all: 'Show all', less: 'Show less' } as const;

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// N111, N113: "Waiting for you" and a bare count, the number's meaning its name and its tooltip. The Task Board's B3: the
// count holds the session's tasks too, and `tasks` of the `n` are named so ("2 tasks", "1 request and 1 task"; own).
export const WAITING = {
  title: 'Waiting for you',
  countName: (n: number, tasks = 0) =>
    tasks === 0 ? counted(n, 'request', 'requests') : tasks === n ? counted(n, 'task', 'tasks') : `${counted(n - tasks, 'request', 'requests')} and ${counted(tasks, 'task', 'tasks')}`,
  review: 'Review', // the right sidebar: to the request, where a card does not show the whole of it
  allow: 'Allow',
  deny: 'Deny',
  allowTip: 'Allows this once. Press it with the pointer; a key opens the request in the chat',
  denyTip: 'Denies this once. Press it with the pointer; a key opens the request in the chat',
  undelivered: 'Couldn’t deliver the answer',
  from: (agent: string) => `from ${agent}`, // the question sheet's C3 M4: a subagent's sheet question (the composite's §8.1)
} as const;
