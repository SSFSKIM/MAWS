// Send and Stop sit on a filled button. The shortened shaft leaves a clear pause below the queue bar.
import type { ReactNode } from 'react';
import { Mark, type MarkSize } from '../../ui/Mark';
import { Turning } from '../../ui/Turning';
import type { SubmitGlyph } from './submit-state';

export const SendGlyph = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M10 17V3.6M3.9 9.7 10 3.5l6.1 6.2" strokeWidth="2.2" />
  </Mark>
);
const SquareGlyph = () => (
  <Mark>
    <rect x="4.25" y="4.25" width="11.5" height="11.5" rx="2.5" fill="currentColor" stroke="none" />
  </Mark>
);
const QueueGlyph = () => (
  <Mark>
    <path d="M4.5 3h11M10 17V7.5m-5 5 5-5 5 5" strokeWidth="1.9" />
  </Mark>
);
const PlayGlyph = () => (
  <Mark>
    <path d="M5.5 4.8c0-1.18 1.18-1.82 2.2-1.22l8.25 5.18c.98.61.98 1.87 0 2.48L7.7 16.42c-1.02.6-2.2-.04-2.2-1.22Z" fill="currentColor" stroke="none" />
  </Mark>
);
const SpinnerGlyph = () => (
  <Turning className="size-4.5">
    <Mark>
      <circle cx="10" cy="10" r="7" strokeWidth="2" opacity=".22" />
      <path d="M10 3a7 7 0 0 1 7 7" strokeWidth="2" />
    </Mark>
  </Turning>
);

export const GLYPHS: Record<SubmitGlyph, () => ReactNode> = {
  arrow: () => <SendGlyph />,
  square: SquareGlyph,
  queue: QueueGlyph,
  play: PlayGlyph,
  spinner: SpinnerGlyph,
};
