// What still runs on another machine for a chat that hasn't started (RW9 F2): one place that says it, for the one question
// Discard asks and for the rule that lets an empty chat go by itself. A tool that runs something of the person's in the
// chat's folder answers here (RW9 F5's terminals, `../terminal/before-chat.ts`); it ends it itself as the chat's intent goes.
import type { AppSessionId } from '@shared/graph/ids';

export interface StillRunning {
  /** `program`: what runs, where its machine could name it. */
  running: readonly { program: string | null; machine: string }[];
  /** The machines that can’t be asked now, by name: what may still run there ends when each is back. */
  unreached: readonly string[];
}
export interface PlaceWork {
  /** Whether the chat has any there, running or not: known here, without asking the machine. */
  holds(chat: AppSessionId): boolean;
  /** Its tabs beside the chat, which Discard's question speaks for: their tool isn't asked about them apart. */
  tabs(chat: AppSessionId): readonly string[];
  running(chat: AppSessionId): Promise<StillRunning>;
}

const sources = new Set<PlaceWork>();
export function registerPlaceWork(source: PlaceWork): () => void {
  sources.add(source);
  return () => void sources.delete(source);
}
export const holdsWork = (chat: AppSessionId): boolean => [...sources].some((source) => source.holds(chat));
export const workTabs = (chat: AppSessionId): ReadonlySet<string> => new Set([...sources].flatMap((source) => source.tabs(chat)));
export async function runningThere(chat: AppSessionId): Promise<StillRunning> {
  const all = await Promise.all([...sources].filter((source) => source.holds(chat)).map((source) => source.running(chat)));
  return { running: all.flatMap(({ running }) => running), unreached: [...new Set(all.flatMap(({ unreached }) => unreached))] };
}
