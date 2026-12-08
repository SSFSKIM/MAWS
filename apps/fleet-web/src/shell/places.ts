// The shell's places (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; FV4's G2 to G4: docs/doperpowers/
// specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md): one list, which the shell draws in its sidebar and its foot
// bar in R35's order (Channels, Questions, Tasks, Messages), routes an address to the place that claims it, and derives
// the push subscription's kinds from. Tasks and Questions are the Task Board's and the sheet's own components (M7b),
// Channels and Messages Fleet View's package (FV4); each draws a Mac behind by H7's one rule (`copyBehind`), so the
// shell holds none of its own.
import type { ComponentType } from 'react';
import { addressOf, parseRoute, type Route } from '../addresses';
import { FleetPlace } from '../places/fleet/FleetPlace';
import { MessagesPlace } from '../places/messages/MessagesPlace';
import { QuestionsPlace } from '../places/questions/QuestionsPlace';
import { TasksPlace } from '../places/tasks/TasksPlace';
import type { CameFrom } from './router';

export { SHELL_WIDE_PX } from './wide';

/**
 * Below a place's root, what the bar's trail says: its way back (`back`, named `backTitle`) and where the page is
 * (`here`: a name, or the Mac a record is of). `foot`: the foot bar stays, on a page that is a list (a channel's,
 * Unchanneled); inside a record it hides and the trail's way back serves.
 */
export type RecordContext = { back: string; backTitle: string; here: { name: string } | { machine: string }; foot: boolean };

/** What a place reads beside the route: the board's last filter, where the entry was reached from (FV4's G3), and the
 * names the fleet's copy gives a channel and a conversation. */
export type Kept = {
  taskFilter: string | null;
  from: CameFrom | null;
  channelName(id: string): string | null;
  conversationName(machine: string, session: string): string | null;
};

/** The places' numbers (R36): open questions, blocking tasks, unread conversations. */
export type Counts = { questions: number; tasks: number; messages: number };

/**
 * `address`: the place's own list, where its link in the sidebar and the foot bar goes. `record`: for a route the place
 * claims, its trail, or null at its root. `count`: its number, none at zero (R36). The shell asks the place and knows no
 * route's shape.
 */
export type Place = {
  id: string;
  title: string;
  address: string;
  pushKinds: readonly string[];
  claims(route: Route): boolean;
  record(route: Route, kept: Kept): RecordContext | null;
  count(counts: Counts): number;
  View: ComponentType<{ route: Route }>;
};

const CHANNELS = 'Channels';

export const PLACES: Place[] = [
  {
    id: 'fleet',
    title: CHANNELS,
    address: '/',
    pushKinds: [],
    claims: (route) => route.at === 'fleet' || route.at === 'channel' || route.at === 'unchanneled' || route.at === 'find',
    record: (route, kept) => {
      if (route.at === 'channel') return { back: '/', backTitle: CHANNELS, here: { name: kept.channelName(route.id) ?? route.id }, foot: true };
      if (route.at === 'unchanneled') return { back: '/', backTitle: CHANNELS, here: { name: 'Unchanneled' }, foot: true };
      if (route.at === 'find') {
        const channel = route.channel === null ? null : kept.channelName(route.channel);
        const back = kept.from ?? (route.channel === null ? null : { address: addressOf({ at: 'channel', id: route.channel }), label: channel ?? CHANNELS });
        return { back: back?.address ?? '/', backTitle: back?.label ?? CHANNELS, here: { name: route.channel === null ? 'Find a session' : 'Add a thread' }, foot: false };
      }
      return null;
    },
    count: () => 0,
    View: FleetPlace,
  },
  {
    id: 'questions',
    title: 'Questions',
    address: '/questions',
    pushKinds: ['question'],
    claims: (route) => route.at === 'questions' || route.at === 'sheet',
    record: (route, kept) => (route.at === 'sheet' ? { back: kept.from?.address ?? '/questions', backTitle: kept.from?.label ?? 'Questions', here: { machine: route.machine }, foot: false } : null),
    count: (counts) => counts.questions,
    View: QuestionsPlace,
  },
  {
    id: 'tasks',
    title: 'Tasks',
    address: '/tasks',
    pushKinds: ['task'],
    claims: (route) => route.at === 'tasks' || route.at === 'task',
    record: (route, kept) =>
      route.at === 'task' ? { back: kept.from?.address ?? addressOf({ at: 'tasks', machine: kept.taskFilter }), backTitle: kept.from?.label ?? 'Tasks', here: { machine: route.machine }, foot: false } : null,
    count: (counts) => counts.tasks,
    View: TasksPlace,
  },
  {
    id: 'messages',
    title: 'Messages',
    address: '/messages',
    pushKinds: ['message'],
    claims: (route) => route.at === 'messages' || route.at === 'conversation',
    record: (route, kept) =>
      route.at === 'conversation'
        ? { back: kept.from?.address ?? '/messages', backTitle: kept.from?.label ?? 'Messages', here: { name: kept.conversationName(route.machine, route.session) ?? 'Conversation' }, foot: false }
        : null,
    count: (counts) => counts.messages,
    View: MessagesPlace,
  },
];

/** Which of the sidebar's channels a route is at: a channel's id, `unchanneled`, or null for none; undefined at the
 * fleet's root, which is the first channel's page where the screen is wide. */
export function channelAt(route: Route): string | null | undefined {
  if (route.at === 'channel') return route.id;
  if (route.at === 'unchanneled') return 'unchanneled';
  return route.at === 'fleet' ? undefined : null;
}

/** The kinds a subscription may list: those the places name. */
export const PLACE_KINDS: readonly string[] = [...new Set(PLACES.flatMap((place) => place.pushKinds))];

/** The place that claims `route`, or null for an address no place claims. */
export function placeOf(route: Route): Place | null {
  return PLACES.find((place) => place.claims(route)) ?? null;
}

/** What the way back to `address` is called: a channel's name as this copy holds it, else the place's own. */
export function backLabelOf(address: string, channelName: (id: string) => string | null): string {
  const at = address.indexOf('?');
  const route = at === -1 ? parseRoute(address, '') : parseRoute(address.slice(0, at), address.slice(at));
  if (route.at === 'channel') return channelName(route.id) ?? 'Channel';
  if (route.at === 'unchanneled') return 'Unchanneled';
  return placeOf(route)?.title ?? 'Back';
}
