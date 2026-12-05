// A stored file at its worst, for shell.spec.ts: JavaScript, served as JavaScript at a store path. The real hub serves a
// JavaScript-typed file as a download; the browser hub (hub.ts) answers this one path in its place, behind the real
// site Worker, so the page's policy alone stands between it and running. Import-free: the spec and hub.ts both read it.

export const STORED = `/api/store/machines/mini/bytes/${'a'.repeat(64)}?kind=task&record=t-1`;
export const STORED_TYPE = 'text/javascript; charset=utf-8';
/** Inert, and says where it ran: the page's flag, a worker's message, a shared worker's port. */
export const STORED_JS = `self.__storedRan = true;
if (typeof window === 'undefined') {
  if ('onconnect' in self) self.onconnect = (event) => event.ports[0].postMessage('ran');
  else if (!('registration' in self)) self.postMessage('ran');
}
`;
