// V2's addresses under Fleet Web's origin (the Fleet View composite's V2; docs/doperpowers/plans/2026-12-04-fleet-view-
// fv1-fleet-web.md, M5), in the one module the page's router and the service worker both read. It imports nothing, so
// the worker's bundle stays its own files (src/sw/sw-imports.test.ts).
//
// A machine's ref, a task's id and a session's id are each one encoded path segment: an id may hold `/`, `@` and `:`.
// FV1's places claim Tasks and Questions; until the fleet claims `/` (FV4), `/` is Tasks. What no place claims yet (the
// fleet's channels, the messages, a live prompt's) is `elsewhere`, kept as it came.

export type Route =
  | { at: 'tasks'; machine: string | null }
  | { at: 'task'; machine: string; task: string }
  | { at: 'questions'; machine: string | null }
  | { at: 'sheet'; machine: string; id: string; question: string | null }
  | { at: 'elsewhere'; path: string };

const segment = (value: string) => encodeURIComponent(value);
const query = (name: string, value: string | null) => (value === null ? '' : `?${name}=${segment(value)}`);

/** The messages' list (FV4's place). */
export const MESSAGES_ADDRESS = '/messages';

/** A thread's messages on a machine (FV4's place). */
export function threadAddress(machine: string, session: string): string {
  return `/machines/${segment(machine)}/messages/${segment(session)}`;
}

export function addressOf(route: Route): string {
  switch (route.at) {
    case 'tasks':
      return `/tasks${query('machine', route.machine)}`;
    case 'task':
      return `/machines/${segment(route.machine)}/tasks/${segment(route.task)}`;
    case 'questions':
      return `/questions${query('machine', route.machine)}`;
    case 'sheet':
      return `/machines/${segment(route.machine)}/s/${segment(route.id)}${query('q', route.question)}`;
    case 'elsewhere':
      return route.path;
  }
}

/** Each segment of `pathname` decoded, or null where one is empty or not an encoding. */
function segments(pathname: string): string[] | null {
  const trimmed = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (trimmed === '/') return [];
  const parts = trimmed.slice(1).split('/');
  try {
    const decoded = parts.map((part) => decodeURIComponent(part));
    return decoded.some((part) => part === '') ? null : decoded;
  } catch {
    return null;
  }
}

/** A query field, or null where it is absent or empty. */
function field(search: string, name: string): string | null {
  return new URLSearchParams(search).get(name) || null;
}

export function parseRoute(pathname: string, search: string): Route {
  const parts = segments(pathname);
  const elsewhere: Route = { at: 'elsewhere', path: pathname };
  if (parts === null) return elsewhere;
  if (parts.length === 0) return { at: 'tasks', machine: null };
  if (parts.length === 1 && parts[0] === 'tasks') return { at: 'tasks', machine: field(search, 'machine') };
  if (parts.length === 1 && parts[0] === 'questions') return { at: 'questions', machine: field(search, 'machine') };
  if (parts.length === 4 && parts[0] === 'machines') {
    const [, machine, place, id] = parts;
    if (place === 'tasks') return { at: 'task', machine, task: id };
    if (place === 's') return { at: 'sheet', machine, id, question: field(search, 'q') };
  }
  return elsewhere;
}
