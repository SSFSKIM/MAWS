// The agent tools' icons and a background task's kind mark (the UX wave's U8b document, M7 decision 1; Interfaces §F):
// a shell is marked with the Terminal tool's icon, a workflow with the Subagents tool's, a monitor and a task of another
// kind with the Background tasks tool's, since the panel's sections and the Background tasks card no longer say the
// kind. Here, not in either tool's module, so a row draws them without a cycle through its tool.
import { Mark } from '../../ui/Mark';
import { usePanelHost } from '../../panel/host';
import type { TaskKind } from './model/task-graph';

export function SubagentsIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <circle cx="10" cy="4.4" r="2.45" fill="currentColor" fillOpacity=".15" />
      <circle cx="4.3" cy="15.1" r="2.45" /><circle cx="15.7" cy="15.1" r="2.45" />
      <path d="M10 7v2.1m0 0-4.6 3.7M10 9.1l4.6 3.7" />
    </Mark>
  );
}

export function BackgroundIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <path d="M2 10h3.5L8 3.4l4.35 13.2L15 10h3" strokeWidth="1.8" />
    </Mark>
  );
}

// The Terminal tool's own icon, read from its registration (its module is the terminal's, heavy to import here).
const TERMINAL_TOOL_ID = 'terminal';

export function KindMark({ kind, className = 'size-3.5' }: { kind: TaskKind; className?: string }) {
  const terminal = usePanelHost((s) => s.tools.get(TERMINAL_TOOL_ID));
  return (
    <span data-kind-mark={kind} aria-hidden className="flex shrink-0 text-fg-muted">
      {kind === 'shell' ? terminal && <terminal.icon className={className} /> : kind === 'workflow' ? <SubagentsIcon className={className} /> : <BackgroundIcon className={className} />}
    </span>
  );
}
