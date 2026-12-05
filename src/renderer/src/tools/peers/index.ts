// The Peers tool's public surface (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6, M2): the tool, registered
// beside the agent tools by App.tsx's block, and what M3 builds on.
import { registerPanelTool } from '../../panel/host';
import { peersTool } from './PeersTool';

export { peersTool, PeersHandle, PEERS_TOOL_ID, type PeersParams } from './PeersTool';
export { usePeers } from './store';

// The registration's disposer is dropped, as the agent tools' are: it closes the tool's tabs, which StrictMode's effect
// replay would do on every mount (ruling O2). A second call is taken as a replacement.
export function registerPeersTool(): void {
  registerPanelTool(peersTool);
}
