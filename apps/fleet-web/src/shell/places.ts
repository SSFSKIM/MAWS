// The shell's places (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; docs/doperpowers/specs/
// 2026-12-27-hosted-messages-design.md, section 6): one list, which the shell draws in its top bar or its foot bar,
// routes an address to the place that claims it, and derives the push subscription's kinds from. Messages is where the
// site opens; Tasks and Questions are the Task Board's and the sheet's own components (M7b), listed only where some Mac
// syncs their kind. Each draws a Mac behind by H7's one rule (`copyBehind`), so the shell holds none of its own.
import { STORE_KINDS } from 'org-protocol';
import type { ComponentType } from 'react';
import type { ListedProject } from '../../../../src/renderer/src/messages/MessagesView';
import { MESSAGES } from '../../../../src/renderer/src/messages/words';
import { addressOf, type Route } from '../addresses';
import { MessagesPlace } from '../places/messages/MessagesPlace';
import { HOSTED } from '../places/messages/words';
import { QuestionsPlace } from '../places/questions/QuestionsPlace';
import { TasksPlace } from '../places/tasks/TasksPlace';

/** Below a place's root, what the bar's trail says: its way back (`back`, named `backTitle`) and where the page is
 * (`here`: a name, the Mac a record is of, or a sheet, by its session). The foot bar hides there and the trail's way back serves. */
export type RecordContext = { back: string; backTitle: string; here: { name: string } | { machine: string } | { machine: string; sheet: string } };

/** What a trail reads beside the route: the Mac the board was last filtered to, and the projects' names. */
export type Kept = { taskFilter: string | null; projects: readonly ListedProject[] | null };

/** The places' numbers (R36): unread messages, open questions, blocking tasks. */
export type Counts = { messages: number; questions: number; tasks: number };

/**
 * `address`: the place's own list, where its link in the shell's list goes. `kind`: the one that some Mac
 * syncs where the place is listed; null: always. `record`: for a route the place claims, its trail, or null at its root.
 * `beside`: where the window is wide its list stands beside what it opened, so the bar needs no way back there.
 * `count`: its number, none at zero (R36). The shell asks the place and knows no route's shape.
 */
export type Place = {
  id: string;
  title: string;
  address: string;
  kind: string | null;
  beside: boolean;
  pushKinds: readonly string[];
  claims(route: Route): boolean;
  record(route: Route, kept: Kept): RecordContext | null;
  count(counts: Counts): number;
  View: ComponentType<{ route: Route }>;
};

export const PLACES: Place[] = [
  {
    id: 'messages',
    title: 'Messages',
    address: '/',
    kind: null,
    beside: true,
    pushKinds: [],
    claims: (route) => route.at === 'messages',
    record: (route, { projects }) => {
      if (route.at !== 'messages' || route.project === null) return null;
      const project = projects?.find(({ id }) => id === route.project);
      return { back: '/messages', backTitle: HOSTED.back, here: { name: project === undefined ? '' : (project.name ?? MESSAGES.noProject) } };
    },
    count: (counts) => counts.messages,
    View: MessagesPlace,
  },
  {
    id: 'questions',
    title: 'Questions',
    address: '/questions',
    kind: STORE_KINDS.question,
    beside: false,
    pushKinds: [STORE_KINDS.question],
    claims: (route) => route.at === 'questions' || route.at === 'sheet',
    record: (route) => (route.at === 'sheet' ? { back: '/questions', backTitle: 'Questions', here: { machine: route.machine, sheet: route.id } } : null),
    count: (counts) => counts.questions,
    View: QuestionsPlace,
  },
  {
    id: 'tasks',
    title: 'Tasks',
    address: '/tasks',
    kind: STORE_KINDS.task,
    beside: true,
    pushKinds: [STORE_KINDS.task],
    claims: (route) => route.at === 'tasks' || route.at === 'task',
    record: (route, { taskFilter }) => (route.at === 'task' ? { back: addressOf({ at: 'tasks', machine: taskFilter }), backTitle: 'Tasks', here: { machine: route.machine } } : null),
    count: (counts) => counts.tasks,
    View: TasksPlace,
  },
];

/** The kinds a subscription may list: those the places name. */
export const PLACE_KINDS: readonly string[] = [...new Set(PLACES.flatMap((place) => place.pushKinds))];

/** The place that claims `route`: every address opens one. */
export const placeOf = (route: Route): Place => PLACES.find((place) => place.claims(route))!;
