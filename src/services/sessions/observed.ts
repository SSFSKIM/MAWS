// X17's main read (P2-A execution document §5.5): `session.observedFacts`, beside `session.digests`, relays the engine
// host's `engine.observedFacts` (the host writes and recovers the facts file; main never reads it), and adds what the
// session's transcript says of itself (transcript-facts.ts): a terminal's turns reach no journal of MAWS's. Each fact is
// the later of the two, the host's on a tie. A host that cannot answer gives its part as unknown, logged: its banner
// already says the host is down. Asked for a session some surface shows, never for a list; main keeps no copy.
import { emptyObservedFacts, mergeObservedFacts, type ObservedFactsAnswer } from '@shared/engine/observed-facts';
import type { AppSessionId } from '@shared/graph/ids';
import type { HostDispatch } from '@shared/host/host-supervisor';
import type { ServicesBus } from '@shared/spine/bus';
import type { ContextWindow } from '../../engine-host/context-window';
import { hostCall } from './context';
import { observedOf, TranscriptFactsReader } from './transcript-facts';

export interface TranscriptSource {
  pathOf(appSessionId: AppSessionId): Promise<string | null>;
  windowOf(appSessionId: AppSessionId, model: string): Promise<ContextWindow | null>; // where a context of `model` ends there, by the machine's settings
  cost(appSessionId: AppSessionId, totalUsd: number): void; // the facts' wire shape holds no cost: the session's digest does
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function observedFactsOf(dispatch: HostDispatch, appSessionId: AppSessionId, log: (line: string) => void, transcript?: TranscriptSource & { reader: TranscriptFactsReader }): Promise<ObservedFactsAnswer | null> {
  const [host, said] = await Promise.all([
    hostCall(dispatch, 'engine.observedFacts', { appSessionId }).catch((error: unknown) => {
      log(`observed facts of ${appSessionId} not read: ${messageOf(error)}`);
      return null;
    }),
    transcript && transcriptFactsOf(transcript, appSessionId).catch((error: unknown) => {
      log(`the transcript of ${appSessionId} not read for its facts: ${messageOf(error)}`);
      return null;
    }),
  ]);
  if (!said) return host;
  const own = host ?? { ...emptyObservedFacts(appSessionId, new Date().toISOString(), 'journal'), complete: true };
  const merged = mergeObservedFacts({ ...emptyObservedFacts(appSessionId, own.writtenAt, own.source), ...said.facts }, own);
  // compacted after the host's last sample: that figure is of a conversation that is gone
  const gone = said.compactedAt !== null && merged.contextUsage !== null && Date.parse(merged.contextUsage.at) <= Date.parse(said.compactedAt);
  return { ...merged, ...(gone && { contextUsage: null }), complete: own.complete };
}

async function transcriptFactsOf(source: TranscriptSource & { reader: TranscriptFactsReader }, appSessionId: AppSessionId) {
  const path = await source.pathOf(appSessionId);
  const facts = path === null ? null : await source.reader.read(path);
  if (facts === null) return null;
  if (facts.costUsd !== null) source.cost(appSessionId, facts.costUsd);
  const { context } = facts;
  const window = context === null || context.value.tokens === null ? null : await source.windowOf(appSessionId, context.value.model);
  return { facts: observedOf(facts, window), compactedAt: context !== null && context.value.tokens === null ? context.at : null };
}

export function registerObservedFacts(dispatch: HostDispatch, { register }: Pick<ServicesBus, 'register'>, transcript?: TranscriptSource, log: (line: string) => void = (line) => console.warn(`[sessions] ${line}`)): void {
  const source = transcript && { ...transcript, reader: new TranscriptFactsReader() };
  register('session.observedFacts', ({ appSessionId }) => observedFactsOf(dispatch, appSessionId as AppSessionId, log, source));
}
