// The words of a mod's look (mod client repair, U6).
import type { Ground, Refusal, Word } from './colours';

const WORD: Record<Word, string> = {
  fg: 'Its text', 'fg-muted': 'Its quieter text', 'fg-faint': 'Its faintest text', accent: 'Its links',
  success: 'What went well', warning: 'Its warnings', danger: 'Its errors', info: 'Its notes',
};
const GROUND: Record<Ground, string> = { bg: 'on the page', rail: 'in the sidebar', 'bg-raised': 'on a card', 'bg-overlay': 'in a menu' };

export const LOOK = {
  by: (mod: string) => `Look by ${mod}`,
  undo: 'Undo',
  undoHint: 'Turn this mod’s look off in every session',
  refused: (mod: string) => `The look by ${mod} is not used`,
  why: ({ word, ground }: Refusal) => `${WORD[word]} would be too hard to read ${GROUND[ground]}`,
  turnOff: 'Turn off',
  isOff: (mod: string) => `${mod}’s look is off in every session. You can turn it on again in Settings › Appearance.`,
  turnOn: 'Turn on',
  inPart: 'shown in part',
  leftOut: 'Part of this look runs code to draw itself, and MAWS shows it without that part',
  heard: 'Turn this look’s sound off',
  silent: 'Turn this look’s sound on',
};
