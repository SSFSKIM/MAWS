import { describe, expect, it } from 'vitest';
import { createKeyed } from './keyed';

describe('createKeyed', () => {
  it('a write to one key runs only that key’s subscribers and every all-key subscriber, told the key', () => {
    const store = createKeyed<string, number>();
    const heard: string[] = [];
    store.subscribe('a', () => heard.push('a'));
    store.subscribe('b', () => heard.push('b'));
    store.subscribeAll((key) => heard.push(`all ${key}`));
    store.set('a', 1);
    expect(heard).toEqual(['a', 'all a']);
    expect(store.get('a')).toBe(1);
    expect(store.get('b')).toBeUndefined();
  });

  it('a delete notifies the key, and a delete of an absent key notifies nobody', () => {
    const store = createKeyed<string, number>();
    store.set('a', 1);
    let heard = 0;
    store.subscribe('a', () => (heard += 1));
    store.subscribeAll(() => (heard += 10));
    store.delete('a');
    expect(store.get('a')).toBeUndefined();
    expect(heard).toBe(11);
    store.delete('a');
    expect(heard).toBe(11);
  });

  // A holder whose readers also read state kept beside the value (the transcript store's attachments) announces a
  // change of that state by setting the value again.
  it('setting the value a key already holds notifies its subscribers', () => {
    const store = createKeyed<string, object>();
    const value = {};
    store.set('a', value);
    let heard = 0;
    store.subscribe('a', () => (heard += 1));
    store.set('a', value);
    expect(heard).toBe(1);
  });

  it('an unsubscribed listener hears nothing more, and a listener that unsubscribes another mid-notice does not skip it this time', () => {
    const store = createKeyed<string, number>();
    const heard: string[] = [];
    let offSecond = () => {};
    const offFirst = store.subscribe('a', () => {
      heard.push('first');
      offSecond();
    });
    offSecond = store.subscribe('a', () => heard.push('second'));
    store.set('a', 1);
    expect(heard).toEqual(['first', 'second']);
    store.set('a', 2);
    expect(heard).toEqual(['first', 'second', 'first']);
    offFirst();
    store.set('a', 3);
    expect(heard).toEqual(['first', 'second', 'first']);
  });

  it('lists its keys in the order they were first set, and a deleted key leaves the list', () => {
    const store = createKeyed<string, number>();
    store.set('b', 1);
    store.set('a', 2);
    store.set('b', 3);
    store.delete('a');
    store.set('c', 4);
    expect([...store.keys()]).toEqual(['b', 'c']);
  });
});
