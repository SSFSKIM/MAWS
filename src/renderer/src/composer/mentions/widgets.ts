// The slash palette's widgets (C7 execution document, "Mentions, palette and the "+" menu"): the declared widget
// catalogue, every name of which is a palette item whether or not the engine's catalogue lists it (ten of these exist
// only as terminal menus), and the registry through which C11 supplies a widget per name. A registered widget opens for
// its name whatever the item's origin. UX wave U4a (decision 17 h): the order declared here is the order the palette
// opens on.
import { useSyncExternalStore, type ComponentType } from 'react';
import type { AppSessionId } from '@shared/graph/ids';

export const WIDGET_COMMANDS = [
  { name: 'model', description: 'Choose the model for this session' },
  { name: 'effort', description: 'Set the effort level' },
  { name: 'fast', description: 'Toggle fast mode' },
  { name: 'permissions', description: 'Review and edit permission rules' },
  { name: 'usage', description: 'Plan usage and what counts against it' },
  { name: 'config', description: 'Settings for this session' },
  { name: 'plugins', description: 'Browse and manage plugins' },
  { name: 'mcp', description: 'Connectors in this chat (MCP servers)' }, // UX wave U11a (§C); items.ts lets it win over the engine's
  { name: 'sandbox', description: 'Sandbox settings' },
  { name: 'hooks', description: 'Review configured hooks' },
  { name: 'memory', description: 'Edit memory files' },
  { name: 'skills', description: 'Browse available skills' },
  { name: 'agents', description: 'Browse and manage agents' },
  { name: 'status', description: 'Session and account status' },
  { name: 'compact', description: 'Free up context by summarising the conversation' },
  { name: 'context', description: 'Context usage' },
  { name: 'complete', description: 'Mark this session completed' }, // the attention sidebar: these three act and draw nothing
  { name: 'snooze', description: 'Put this session away until a time, or until you wake it', argumentHint: '[3h | 16:30 | tomorrow 9am | friday]' },
  { name: 'archive', description: 'Take this session out of the lists; it stays under Archived sessions' },
  { name: 'rename', description: 'Rename this session' },
  { name: 'resume', description: 'Resume another session' },
  { name: 'export', description: 'Export the conversation' },
  { name: 'diff', description: 'Changes in the working tree' },
  { name: 'rewind', description: 'Rewind the conversation, its files or both to an earlier message' }, // W3 (B7); Esc Esc too
  { name: 'fork', description: 'Fork this conversation into a new tab; words after it are the fork’s first message', argumentHint: '[prompt]' }, // UX wave U4a (decision 18; O-48)
  { name: 'btw', description: 'Ask a side question beside the running turn' }, // E3: the engine's side_question, never a prompt
  { name: 'reload-plugins', description: 'Reload the plugins of this session' }, // E11 §2.2: the engine's terminal-only command, run as reload_plugins
] as const satisfies ReadonlyArray<{ name: string; description: string; argumentHint?: string }>; // the hint: shown in the palette's popover (U4a)

export type WidgetCommandName = (typeof WIDGET_COMMANDS)[number]['name'];

export interface SlashWidget {
  title: string;
  component: ComponentType<{ appSessionId: AppSessionId; args: string; close(): void }>;
  // W3: where it opens. `modelChip`: in the toolbar model chip's menu (C4's selector: `/model`, `/effort`, `/fast`);
  // otherwise the widget's own place (charter §5.4 as amended 2026-10-01).
  placement?: 'modelChip';
  // C11 start: a typed `/<name> <args>` whose argument the widget resolves fully is applied through the widget's own
  // control path with no widget shown (the architect's correction of 2026-09-29); resolves false to open it instead.
  // `tooLate` aborts once the editor stopped waiting and opened the widget: nothing may be applied after it.
  apply?: (appSessionId: AppSessionId, args: string, tooLate: AbortSignal) => Promise<boolean>;
  // C11 end
  // P2-B start (2026-10-09): X19, the dialog's box (the P2-B execution document §5.2): `library` for the libraries
  // (`/plugins`, `/skills`, P2-D's chooser), `utility` (every other widget) by default
  size?: 'utility' | 'library';
  // P2-B end
}

const widgets = new Map<string, SlashWidget>();
const listeners = new Set<() => void>();
let names: ReadonlySet<string> = new Set();

function changed(): void {
  names = new Set(widgets.keys());
  listeners.forEach((listener) => listener());
}

// The latest registration for a name wins; the disposer removes only its own.
export function registerSlashWidget(name: WidgetCommandName, widget: SlashWidget): () => void {
  widgets.set(name, widget);
  changed();
  return () => {
    if (widgets.get(name) !== widget) return;
    widgets.delete(name);
    changed();
  };
}

export const slashWidget = (name: string): SlashWidget | null => widgets.get(name) ?? null;
export const registeredWidgetNames = (): ReadonlySet<string> => names;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
// The registered names; a new set whenever a registration comes or goes.
export const useRegisteredWidgets = (): ReadonlySet<string> => useSyncExternalStore(subscribe, registeredWidgetNames);
