// The Projects surfaces' own marks, in the app's one icon geometry (ui/Mark.tsx).
import { Mark } from '../ui/Mark';

export const AgentsIcon = ({ className = 'size-4' }: { className?: string }) => (
  <Mark className={className}>
    <rect x="4" y="6.5" width="12" height="9.5" rx="3" />
    <path d="M10 3.5v3M7.8 11h.01M12.2 11h.01" />
  </Mark>
);
export const SendIcon = ({ className = 'size-4' }: { className?: string }) => (
  <Mark className={className}>
    <path d="M10 16V4M5 9l5-5 5 5" strokeWidth="2" />
  </Mark>
);
export const FullComposerIcon = ({ className = 'size-4' }: { className?: string }) => (
  <Mark className={className}>
    <path d="M11.5 4H16v4.5M16 4l-5 5M8.5 16H4v-4.5M4 16l5-5" />
  </Mark>
);
