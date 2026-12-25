// The waiting items as one list draws them while it is open: `stand` (./model.ts) over the window's store, told of what is
// in sight and of what is typed in, so that nothing moves under the person's eyes or hands.
import { createStore, type StoreApi } from 'zustand';
import { stand, type Standing, type WaitingItem } from './model';
import { useInboxWaiting } from './waiting';

export interface StandingList extends Pick<StoreApi<readonly Standing[]>, 'getState' | 'subscribe'> {
  /** Follows the store and what is in sight of `root`, until the returned function is called. */
  follow(root: HTMLElement): () => void;
}

const typedIn = (root: HTMLElement): string | null => {
  const active = document.activeElement;
  const typing = active instanceof HTMLElement && root.contains(active) && (active.matches('textarea, input') || active.isContentEditable);
  return typing ? (active.closest('[data-inbox-item]')?.getAttribute('data-inbox-item') ?? null) : null;
};

export function standingList(wanted: (item: WaitingItem) => boolean): StandingList {
  const now = () => useInboxWaiting.getState().items.filter(wanted);
  const store = createStore<readonly Standing[]>()(() => stand([], now(), { seen: new Set(), typing: null }));
  return {
    getState: store.getState,
    subscribe: store.subscribe,
    follow(root) {
      const seen = new Set<string>();
      const watched = new Map<string, Element>();
      const change = () => {
        const before = store.getState();
        const next = stand(before, now(), { seen, typing: typedIn(root) });
        if (next.length !== before.length || next.some(({ item, settled }, i) => item !== before[i]!.item || settled !== before[i]!.settled)) store.setState(next, true);
      };
      const sight = new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = target.getAttribute('data-inbox-item')!;
          if (isIntersecting) seen.add(id);
          else seen.delete(id);
        }
        if (store.getState().some(({ item, settled }) => settled && !seen.has(item.id))) change();
      }, { root });
      const watch = () => {
        for (const element of root.querySelectorAll('[data-inbox-item]')) {
          const id = element.getAttribute('data-inbox-item')!;
          if (watched.get(id) === element) continue;
          const was = watched.get(id);
          if (was !== undefined) sight.unobserve(was);
          watched.set(id, element);
          sight.observe(element);
        }
      };
      watch();
      change();
      const offs = [useInboxWaiting.subscribe(change), store.subscribe(() => requestAnimationFrame(watch))];
      return () => {
        for (const off of offs) off();
        sight.disconnect();
      };
    },
  };
}
