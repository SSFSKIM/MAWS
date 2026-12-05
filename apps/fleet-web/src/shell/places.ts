// The shell's places (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): one list, which the shell
// draws in its sidebar and its foot bar, routes an address to the place that claims it, and derives the push
// subscription's kinds from. The shell knows nothing of tasks or questions; FV4 adds the fleet and Messages, and FV5 the
// prompts, as further entries. M7 gives the two entries the Task Board's and the sheet's own views.
import type { ComponentType } from 'react';
import type { Route } from '../addresses';
import { QuestionsView, TasksView } from './views';

/** `address`: the place's own list, where its link in the sidebar and the foot bar goes. */
export type Place = { id: string; title: string; address: string; pushKinds: readonly string[]; claims(route: Route): boolean; View: ComponentType<{ route: Route }> };

export const PLACES: Place[] = [
  { id: 'tasks', title: 'Tasks', address: '/tasks', pushKinds: ['task'], claims: (route) => route.at === 'tasks' || route.at === 'task', View: TasksView },
  { id: 'questions', title: 'Questions', address: '/questions', pushKinds: ['question'], claims: (route) => route.at === 'questions' || route.at === 'sheet', View: QuestionsView },
];

/** The shell's own breakpoint, measured on the window (ux-wave's answer 10): wide from here, one pane at a time below. */
export const SHELL_WIDE_PX = 900;

/** A Mac is drawn as asleep once the hub last heard it longer ago than this: a Mac lists every few minutes. */
export const ASLEEP_MS = 10 * 60_000;

/** The kinds a subscription may list: those the places name. */
export const PLACE_KINDS: readonly string[] = [...new Set(PLACES.flatMap((place) => place.pushKinds))];

/** The place that claims `route`, or null for an address no place claims. */
export function placeOf(route: Route): Place | null {
  return PLACES.find((place) => place.claims(route)) ?? null;
}

/** Inside a record (a task's card, a session's sheet), where the top bar's way back serves and the foot bar hides. */
export function inRecord(route: Route): boolean {
  return route.at === 'task' || route.at === 'sheet';
}

/** A place's list, where a record's way back goes. */
export function listOf(route: Route): Route {
  if (route.at === 'task') return { at: 'tasks', machine: null };
  if (route.at === 'sheet') return { at: 'questions', machine: null };
  return route;
}
