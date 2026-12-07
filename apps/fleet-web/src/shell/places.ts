// The shell's places (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): one list, which the shell
// draws in its sidebar and its foot bar, routes an address to the place that claims it, and derives the push
// subscription's kinds from. The shell knows nothing of tasks or questions; FV4 adds the fleet and Messages, and FV5 the
// prompts, as further entries. The two entries' views are the Task Board's and the sheet's own components (M7b), which
// draw a Mac behind by H7's one rule (`copyBehind`), so the shell holds none of its own.
import type { ComponentType } from 'react';
import { addressOf, type Route } from '../addresses';
import { QuestionsPlace } from '../places/questions/QuestionsPlace';
import type { PlacesState } from '../places/state';
import { TasksPlace } from '../places/tasks/TasksPlace';

/** Inside a record of a place (a task's card, a session's sheet): the address its way back goes to, and the Mac the
 * record is of, which the bar names. */
export type RecordContext = { back: string; machine: string };

/**
 * `address`: the place's own list, where its link in the sidebar and the foot bar goes. `record`: for a route the place
 * claims, its record context, or null on the place's list, read with what the places keep for the session (a task's way
 * back goes to the list as it was filtered). The shell asks the place and knows no route's shape: inside a record the
 * top bar's way back serves and the foot bar hides.
 */
export type Place = {
  id: string;
  title: string;
  address: string;
  pushKinds: readonly string[];
  claims(route: Route): boolean;
  record(route: Route, kept: Pick<PlacesState, 'taskFilter'>): RecordContext | null;
  View: ComponentType<{ route: Route }>;
};

export const PLACES: Place[] = [
  {
    id: 'tasks',
    title: 'Tasks',
    address: '/tasks',
    pushKinds: ['task'],
    claims: (route) => route.at === 'tasks' || route.at === 'task',
    record: (route, kept) => (route.at === 'task' ? { back: addressOf({ at: 'tasks', machine: kept.taskFilter() }), machine: route.machine } : null),
    View: TasksPlace,
  },
  {
    id: 'questions',
    title: 'Questions',
    address: '/questions',
    pushKinds: ['question'],
    claims: (route) => route.at === 'questions' || route.at === 'sheet',
    record: (route) => (route.at === 'sheet' ? { back: '/questions', machine: route.machine } : null),
    View: QuestionsPlace,
  },
];

/** The shell's own breakpoint, measured on the window (ux-wave's answer 10): wide from here, one pane at a time below. */
export const SHELL_WIDE_PX = 900;

/** The kinds a subscription may list: those the places name. */
export const PLACE_KINDS: readonly string[] = [...new Set(PLACES.flatMap((place) => place.pushKinds))];

/** The place that claims `route`, or null for an address no place claims. */
export function placeOf(route: Route): Place | null {
  return PLACES.find((place) => place.claims(route)) ?? null;
}
