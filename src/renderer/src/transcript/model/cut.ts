// A launch as its opening carries it (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): the older events
// *light*, their long texts cut to a head (`@shared/graph/light-event`). The state holds them like any other, since what
// it works out about the present does not change with a cut text, and says here which of them are cut. Two sorts:
//  - *unread*: its content is on its way. Nothing is drawn from it: the rows begin after the last one (derive.ts), and
//    what is before it is the source's older pages (source/launch.ts).
//  - a *head*: a call or a result too large for a page. Its cell is drawn, says how large it is, and fetches the rest
//    once it is opened. One *left out* is a head with nothing to fetch: what a call was given and gave was not kept in
//    the copy the row is drawn from (../../lane-b/saved-copy.ts), and the row says so.
// A light *witness* (RW10 G13: of a launch held from a place on, one before it) is neither: no row waits for it, and who
// needs all of what it says asks for it by itself.
// `replaceEvents` (reduce.ts) puts the whole event in a light one's place.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import { isLight, isUndrawn, unmarked, type LightEvent, type OpeningEvent } from '@shared/graph/light-event';

export interface CutEvents {
  unread: ReadonlySet<EventId>;
  heads: ReadonlySet<EventId>;
  witnesses: ReadonlySet<EventId>;
}

type Head = LightEvent & { head: true };

/** The light event as a head: all that a page brings of it. */
export const asHead = (event: LightEvent): Head => ({ ...event, head: true });
export const isHead = (event: OpeningEvent): event is Head => 'head' in event;
type LeftOut = Head & { leftOut: true };
/** A call or a result of which a saved copy holds that it was, and not what was in it. */
export const asLeftOut = (event: SessionEvent): LeftOut => ({ ...event, light: [], head: true, leftOut: true });
export const isLeftOut = (event: SessionEvent): boolean => 'leftOut' in event;
/** The result, as it stands in for one, of a call that ran as its copy was made: what became of it isn't known, and its row says no more. `use` carries the id and the time it takes. */
export const asRanThen = (use: Extract<SessionEvent, { kind: 'tool.use' }>): LeftOut & { ranThen: true } => {
  const { id, sessionId, at, seq, agentId, parentToolUseId, toolUseId, messageUuid } = use;
  const result: SessionEvent = { id, sessionId, at, seq, agentId, parentToolUseId, kind: 'tool.result', toolUseId, content: '', isError: false, structured: null, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid };
  return Object.assign(asLeftOut(result), { ranThen: true as const });
};
/** The same of a call a far window holds no result of (RW10 P5): what it was given is there, and that it runs is not for history to say. */
export const asNotFinished = (use: Extract<SessionEvent, { kind: 'tool.use' }>): Head & { ranThen: true } => {
  const result: Partial<LeftOut> & Head & { ranThen: true } = asRanThen({ ...use, id: `${use.id}:then` as EventId });
  delete result.leftOut;
  return result;
};
/** The same of the result of a call that started an agent and did not wait for it. */
export const asRunsOn = (event: SessionEvent): LeftOut & { ranThen: true } => Object.assign(asLeftOut(event), { ranThen: true as const });
export const isRanThen = (event: SessionEvent): boolean => 'ranThen' in event;
/** Whether the event waits for its content; one that lacks only lists no view draws is as good as whole. */
export const isUnread = (event: OpeningEvent): boolean => isLight(event) && !isHead(event) && !isUndrawn(event);

type Short = SessionEvent & { short: true };
/** An event too large for any read, as far as it came: its text says where it was cut, an image that lacks its end is said in words, and it is waited for no more. */
export function asShort(event: LightEvent): Short {
  const as = { ...structuredClone(unmarked(event)), short: true } as Short;
  for (const [at, length] of event.light) {
    const path = at.split('.');
    const reach = (steps: readonly string[]) => steps.reduce<unknown>((value, step) => (value as Record<string, unknown> | undefined)?.[step], as) as Record<string, unknown> | undefined;
    const source = path.lastIndexOf('source');
    if (source > 1) {
      const blocks = reach(path.slice(0, source - 1));
      if (blocks !== undefined) blocks[path[source - 1]!] = { type: 'text', text: '(A picture or a file, too large to show)' };
      continue;
    }
    const key = path.pop()!;
    const holder = reach(path);
    const text = holder?.[key];
    if (typeof text === 'string') holder![key] = `${text}\n\n… ${(length - text.length).toLocaleString('en-US')} more characters, too large to show`;
  }
  return as;
}
/** Whether the event never came whole: a person's message that did not cannot be edited, which would send it again as it stands. */
export const isShort = (event: SessionEvent): boolean => 'short' in event;

/** How long the texts cut in the event were, in UTF-16 units. */
export const cutLength = (event: OpeningEvent): number => (isLight(event) ? event.light.reduce((sum, [, length]) => sum + length, 0) : 0);

/** How much there is of a head, to say: a result's output stands in it twice, as its text and in its structured form, and is one. */
export function headLength(event: OpeningEvent): number {
  const fields = new Map<string, number>();
  if (isLight(event)) for (const [at, length] of event.light) fields.set(at.split('.')[0]!, (fields.get(at.split('.')[0]!) ?? 0) + length);
  return Math.max(0, ...fields.values());
}

/** The state's cut events with those `added` told apart in it; the same object when none is cut. `isWitness`: of the launch before the place it is held from. */
export function withCut(cut: CutEvents | null, added: readonly SessionEvent[], isWitness: (event: SessionEvent) => boolean): CutEvents | null {
  const of = { unread: [] as EventId[], heads: [] as EventId[], witnesses: [] as EventId[] };
  for (const event of added) if (isUnread(event) || isHead(event)) of[isWitness(event) ? 'witnesses' : isHead(event) ? 'heads' : 'unread'].push(event.id);
  if (of.unread.length + of.heads.length + of.witnesses.length === 0) return cut;
  return { unread: new Set([...(cut?.unread ?? []), ...of.unread]), heads: new Set([...(cut?.heads ?? []), ...of.heads]), witnesses: new Set([...(cut?.witnesses ?? []), ...of.witnesses]) };
}
