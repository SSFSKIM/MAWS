// A channel tab's title (P5 O8 M7a, "Where it opens"): "<project> · channel", the project being the org project its
// sminos id names in the sidebar's index; "Channel" while no project names it (a restored tab before the projects load).
import { ipc } from '../ipc/client';
import { selectOrgIndex } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { CHANNEL } from './copy';
import { channelProjectName } from './project';
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

export function useChannelTitle(project: string | null): string {
  const name = useWhileShown(sessionsStore, (s) => (project === null ? null : channelProjectName(selectOrgIndex(s, ipc.localMachine), project)));
  return CHANNEL.title(name);
}
