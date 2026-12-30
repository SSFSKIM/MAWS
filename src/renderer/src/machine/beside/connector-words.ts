// The words of a connector's change on another machine (RW10 G11, P3); ./change-words.ts has the plugins' and asks here.
import { sameServer, type ConnectorDo } from '@shared/customized/act-connectors';
import type { Beside } from '@shared/customized/beside';
import type { Changing, Do, Listed, Option } from '@shared/customized/list';

type Row = Beside['connectors']['rows'][number];
export const isConnector = (act: Do): act is ConnectorDo => act.startsWith('connector-');
export const CONNECTOR_ACTS: Record<ConnectorDo, string> = { 'connector-add': 'Add…', 'connector-put': 'Use this Mac’s…', 'connector-set': 'Its values…', 'connector-signin': 'Sign in…', 'connector-remove': 'Remove…' };
export const CONNECTOR_DONE: Record<ConnectorDo, string> = { 'connector-add': 'added', 'connector-put': 'replaced', 'connector-set': 'set up', 'connector-signin': 'signed in', 'connector-remove': 'removed' };

const remote = (side: Row['there']): boolean => side !== null && (side.transport === 'http' || side.transport === 'sse');
/** What a row offers, the likeliest first. Those of MAWS's own chats are changed in its settings. */
export function connectorActs({ of, here, there, address, names }: Row): ConnectorDo[] {
  if (of !== 'claude') return [];
  if (there === null) return ['connector-add'];
  return [...(here === null ? [] : address ? ['connector-put' as const] : names.length > 0 ? ['connector-set' as const] : []), ...(remote(there) ? ['connector-signin' as const] : []), 'connector-remove'];
}
export const connectorToList = ({ of, is, here, address, names }: Row): boolean => of === 'claude' && here !== null && (is === 'absent' || (is === 'different' && (address || names.length > 0)));
/** Whether it may still want a sign-in: nothing says so but that it leads to a server and has no header of its own. */
export const mayWantSignIn = ({ there, sets }: Row): boolean => remote(there) && sets.length === 0;

export function connectorAsked(act: ConnectorDo, name: string, machine: string): { title: string; act: string; lead: string | null; danger: boolean } {
  const anew = `It is taken away on ${machine} and added anew. If it was signed in there, it has to be signed in again.`;
  switch (act) {
    case 'connector-add': return { title: `Add ${name} to ${machine}`, act: `Add to ${machine}`, lead: null, danger: false };
    case 'connector-put': return { title: `Use this Mac’s ${name} on ${machine}`, act: 'Use this Mac’s', lead: anew, danger: false };
    case 'connector-set': return { title: `The values of ${name} on ${machine}`, act: `Set on ${machine}`, lead: anew, danger: false };
    case 'connector-signin': return { title: `Sign in to ${name} on ${machine}`, act: 'Open the page', lead: `Its page opens in this Mac’s browser. The sign-in is kept on ${machine} alone.`, danger: false };
    case 'connector-remove': return { title: `Remove ${name} from ${machine}`, act: `Remove from ${machine}`, lead: `Its sign-in on ${machine} goes with it. This Mac’s stays.`, danger: true };
  }
}

export function connectorLine(thing: Listed & { do: ConnectorDo }, machine: string): { words: string; runs: string | null } {
  if (thing.no !== null) return { words: thing.do === 'connector-remove' || thing.do === 'connector-signin' ? `Claude Code takes no command for one of this name. Change it on ${machine} itself` : `It has something set that can’t be given to another machine. Add it on ${machine} itself`, runs: null };
  const { from, starts, lacks } = thing;
  const said: string[] = [];
  switch (thing.do) {
    case 'connector-add': said.push(starts === null ? `Connector at ${from ?? 'an address'}` : 'Connector'); break;
    case 'connector-put': said.push(starts === null ? `${from ?? 'This Mac’s address'} in place of the address there` : 'This Mac’s command in place of the one there'); break;
    case 'connector-set': said.push('It leads to the same place, and what it is given there is otherwise'); break;
    case 'connector-signin': case 'connector-remove': said.push(from === null ? 'Connector' : `Connector at ${from}`); break;
  }
  if (thing.group === 'otherwise' && from !== null) said.push(`It is added anew there, so if it was signed in on ${machine}, it has to be signed in again`);
  if (lacks !== null) said.push(`${machine} has no ${lacks}, so it can’t start there yet`);
  return { words: `${said.join('. ')}${starts === null ? '' : '.'}`, runs: starts };
}

/** Beside a header, a variable, an address or a command that goes only as this Mac's by its own tick, or as it is typed. */
/** `typed`: the address that was typed in place of this Mac's, and may lead elsewhere (`from`), where what is set there for this one doesn't stay. */
export const connectorOption = ({ kept, required }: Option, machine: string, typed?: string, from: string | null = null): string =>
  required ? 'It may hold a key, and the connector can’t go without it' : kept === true && (typed === undefined || sameServer(typed, { host: from })) ? `Else the one on ${machine} stays` : 'It may be a key. Left out, it stays to be filled in';

/** While a sign-in waits for its page. */
export const VISIT: Record<NonNullable<Changing['visit']>, { words: (machine: string) => string; act: string | null }> = {
  open: { words: () => 'Its page is open in your browser', act: 'Open it again' },
  ready: { words: () => 'Its page waits to be opened', act: 'Open the page' },
  port: { words: () => 'Another program on this Mac listens where the page comes back to. Quit it, then open the page', act: 'Open the page' },
  back: { words: (machine) => `You agreed. ${machine} finishes it`, act: null },
};
