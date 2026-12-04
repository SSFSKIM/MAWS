// The sealed frame's document (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §36;
// Y27, Y30). Neutral: it imports nothing, and names nothing of the board or the question sheet.

export const FRAME_VARS = ['--fg', '--fg-muted', '--bg', '--bg-raised', '--border', '--accent'] as const;
export type FrameVar = (typeof FRAME_VARS)[number];

/** The surface's look as a frame is given it: its scheme, a CSS `font` value (a size and the family), and the six colors. */
export interface FrameTheme {
  scheme: 'light' | 'dark';
  font: string;
  vars: Record<FrameVar, string>;
}

/** The least and the most a frame is drawn tall, in CSS pixels (Y30). */
export const FRAME_HEIGHT_MIN = 16;
export const FRAME_HEIGHT_MAX = 1200;

export function sealedDocument(html: string, theme: FrameTheme, n: number): string {
  void theme;
  void n;
  return html;
}

export function readHeight(data: unknown, n: number): number | null {
  void data;
  void n;
  return null;
}

export function readMessage(data: unknown, n: number): { height: number } | { open: string } | null {
  void data;
  void n;
  return null;
}
