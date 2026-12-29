// What ends when a chat that hasn't started is discarded, beside its text (RW9 F2): one place that says it, in the one
// question Discard asks. A tool that runs something of the person's in the chat's folder answers here (a terminal still
// running on the other machine is RW9 F5's), and Discard then doesn't ask about those tabs apart.
import type { AppSessionId } from '@shared/graph/ids';

export interface PlaceEnd {
  /** A whole sentence: "npm run dev is still running in a terminal on studio, and stops." */
  words: string;
  /** The tabs it is about: said here, so not asked about again by their tool. */
  tabs: readonly string[];
  /** Ends it, once the person said yes and before the tabs go; false: it could not be ended, and the chat stays. */
  end(): Promise<boolean>;
}
export type PlaceEnds = (chat: AppSessionId) => readonly PlaceEnd[];

const sources = new Set<PlaceEnds>();
export function registerPlaceEnds(source: PlaceEnds): () => void {
  sources.add(source);
  return () => void sources.delete(source);
}
export const placeEnds = (chat: AppSessionId): PlaceEnd[] => [...sources].flatMap((source) => source(chat));
