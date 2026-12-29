// The words every relay the window asks of a parent ends its instruction with, before the person's text (the agents
// tool's relay, src/renderer/src/tools/agents/model/relay.ts, `relayText`, both of its forms). One copy, shared with the
// reader of the person's own text (UX wave U6e, src/shared/files/named.ts), which claims a text that holds it anywhere:
// a relay is MAWS's instruction around the person's words, sent as the person's message. Pure.
export const RELAY_CONTINUE = 'then continue what you were doing: ';
/** What each of its forms begins with. */
export const RELAY_OPENINGS = ['Relay to agent ', 'Send a message to ', 'Reply to the cross-session message from '] as const;
