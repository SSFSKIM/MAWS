// The agent tools' public surface (C8b execution document, Repository map): what App.tsx's C8b block and the `#panel`
// harness import: the three tools (E7: and the Tasks panel), registered here, and the transcript hand-offs.
import { registerPanelTool } from '../../panel/host';
import { backgroundTool } from './background/BackgroundTool';
import { logTool } from './log/LogTool';
import { subagentsTool } from './subagents/SubagentsTool';
import { tasksTool } from './tasks/TasksTool'; // E7

export { agentTranscriptActions, openFullLog, openSubagent } from './actions';
export { backgroundTool, type BackgroundParams } from './background/BackgroundTool';
export { BackgroundSummary } from './background/BackgroundSummary';
export { logTool, openLog, type LogParams } from './log/LogTool';
export { subagentsTool, type SubagentsParams } from './subagents/SubagentsTool';
export { SubagentsSummary } from './subagents/SubagentsSummary';
export { tasksTool, type TasksParams } from './tasks/TasksTool'; // E7
export { useTaskGraph } from './store';
export { useRelays } from './relay-store';

// The registrations' disposers are dropped: a registration's disposer closes the tool's tabs, which StrictMode's effect
// replay would do on every mount (ruling O2). A second call re-registers the same declarations, which the host takes as
// a replacement.
export function registerAgentTools(): void {
  registerPanelTool(subagentsTool);
  registerPanelTool(backgroundTool);
  registerPanelTool(logTool);
  registerPanelTool(tasksTool); // E7: the Tasks panel, `show_pane 'tasks'`'s tool
}
