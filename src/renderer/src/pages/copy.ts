// The words of a page as a tab.
import type { PageKind } from './place';

export const PAGES = {
  // Beside a session's own tools, two pages are told from the tool that has their name: its task list, and its artifacts
  names: { taskBoard: 'Tasks for you', projects: 'Projects', pulls: 'Pull requests', library: 'All artifacts', customize: 'Customize' } satisfies Record<PageKind, string>,
  heading: 'Pages', // over them, where tools are offered
  asTab: 'Open as a tab',
  allTasks: 'All tasks',
} as const;
