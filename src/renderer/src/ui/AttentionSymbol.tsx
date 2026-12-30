import { TASK_MARK } from '@shared/task-board/counts';
import { Mark } from './Mark';

// The glyph table and request headings supply the text equivalent. Keep its advance and baseline
// (also in auto-sized tabs and multiline headings); the drawing never changes the size of a line.
// The parent owns the accessible name, tone and motion.
export function AttentionSymbol({ char, pulse = false, className = 'size-3.5' }: { char: string; pulse?: boolean; className?: string }) {
  const art = drawing(char, pulse);
  if (art === null) return <span aria-hidden>{char}</span>;
  return (
    <span aria-hidden className="relative inline-block shrink-0">
      <span className="opacity-0">{char}</span>
      <Mark className={`pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 ${className}`}>{art}</Mark>
    </span>
  );
}

function drawing(char: string, pulse: boolean) {
  switch (char) {
    case '✓':
      return <path d="m3.5 10.3 4.2 4.2 8.8-9" strokeWidth="2.1" />;
    case '○':
      return <circle cx="10" cy="10" r="5.2" strokeWidth="1.8" />;
    case '◌': // nobody here knows (RW10 G3)
      return <circle cx="10" cy="10" r="5.2" strokeWidth="1.8" strokeDasharray="2.4 3" />;
    case '●':
      // Working and idle-unread share the plain-text dot. A broken orbit reads even with motion off.
      return pulse ? (
        <g strokeWidth="2.5">
          <path d="M11.7 3.42a6.8 6.8 0 1 1-8.15 8.73" />
          <path d="M3.65 7.55a6.8 6.8 0 0 1 3.15-3.56" opacity=".5" />
        </g>
      ) : <circle cx="10" cy="10" r="5" fill="currentColor" stroke="none" />;
    case '✕':
      return <path d="m5 5 10 10M15 5 5 15" strokeWidth="2.2" />;
    case '◐':
      // A shield awaiting a decision, not a tick suggesting approval has already been granted.
      return (
        <>
          <path d="M10 2.1 3 4.9v4.2c0 4.2 2.8 7 7 8.9 4.2-1.9 7-4.7 7-8.9V4.9Z" strokeWidth="1.8" />
          <path d="M10 2.1 3 4.9v4.2c0 4.2 2.8 7 7 8.9Z" fill="currentColor" fillOpacity=".35" stroke="none" />
        </>
      );
    case '?':
      return (
        <>
          <path d="M6.5 2.3h7a4.6 4.6 0 0 1 4.6 4.6v3.7a4.6 4.6 0 0 1-4.6 4.6H9l-4.7 2.7v-3.3a4.6 4.6 0 0 1-2.4-4V6.9a4.6 4.6 0 0 1 4.6-4.6Z" fill="currentColor" fillOpacity=".08" />
          <path d="M8 6.8c.5-2.3 4.2-2.1 4.2.1 0 1.6-2.2 1.6-2.2 3" strokeWidth="1.8" />
          <circle cx="10" cy="12.4" r="1" fill="currentColor" stroke="none" />
        </>
      );
    case '◇':
      return (
        <>
          <path d="M11.6 2H6a2.3 2.3 0 0 0-2.3 2.3v11.4A2.3 2.3 0 0 0 6 18h8a2.3 2.3 0 0 0 2.3-2.3v-9Z" />
          <path d="M11.2 2.3v3.5A1.2 1.2 0 0 0 12.4 7h3.5M7 10.2h6M7 13.6h3.6" />
        </>
      );
    case TASK_MARK:
      return (
        <g strokeWidth="1.85">
          <path d="m2.2 5.9 1.9 1.9L7.6 4M10.7 6.2h6.9m-6.9 7.6h6.9" />
          <rect x="2.7" y="11.6" width="4.4" height="4.4" rx="1.2" />
        </g>
      );
    case '◆':
      return <path d="M4.5 17.4V4.7A2.2 2.2 0 0 1 6.7 2.5h6.6a2.2 2.2 0 0 1 2.2 2.2v12.7L10 14Z" fill="currentColor" fillOpacity=".4" strokeWidth="1.8" />;
    case '!':
      return (
        <>
          <path d="M8.5 3.6a1.7 1.7 0 0 1 3 0l6.4 11a1.7 1.7 0 0 1-1.5 2.6H3.6a1.7 1.7 0 0 1-1.5-2.6Z" fill="currentColor" fillOpacity=".1" />
          <path d="M10 7.4v3.7" strokeWidth="1.9" />
          <circle cx="10" cy="14" r="1" fill="currentColor" stroke="none" />
        </>
      );
    case '⌁':
      return (
        <>
          <rect x="1.9" y="3.4" width="16.2" height="13.2" rx="2.8" fill="currentColor" fillOpacity=".09" />
          <path d="m5.6 7.2 2.9 2.7-2.9 2.7m5.1 0h3.7" strokeWidth="1.8" />
        </>
      );
    case '⇄':
      return <path d="M2.6 6.3h14.8l-3.5-3.5m3.5 10.9H2.6l3.5 3.5" strokeWidth="1.9" />;
    case '✉':
      return (
        <>
          <rect x="2" y="4" width="16" height="12" rx="2.5" />
          <path d="m3 5.2 7 5.4 7-5.4" />
        </>
      );
    default:
      return null;
  }
}
