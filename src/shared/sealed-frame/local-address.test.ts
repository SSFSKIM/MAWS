// Which addresses are local (the Task Board's B7, §33; J6's first condition): the one table both callers' tests read,
// each range at its edges, and the forms an address can be written in judged as what they name.
import { describe, expect, it } from 'vitest';
import { isLocalAddress, LOCAL_ADDRESS_CASES } from './local-address';

describe('isLocalAddress', () => {
  it.each(LOCAL_ADDRESS_CASES.map(([address, local]): [string, boolean] => [address, local]))('%s is local: %s', (address, local) => {
    expect(isLocalAddress(address)).toBe(local);
  });

  it('judges a URL object as its text', () => {
    for (const [address, local] of LOCAL_ADDRESS_CASES.filter(([address]) => URL.canParse(address))) expect(isLocalAddress(new URL(address)), address).toBe(local);
  });

  it('covers each range the condition names, on both sides of its edges', () => {
    const covered = (address: string) => LOCAL_ADDRESS_CASES.find(([written]) => written === address)?.[1];
    expect([covered('http://172.15.255.255/'), covered('http://172.16.0.0/'), covered('http://172.31.255.255/'), covered('http://172.32.0.0/')]).toEqual([false, true, true, false]);
    expect([covered('http://100.63.255.255/'), covered('http://100.64.0.0/'), covered('http://100.127.255.255/'), covered('http://100.128.0.0/')]).toEqual([false, true, true, false]);
    expect([covered('http://[::ffff:127.0.0.1]/'), covered('http://LOCALHOST./'), covered('http://a.b.localhost:3000/')]).toEqual([true, true, true]);
    expect([covered('https://example.com/'), covered('https://8.8.8.8/')]).toEqual([false, false]);
  });

  it('judges the name as written, never what it resolves to', () => {
    expect(isLocalAddress('https://rebound.example/')).toBe(false); // a name that a resolver could answer with 127.0.0.1
  });
});
