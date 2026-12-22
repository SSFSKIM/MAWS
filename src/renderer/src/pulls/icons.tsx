// The pull request surfaces' own marks, in the app's one icon geometry (ui/Mark.tsx).
import { Mark, type MarkSize } from '../ui/Mark';

export const PullIcon = (props: MarkSize) => (
  <Mark {...props}>
    <circle cx="5.5" cy="4.8" r="2.2" />
    <circle cx="5.5" cy="15.2" r="2.2" />
    <circle cx="14.5" cy="15.2" r="2.2" />
    <path d="M5.5 7v6M14.5 13V8.3a2.5 2.5 0 0 0-2.5-2.5H9.5M11.5 3.5 9.2 5.8l2.3 2.3" />
  </Mark>
);
export const CommentIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h9A2.5 2.5 0 0 1 17 5.5v6a2.5 2.5 0 0 1-2.5 2.5h-5L6 17v-3h-.5A2.5 2.5 0 0 1 3 11.5Z" />
  </Mark>
);
export const OutIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M7 4h9v9M16 4 5 15" />
  </Mark>
);
export const RefreshIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M16.5 8A7 7 0 1 0 17 11.5M16.8 3.5V8h-4.5" />
  </Mark>
);
export const WaitIcon = (props: MarkSize) => (
  <Mark {...props}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 6v4l2.5 1.5" />
  </Mark>
);
export const SkipIcon = (props: MarkSize) => (
  <Mark {...props}>
    <circle cx="10" cy="10" r="7" />
    <path d="m5.2 14.8 9.6-9.6" />
  </Mark>
);
