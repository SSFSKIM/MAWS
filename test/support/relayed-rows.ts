// The rows the to-human plugin keeps in the main transcript of a terminal session (to-human 0.16.2, message.tsx), in the
// shape the engine writes them (spikes/protocol-probe/findings-tohuman-relayed-row.txt). Every text is invented.
interface Kept { agentId: string; text: string; uuid: string; timestamp?: string; parentUuid?: string | null }

const kept = (name: string, header: string, data: Record<string, unknown>, { text, uuid, timestamp = '2026-09-01T01:00:00.000Z', parentUuid = null }: Kept) => ({
  parentUuid, isSidechain: false, type: 'system', subtype: 'informational', content: `${header}\n\n${text}`, isMeta: false, timestamp, uuid, level: 'info',
  pluginRow: { plugin: 'to-human', name, data }, userType: 'external', entrypoint: 'cli', cwd: '/w', sessionId: 's', version: '2.1.358',
});

/** A subagent's message to the person. */
export const relayedRow = (row: Kept & { from: string }) => kept('to-human.relayed', `From subagent "${row.from}":`, { from: row.from, agentId: row.agentId }, row);
/** The person's reply to one. */
export const replyRow = (row: Kept & { to: string }) => kept('to-human.reply', `You replied to subagent "${row.to}":`, { to: row.to, agentId: row.agentId }, row);
