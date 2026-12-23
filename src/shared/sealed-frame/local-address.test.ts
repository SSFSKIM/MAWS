// Which addresses are local (the Task Board's B7, §33; J6's first condition): the one table both callers' tests read,
// each range at its edges, and the forms an address can be written in judged as what they name.
import { describe, expect, it } from 'vitest';
import { isLocalAddress, LOCAL_ADDRESS_CASES } from './local-address';

describe('isLocalAddress', () => {
  it.each(LOCAL_ADDRESS_CASES.map(([address, local]): [string, boolean] => [address, local]))('%s is local: %s', (address, local) => {
    expect(isLocalAddress(address)).toBe(local);
  });
});
