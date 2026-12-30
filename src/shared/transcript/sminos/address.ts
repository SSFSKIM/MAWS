// An address as MessageAgent takes it, read from its spelling alone (doperpowers sminos: `parseSpecialDestination`,
// `parseSubagentAddress`, TAG_RE). A name that happens to look like an id is read as the id. Pure.

export interface Address {
  written: string;
  kind: 'session' | 'agent' | 'broadcast';
  project: string | null; // the qualifier as written: a project's name or id, or a channel's name
  name: string | null; // a broadcast's scope word too: `all`, `here`, `org`, or `log` (older plugins' note into a log)
  id: string | null; // uuid or short hex id
  agent: string | null; // a subagent's id
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SESSION_ID = new RegExp(`^(?:[0-9a-f]{8}|${UUID})$`, 'i');
const SESSION_AGENT = new RegExp(`^(${UUID})\\.([A-Za-z0-9_-]{1,64})$`, 'i');
const PINNED = /^(.+)#([0-9a-f]{1,8})$/;
const LOCAL_REF = / \[[a-z0-9]+\]$/i; // the engine's own pin after a local name
const AGENT_ID = /^(?:a(?=[0-9a-f]*\d)[0-9a-f]{6,}|[0-9a-f]{15,})$/;

export function parseAddress(written: string): Address {
  const text = written.trim();
  const address: Address = { written, kind: 'session', project: null, name: null, id: null, agent: null };
  if (!text.startsWith('@')) {
    const local = text.replace(LOCAL_REF, '');
    return AGENT_ID.test(local) ? { ...address, kind: 'agent', agent: local } : { ...address, kind: 'agent', name: local || null };
  }
  const quoted = text.includes('"');
  const path = text.slice(1).replaceAll('"', '');
  const slash = path.lastIndexOf('/');
  const project = slash > 0 ? path.slice(0, slash) : null;
  const tail = path.slice(slash + 1);
  const word = tail.toLowerCase();
  if (!quoted && (word === 'all' || word === 'log' || (project === null && (word === 'here' || word === 'org')))) {
    return { ...address, kind: 'broadcast', project, name: word };
  }
  const agent = SESSION_AGENT.exec(tail);
  if (agent) return { ...address, kind: 'agent', project, id: agent[1]!, agent: agent[2]! };
  if (SESSION_ID.test(tail)) return { ...address, project, id: tail };
  const pinned = PINNED.exec(tail);
  return pinned ? { ...address, project, name: pinned[1]!, id: pinned[2]! } : { ...address, project, name: tail || null };
}

/** An address as a person says it. */
export function nameOf(address: Address, given: string | null = null): string {
  if (address.kind === 'broadcast') {
    if (address.name === 'here') return 'everyone on this machine';
    if (address.name === 'org') return 'everyone';
    if (address.name === 'log') return 'the log';
    return address.project === null ? 'everyone in this project' : `everyone in ${address.project}`;
  }
  if (address.kind === 'agent' && address.id !== null) return `an agent of ${address.id.slice(0, 8)}`;
  if (address.kind === 'agent' && (address.name === 'main' || address.name === 'parent')) return 'its parent';
  return given ?? address.name ?? address.id?.slice(0, 8) ?? address.agent ?? address.written;
}

/** The tool that sends to an address: a session sminos listed is named by one of its own (`@planner`), which only its MessageAgent reaches. */
export const sendingTool = (address: string): 'MessageAgent' | 'SendMessage' => (address.startsWith('@') ? 'MessageAgent' : 'SendMessage');
