// Where the page is (§P; T20): the path alone. `/` is the overview, `/s/<session>` that session's sheet, the session
// decoded once and passed on as it came (C3's service is the boundary that holds it to the engine's id form). No query
// parameter and no fragment does anything, so a link another site makes to the page can open a sheet and nothing more.
// The Task Board (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P2) is `/tasks`, and `/tasks/<id>` the
// board with that task chosen, the id decoded once and passed on as it came (the board's routes hold it to a task's id
// form). An address opens a place and writes nothing.
export type Place = { at: 'overview' } | { at: 'sheet'; session: string } | { at: 'board'; task: string | null } | { at: 'messages'; project: string | null };

const BOARD = '/tasks';
const MESSAGES = '/messages'; // docs/doperpowers/specs/2026-12-24-messages-page-design.md: `/messages/<sminos's project id>`

// A segment decoded once; a malformed escape names what it names, and the server answers it
const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export function placeOf(pathname: string): Place {
  if (pathname === BOARD || pathname === `${BOARD}/`) return { at: 'board', task: null }; // `/tasks/` names no task: the board
  if (pathname.startsWith(`${BOARD}/`)) return { at: 'board', task: decoded(pathname.slice(BOARD.length + 1)) };
  if (pathname === MESSAGES || pathname === `${MESSAGES}/`) return { at: 'messages', project: null };
  if (pathname.startsWith(`${MESSAGES}/`)) return { at: 'messages', project: decoded(pathname.slice(MESSAGES.length + 1)) };
  if (!pathname.startsWith('/s/')) return { at: 'overview' };
  return { at: 'sheet', session: decoded(pathname.slice('/s/'.length)) };
}

export function pathOf(place: Place): string {
  switch (place.at) {
    case 'overview':
      return '/';
    case 'sheet':
      return `/s/${encodeURIComponent(place.session)}`;
    case 'board':
      return place.task === null ? BOARD : `${BOARD}/${encodeURIComponent(place.task)}`;
    case 'messages':
      return place.project === null ? MESSAGES : `${MESSAGES}/${encodeURIComponent(place.project)}`;
  }
}
