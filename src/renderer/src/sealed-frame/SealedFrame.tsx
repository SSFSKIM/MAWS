// The sealed frame component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §36).
import type { ReactNode } from 'react';
import type { FrameTheme } from '@shared/sealed-frame/document';
import type { SealedFrameHost } from '@shared/sealed-frame/host';

/** How long a frame's address may stand with no height reported before it is minted again, once (Y30). */
export const FRAME_REPORT_MS = 10_000;

export interface SealedFrameProps {
  html: string;
  n: number;
  host: SealedFrameHost | null;
  theme: FrameTheme;
  fallback: ReactNode;
}

export function SealedFrame(props: SealedFrameProps) {
  void props;
  return null;
}
