// What a move and a change of channel say of themselves (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts").
import type { FleetSession } from '@shared/teams/model';

export type Op = 'join' | 'leave';
export type Is = 'sending' | 'done' | 'passed' | 'refused' | 'unknown';
export interface Said { op: Op; name: string | null; is: Is; words: string; already?: boolean } // `name`: the channel's, null while it is not known here; `already`: it stood so before the press

const nameIs = (name: string | null): string => (name === null ? 'a channel' : `#${name}`);
const listed = (names: readonly (string | null)[]): string => {
  const all = names.map(nameIs);
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
};
const ending = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);
const PAST: Record<Op, string> = { join: 'joined', leave: 'left' };
const WISH: Record<Op, string> = { join: 'join', leave: 'leave' };
const ALREADY: Record<Op, string> = { join: 'was already in', leave: 'was not in' };
const DOING: Record<Op, string> = { join: 'Joining', leave: 'Leaving' };
const OPS: readonly Op[] = ['join', 'leave'];

/** Of the lines not known to be done, a sentence for each kind of end, sminos's words after it. */
function open(lines: readonly Said[]): string[] {
  const of = (is: Is, op: Op) => lines.filter((line) => line.is === is && line.op === op);
  const said = (some: readonly Said[]) => [...new Set(some.map(({ words }) => words).filter((words) => words !== ''))].map(ending).join(' ');
  return OPS.flatMap((op) => (['sending', 'passed', 'refused', 'unknown'] as const).flatMap((is) => {
    const some = of(is, op);
    if (some.length === 0) return [];
    const names = listed(some.map(({ name }) => name));
    switch (is) {
      case 'sending':
        return [`${DOING[op]} ${names}…`];
      case 'passed':
        return [`It has not ${PAST[op]} ${names} yet: ${said(some) || 'sminos has passed it on.'}`];
      case 'refused':
        return [`It did not ${WISH[op]} ${names}: ${said(some) || 'sminos refused.'}`];
      case 'unknown':
        return [`Whether it ${PAST[op]} ${names} is not known. ${said(some)}`.trimEnd()];
    }
  }));
}

export const ACTS = {
  inTeam: (lead: string) => `is in ${lead}’s team`,
  onItsOwn: (block: string) => `stands on its own in ${block}`,
  isBack: 'is back where it was',

  /** What became of a press: where the session stands, and of each channel what is known. */
  told(title: string, place: string | null, lines: readonly Said[], why: string | null): string {
    const done = OPS.flatMap((op) => {
      const names = (already: boolean) => lines.filter((line) => line.is === 'done' && line.op === op && (line.already === true) === already).map(({ name }) => name);
      const [now, before] = [names(false), place === null ? names(true) : []]; // a move says what it did
      return [...(now.length === 0 ? [] : [`${PAST[op]} ${listed(now)}`]), ...(before.length === 0 ? [] : [`${ALREADY[op]} ${listed(before)}`])];
    });
    const head = [place, ...done].filter((part) => part !== null).join(' and ');
    const rest = [...open(lines), ...(why === null ? [] : [why])];
    const first = head === '' ? (rest.length > 0 ? `${title}:` : title) : `${title} ${head}`;
    return rest.length === 0 ? first : [head === '' ? first : ending(first), ...rest].join(' ');
  },
  ended: (title: string, { op, name, is, words }: Said) =>
    is === 'done' ? `${title} ${PAST[op]} ${nameIs(name)}`
      : is === 'refused' ? `${title} did not ${WISH[op]} ${nameIs(name)}: ${ending(words || 'sminos refused')}`
        : `sminos has not said whether ${title} ${PAST[op]} ${nameIs(name)}.`,
  notTakenBack: (names: readonly (string | null)[]) => `${listed(names)} could not be taken back: it is not known to be done.`,

  // why a session's channels stay as they are
  stays: {
    'another-mac': 'It runs on another Mac, so its channels are not changed from here.',
    maws: 'MAWS runs this session, and those are in no channels.',
    'no-thread': 'It is no running thread of this Mac’s, so its channels stay as they are.',
  } satisfies Record<Exclude<FleetSession['joins'], 'yes'>, string>,
  unproved: 'What it is to sminos is not known here, so its channels stay as they are.',

  circle: (title: string, lead: string) => `${lead} works for ${title}, so ${title} cannot join its team.`,
  notKept: 'Where it stands could not be kept.',
  again: 'Try again',
  noAnswer: 'No answer came.',

  // the menu
  toTeam: 'Move to a team',
  toProject: 'Move to a project',
  outOfTeam: 'Take out of the team',
  completeTeam: 'Complete the whole team',
  channels: 'Channels',
} as const;
