// Every sentence of the Question sheet (E1 execution document, M4; the request card's copy conventions).
import type { AskCancelReason } from '@shared/maws/ask';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// P4 (W1, L277): a system's source as a short phrase. A title is clipped by length alone, at most PHRASE_MAX characters,
// cut at a word, since a dash or colon in a name ("Acme — Light", "Brand: Marketing") is part of it; the adopt route
// records the law's sentence whole, so `from` is cut at its first break too (a parenthesis, a colon or semicolon that
// ends a clause, a dash between words), which read as a cut fragment.
const PHRASE_MAX = 48;
const clip = (text: string): string => {
  const head = text.trim();
  if (head.length <= PHRASE_MAX) return head;
  const cut = head.slice(0, PHRASE_MAX + 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : head.slice(0, PHRASE_MAX)).replace(/[\s.,]+$/, '')}…`;
};
const phrase = (text: string): string => clip(text.split(/\s+\(|:(?=\s|$)|;|\s[—–-]\s/)[0]!.trim() || text);

export const SHEET = {
  title: 'Questions',
  rest: 'No open questions', // the word cut (T292): the resting state is these words alone
  standing: { subject: 'Questions', open: 'Open a session to see its questions', none: '' }, // StandingWords
  reading: 'Reading the questions of this session',
  loading: 'Loading the question…', // the hover card's quiet spinner's name while the question loads (the word cut, T299)
  // the switcher between the asks a session holds
  asks: (n: number) => plural(n, 'open ask'),
  untitled: 'Questions',
  // the word cut: a blocking ask has no line under its title (T276); one the agent keeps working through reads as its
  // capsule does, the transcript's `ASK.state.asked` (T277)
  // per section
  decideForMe: 'Decide for me',
  skip: 'Skip',
  other: 'Other…',
  otherPlaceholder: 'Type your own answer',
  otherLabel: (question: string) => `Other answer to ${question}`,
  textPlaceholder: 'Type your answer',
  chooseFile: 'Choose file…',
  chooseFiles: 'Choose files…',
  chooseFolder: 'Choose folder…',
  chooseFolders: 'Choose folders…',
  remove: (path: string) => `Remove ${path}`,
  noProjects: 'MAWS has no projects yet.',
  // a question of a session on another machine, whose files, projects and systems this Mac's own would stand in for
  notHere: (machine: string) => ({
    paths: `You can’t choose from ${machine}’s files here yet. Write the path in a note.`,
    projects: `You can’t choose from ${machine}’s projects here yet. Write its folder in a note.`,
    systems: `You can’t choose from ${machine}’s design systems here yet. Name it in a note.`,
  }),
  incomplete: 'Type your Other answer, or clear Other',
  // P2-C3: the note beside an answer, and a choice's previews
  addNote: 'Add note',
  notePlaceholder: 'A note for the agent',
  noteLabel: (question: string) => `Note on ${question}`,
  previewOf: (label: string) => `Preview of ${label}`,
  noPreview: 'No preview for this option',
  // Submit
  submit: 'Submit',
  submitSkipping: (n: number) => `Submit · ${n} skipped`,
  submitting: 'Sending…', // Submit's quiet spinner's name while the answers go; Submit keeps its words (the word cut, N164)
  failed: "Couldn't deliver the answers",
  retry: 'Retry',
  answeredElsewhere: 'Already answered elsewhere',
  readFailed: "Couldn't read this session's questions",
  dismiss: 'Dismiss', // a cancelled ask's, and a live ask's: every question skipped (U1a)
  // read-only
  // a cancelled ask, by why (null: no event said, as on the disk path)
  cancelled: (reason: AskCancelReason | null) => (reason === 'withdrawn' ? 'The turn was interrupted before you answered' : 'This session ended before you answered'),
  answered: 'Answered',
  notHeld: 'Can no longer be answered here', // the word cut (T296)
  answerSkipped: 'Skipped',
  answerDecided: 'Decided for me',
  answerNone: 'Not answered',
  otherAnswer: (text: string) => `Other: ${text}`,
  note: 'Note', // the label over a note left, heard and not drawn (the word cut, T298)
  // P3-D start: a design_system question (docs/doperpowers/plans/2026-10-12-p3-d-design-systems.md D13)
  buildSystem: 'Build one with me', // with no line under it (the word cut, T285)
  noSystems: 'You have no design systems yet.',
  readingSystems: 'Reading your design systems…', // the read's quiet spinner's name (the word cut, N163)
  systemsUnread: "Couldn't read your design systems.",
  // F (L176): Submit found a picked system deleted since the pick, and sent nothing
  systemDeleted: (names: readonly string[]) => `${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} deleted. Choose another design system.`,
  systemOrigin: (origin: { route: string; from?: string; copiedFrom?: string } | null | undefined): string | null => {
    if (!origin) return null;
    if (origin.copiedFrom) return `Copy of ${clip(origin.copiedFrom)}`; // P4 (W1, L277): a duplicate, whatever its source's route
    const from = origin.from ? ` from ${phrase(origin.from)}` : '';
    switch (origin.route) {
      case 'default':
        return 'Built in';
      case 'adopted':
        return `Adopted${from}`;
      case 'derived':
        return `Derived${from}`;
      case 'imported':
        return `Imported${from || ' from Claude'}`;
      case 'blank':
        return 'Started blank';
      default:
        return null;
    }
  },
  // P3-D end
} as const;
