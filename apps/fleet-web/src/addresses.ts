// V2's addresses under Fleet Web's origin (the Fleet View composite's V2; docs/doperpowers/plans/2026-12-04-fleet-view-
// fv1-fleet-web.md, M5), in the one module the page's router and the service worker both read. It imports nothing, so
// the worker's bundle stays its own files (sw-bundle.config.ts).
//
// A machine's ref, a task's id and a session's id are each one encoded path segment: an id may hold `/`, `@` and `:`.
// FV1's places claim Tasks and Questions; FV4's the fleet (`/`, a channel, Unchanneled, the picker) and Messages, and
// cut Tasks, Questions and Messages to a channel's present members with `?channel=` (FV4's G2). What no place claims yet
// (a live prompt's) is `elsewhere`, kept as it came.

export type Route =
  | { at: 'fleet' }
  | { at: 'channel'; id: string }
  | { at: 'unchanneled' }
  | { at: 'find'; channel: string | null }
  | { at: 'messages'; channel: string | null }
  | { at: 'conversation'; machine: string; session: string }
  | { at: 'tasks'; machine: string | null; channel?: string | null }
  | { at: 'task'; machine: string; task: string }
  | { at: 'questions'; machine: string | null; channel?: string | null }
  | { at: 'sheet'; machine: string; id: string; question: string | null }
  | { at: 'elsewhere'; path: string };

const segment = (value: string) => encodeURIComponent(value);
/** A query of the fields that are not null, in the order given. */
const query = (...fields: Array<[string, string | null | undefined]>) => {
  const given = fields.filter((f): f is [string, string] => typeof f[1] === 'string');
  return given.length === 0 ? '' : `?${given.map(([name, value]) => `${name}=${segment(value)}`).join('&')}`;
};

/** The messages' list (FV4's place). */
export const MESSAGES_ADDRESS = '/messages';

/** A thread's messages on a machine (FV4's place). */
export function threadAddress(machine: string, session: string): string {
  return `/machines/${segment(machine)}/messages/${segment(session)}`;
}

export function addressOf(route: Route): string {
  switch (route.at) {
    case 'fleet':
      return '/';
    case 'channel':
      return `/channels/${segment(route.id)}`;
    case 'unchanneled':
      return '/unchanneled';
    case 'find':
      return `/find${query(['channel', route.channel])}`;
    case 'messages':
      return `${MESSAGES_ADDRESS}${query(['channel', route.channel])}`;
    case 'conversation':
      return threadAddress(route.machine, route.session);
    case 'tasks':
      return `/tasks${query(['machine', route.machine], ['channel', route.channel])}`;
    case 'task':
      return `/machines/${segment(route.machine)}/tasks/${segment(route.task)}`;
    case 'questions':
      return `/questions${query(['machine', route.machine], ['channel', route.channel])}`;
    case 'sheet':
      return `/machines/${segment(route.machine)}/s/${segment(route.id)}${query(['q', route.question])}`;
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
  if (parts.length === 0) return { at: 'fleet' };
  const channel = field(search, 'channel');
  const cut = channel === null ? {} : { channel };
  if (parts.length === 1 && parts[0] === 'tasks') return { at: 'tasks', machine: field(search, 'machine'), ...cut };
  if (parts.length === 1 && parts[0] === 'questions') return { at: 'questions', machine: field(search, 'machine'), ...cut };
  if (parts.length === 1 && parts[0] === 'messages') return { at: 'messages', channel };
  if (parts.length === 1 && parts[0] === 'unchanneled') return { at: 'unchanneled' };
  if (parts.length === 1 && parts[0] === 'find') return { at: 'find', channel };
  if (parts.length === 2 && parts[0] === 'channels') return { at: 'channel', id: parts[1]! };
  if (parts.length === 4 && parts[0] === 'machines') {
    const [, machine, place, id] = parts;
    if (place === 'tasks') return { at: 'task', machine, task: id };
    if (place === 's') return { at: 'sheet', machine, id, question: field(search, 'q') };
    if (place === 'messages') return { at: 'conversation', machine, session: id };
  }
  return elsewhere;
}
