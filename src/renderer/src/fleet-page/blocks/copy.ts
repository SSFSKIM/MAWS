// The words of the page's blocks and their rows (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet").
import { PLACE_WORDS, QUIET_WORDS } from '../../triage/copy';
import type { PlacementKey } from '../../triage/groups';

export const LIST_WORDS: Record<PlacementKey, string> = { ...PLACE_WORDS, quiet: QUIET_WORDS };

const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

export interface Behind { agents: number; commands: number; monitors: number; workflows: number; other: number }

export const BLOCKS = {
  region: 'Sessions',
  needs: (n: number) => (n === 1 ? '1 needs you' : `${n} need you`),
  running: (n: number) => `${n} running`,
  withOthers: (names: readonly string[]) => `with ${names.join(', ')}`,
  notRunning: (n: number) => `Show ${n} not running`,
  hideNotRunning: 'Hide what is not running',
  showMore: (n: number) => `Show ${n} more`,
  quietInside: (n: number) => `${n} quiet`,
  empty: 'No sessions here yet.',
  none: 'No sessions yet.',
  notFound: 'No session found.',
  quiet: 'Nothing running in',

  // a row
  teamOf: (n: number) => `Team of ${n}`,
  inTeam: (lead: string) => `in ${lead}`,
  questions: (n: number) => many(n, 'question') + ' for you',
  unread: (own: number, team: number) => [own > 0 && many(own, 'unread message'), team > 0 && `${own > 0 ? team : many(team, 'unread message')} from its team`].filter((part) => part !== false).join(', '),
  agents: (n: number) => `${many(n, 'subagent')} running`,

  // the hover card and the status
  works: 'Working',
  worksWith: (n: number) => `Working, ${many(n, 'subagent')} running`,
  /** What a session at rest goes on with once that is over. */
  waitsOn({ agents, commands, monitors, workflows, other }: Behind): string {
    const parts = [
      agents > 0 && (agents === 1 ? 'a subagent' : `${agents} subagents`),
      workflows > 0 && (workflows === 1 ? 'a workflow' : `${workflows} workflows`),
      commands > 0 && (commands === 1 ? 'a background command' : `${commands} background commands`),
      monitors > 0 && (monitors === 1 ? 'a monitor' : `${monitors} monitors`),
      other > 0 && 'work in the background',
    ].filter((part) => part !== false);
    return `Waits for ${listed(parts)}`;
  },
  doing: 'Doing',
  made: 'Made',
  next: 'Next',
  on: (mac: string) => `on ${mac}`,
  team: (size: number, running: number) => `Team of ${size}, ${running} running`,
  teamIn: (lead: string) => `In ${lead}’s team`,
} as const;
