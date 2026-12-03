// A store of values by key that notifies by key (perf-under-load M4, board 951; the spec's Interfaces §F): a write to one
// key runs that key's subscribers and the all-key ones, and no subscriber of another key. A zustand store notifies every
// subscriber of every write, so a selector over one session's transcript ran on every batch of every session; held
// here, a batch runs its own session's readers alone. Claude Desktop keeps one store per session for the same end.
//
// `set` notifies whether or not the value changed: a holder whose readers also read state kept beside the value (the
// transcript store's attachments) announces a change of it by setting the value again. A notice reaches the listeners
// subscribed when it began, as an emitter delivers.

export interface Keyed<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): void;
  delete(key: K): void;
  subscribe(key: K, listener: () => void): () => void;
  subscribeAll(listener: (key: K) => void): () => void; // told which key was written
  keys(): IterableIterator<K>; // in the order each key was first set since it was last deleted
}

export function createKeyed<K, V>(): Keyed<K, V> {
  const values = new Map<K, V>();
  const byKey = new Map<K, Set<() => void>>();
  const all = new Set<(key: K) => void>();
  const notify = (key: K) => {
    const own = byKey.get(key);
    if (own) for (const listener of [...own]) listener();
    for (const listener of [...all]) listener(key);
  };
  return {
    get: (key) => values.get(key),
    set(key, value) {
      values.set(key, value);
      notify(key);
    },
    delete(key) {
      if (values.delete(key)) notify(key);
    },
    subscribe(key, listener) {
      let own = byKey.get(key);
      if (!own) byKey.set(key, (own = new Set()));
      own.add(listener);
      return () => {
        if (!own.delete(listener) || own.size > 0) return;
        if (byKey.get(key) === own) byKey.delete(key); // no set kept for a key nobody listens to
      };
    },
    subscribeAll(listener) {
      all.add(listener);
      return () => void all.delete(listener);
    },
    keys: () => values.keys(),
  };
}
