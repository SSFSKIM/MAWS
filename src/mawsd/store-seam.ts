// The hosted store's seam (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1): `EndpointExtras.store`
// made from the daemon's kinds. A kind is made with what it may use of the daemon: the spine loaded for its reads as an
// event (`spine.ensure('event')`, which wakes no engine host) and the spine as it is loaded now. With no kind, there is
// nothing to hand the endpoint, and its store engine does not exist.
//
// Types alone from the endpoint module: the module, `ws` and org-protocol are a chunk an unenrolled daemon never loads
// (endpoint-seam.ts's header), so nothing here imports them at run time.
import type { StoreKind } from '../endpoint/index';
import type { SpineRoot } from '../services/spine-root';
import type { LazySpine } from './spine-seam';

/** What a kind is given of the daemon. */
export type StoreKindDeps = {
  /** The spine, loaded for a read as an event (no engine host woken); rejects while it cannot be loaded. */
  load(): Promise<SpineRoot>;
  /** The spine as it is loaded now; null while it is not. */
  root(): SpineRoot | null;
  log(line: string): void;
};
export type StoreKindMaker = (deps: StoreKindDeps) => StoreKind;

/** The endpoint's store extras from `makers`; none where no kind is made. */
export function storeExtras(spine: Pick<LazySpine, 'ensure' | 'root'>, makers: readonly StoreKindMaker[], log: (line: string) => void): { store?: { kinds: StoreKind[] } } {
  if (makers.length === 0) return {};
  const deps: StoreKindDeps = { load: () => spine.ensure('event'), root: () => spine.root(), log };
  return { store: { kinds: makers.map((make) => make(deps)) } };
}
