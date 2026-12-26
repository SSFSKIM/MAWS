// How the Inbox is left (`../pages/place.ts`): the project, the kind, and, where the projects and the list take turns, which
// of the two shows. A tab keeps the first two across a restart; the page beside the sidebar, for the window's life.
import { pageState } from '../pages/place';
import { KINDS, type InboxProject, type Kind } from './model';

export interface InboxLeft {
  project: InboxProject | null; // null: all of them
  kind: Kind;
  projects: boolean;
}
const START: InboxLeft = { project: null, kind: 'all', projects: false };

export const [useInboxLeft, useInboxLeftHere] = pageState<InboxLeft>('taskBoard', 'inbox', START, {
  kept: {
    keep: ({ project, kind }) => ({ project, kind }),
    read(stored) {
      const { project, kind } = (typeof stored === 'object' && stored !== null ? stored : {}) as { project?: unknown; kind?: unknown };
      return { ...(typeof project === 'string' && { project: project as InboxProject }), ...(KINDS.includes(kind as Kind) && { kind: kind as Kind }) };
    },
  },
});
