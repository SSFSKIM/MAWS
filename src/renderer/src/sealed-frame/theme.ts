// The surface's look as a sealed frame is given it (the Task Board's B7, §36, Y30).
import type { FrameTheme } from '@shared/sealed-frame/document';

const NONE: FrameTheme = { scheme: 'light', font: '', vars: { '--fg': '', '--fg-muted': '', '--bg': '', '--bg-raised': '', '--border': '', '--accent': '' } };

export function useFrameTheme(): FrameTheme {
  return NONE;
}
