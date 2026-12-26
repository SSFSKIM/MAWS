// The waiting items as one list draws them while it is open: `stand` (./model.ts) over the window's store, told of what is
// in sight and of what is typed in, so that nothing moves under the person's eyes or hands.
import { createStore, type StoreApi } from 'zustand';
import { foldAt, stand, type Standing, type WaitingItem } from './model';
import { accessGone } from '../lane-b/access'; // RW4
import { useInboxWaiting } from './waiting';

/** What is drawn of the list, and how many tasks stand behind its last line (`foldAt`). */
export interface Drawn { items: readonly Standing[]; folded: number }
export interface StandingList extends StoreApi<Drawn> {
  /** Draws those too, for as long as the list stands. */
  unfold(): void;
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
  const seen = new Set<string>();
  let whole = false;
  // one that is not drawn has no place to keep, so it is laid anew each time
  const after = (before: readonly Standing[], typing: string | null): Drawn => {
    const open = before.filter(({ item }) => !('session' in item) || accessGone(item.session) === null); // RW4: nothing of it stays, in sight or not
    const list = stand(open, now(), { seen, typing });
    const at = whole ? list.length : foldAt(list, new Set(before.map(({ item }) => item.id)));
    return { items: list.slice(0, at), folded: list.length - at };
  };
  const store = createStore<Drawn>()(() => after([], null));
  return {
    ...store,
    unfold() {
      whole = true;
      store.setState(after(store.getState().items, null), true);
    },
    follow(root) {
      seen.clear();
      const watched = new Map<string, Element>();
      const change = () => {
        const { items: before, folded } = store.getState();
        const next = after(before, typedIn(root));
        const { items } = next;
        if (next.folded !== folded || items.length !== before.length || items.some(({ item, settled }, i) => item !== before[i]!.item || settled !== before[i]!.settled)) store.setState(next, true);
      };
      const sight = new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = target.getAttribute('data-inbox-item')!;
          if (watched.get(id) !== target) continue;
          if (isIntersecting) seen.add(id);
          else seen.delete(id);
        }
        if (store.getState().items.some(({ item, settled }) => settled && !seen.has(item.id))) change();
      }, { root });
      const watch = () => {
        // An incarnation has its own row. Don't keep a removed card (and its text) for the life of the list.
        for (const [id, element] of watched) {
          if (root.contains(element)) continue;
          sight.unobserve(element);
          watched.delete(id);
          seen.delete(id);
        }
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
