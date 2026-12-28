// The Fleet page's words (docs/doperpowers/specs/2026-12-27-fleet-page-design.md), in the voice of the pages beside it.
import type { Part } from './left';

const counted = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const FLEET = {
  name: 'Fleet',
  parts: { fleet: 'Fleet', messages: 'Messages', questions: 'Questions', tasks: 'Tasks' } satisfies Record<Part, string>,
  partsName: 'Show',
  find: 'Find a session',
  allBlocks: 'All projects',
  tasksOn: (mac: string) => `Tasks on ${mac}`,
  tasksNotHere: (mac: string) => `The tasks on ${mac} are not here yet. These hold a session up there:`,
  waiting: (n: number) => `${n} waiting for you`,
  unread: (n: number) => `${n} unread ${counted(n, 'message', 'messages')}`,
} as const;
