// What a message's file link says (docs/doperpowers/specs/2026-12-25-page-files-design.md)
import { BOARD_WORDS } from '../task-board/copy';

export const MESSAGE_FILE = {
  ...BOARD_WORDS.files, // a picture or a video, as the Task Board says it
  open: (path: string) => `Open ${path}`,
  changed: (time: string) => `Changed ${time}`,
  download: 'Download',
  tooLong: 'This file is too long to show here.',
  unshown: 'This file can’t be shown here.',
  gone: 'This file is no longer there.',
  folder: 'This is a folder. Only a file can be opened here.',
  failed: 'This file couldn’t be read just now.',
} as const;
