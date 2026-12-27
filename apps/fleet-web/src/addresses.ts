// V2's addresses under Fleet Web's origin (the Fleet View composite's V2; docs/doperpowers/plans/2026-12-04-fleet-view-
// fv1-fleet-web.md, M5; docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 6), in the one module the
// page's router and the service worker both read. It imports nothing, so the worker's bundle stays its own files
// (sw-bundle.config.ts).
//
// A machine's ref, a task's id, a session's id and a project's are each one encoded path segment: an id may hold `/`,
// `@` and `:`. An address no place claims is the messages' list, so one kept from before (a channel's, a conversation's)
// still opens the page.

export type Route =
  | { at: 'messages'; project: string | null }
  | { at: 'tasks'; machine: string | null }
  | { at: 'task'; machine: string; task: string }
  | { at: 'questions'; machine: string | null }
  | { at: 'sheet'; machine: string; id: string; question: string | null };

const segment = (value: string) => encodeURIComponent(value);
const query = (name: string, value: string | null) => (value === null ? '' : `?${name}=${segment(value)}`);

export function addressOf(route: Route): string {
  switch (route.at) {
    case 'messages':
      return route.project === null ? '/messages' : `/messages/${segment(route.project)}`;
    case 'tasks':
      return `/tasks${query('machine', route.machine)}`;
    case 'task':
      return `/machines/${segment(route.machine)}/tasks/${segment(route.task)}`;
    case 'questions':
      return `/questions${query('machine', route.machine)}`;
    case 'sheet':
      return `/machines/${segment(route.machine)}/s/${segment(route.id)}${query('q', route.question)}`;
  }
}

/** Each segment of `pathname` decoded; none where one is empty or not an encoding. */
function segments(pathname: string): string[] {
  try {
    const decoded = pathname.replace(/\/$/, '').split('/').slice(1).map(decodeURIComponent);
    return decoded.includes('') ? [] : decoded;
  } catch {
    return [];
  }
}

/** A query field, or null where it is absent or empty. */
const field = (search: string, name: string): string | null => new URLSearchParams(search).get(name) || null;

export function parseRoute(pathname: string, search: string): Route {
  const parts = segments(pathname);
  const [first, machine, place, id] = parts;
  if (parts.length === 1 && first === 'tasks') return { at: 'tasks', machine: field(search, 'machine') };
  if (parts.length === 1 && first === 'questions') return { at: 'questions', machine: field(search, 'machine') };
  if (parts.length === 2 && first === 'messages') return { at: 'messages', project: machine! };
  if (parts.length === 4 && first === 'machines') {
    if (place === 'tasks') return { at: 'task', machine: machine!, task: id! };
    if (place === 's') return { at: 'sheet', machine: machine!, id: id!, question: field(search, 'q') };
  }
  return { at: 'messages', project: null };
}
