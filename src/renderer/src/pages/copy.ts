// The words of a page as a tab.
import type { PageKind } from './place';

export const PAGES = {
  // Beside a session's own tools, a page is told from the tool that has its name: its artifacts
  names: { taskBoard: 'Fleet', projects: 'Projects', pulls: 'Pull requests', machine: 'Machine', library: 'All artifacts', customize: 'Customize' } satisfies Record<PageKind, string>,
  heading: 'Pages', // over them, where tools are offered
  asTab: 'Open as a tab',
} as const;
