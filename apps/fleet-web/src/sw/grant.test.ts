// The grant's rules (src/sw/grant.ts): content only for the subscription held now and the grant written for it; the
// grant read after the subscription; a grant written only under the epoch it began in. Its IndexedDB store is read and
// written by a browser in e2e/push.spec.ts.
import { describe, expect, it } from 'vitest';
import { authorizedNow, isGranted, memoryGrants, parseGrant } from './grant';

const A = { endpoint: 'https://push.test/a', owner: 'org-1/member-a' };

describe('isGranted', () => {
  it('grants only the endpoint the grant names, and nothing with no grant or no subscription', () => {
    expect(isGranted(A, A.endpoint)).toBe(true);
    expect(isGranted(A, 'https://push.test/b')).toBe(false);
    expect(isGranted(null, A.endpoint)).toBe(false);
    expect(isGranted(A, null)).toBe(false);
  });
});

describe('parseGrant', () => {
  it('reads anything that is not a grant as none', () => {
    expect(parseGrant(A)).toEqual(A);
    for (const bad of [undefined, null, 'x', { endpoint: '' , owner: 'o' }, { endpoint: 'e' }, { endpoint: 1, owner: 'o' }]) expect(parseGrant(bad)).toBeNull();
  });
});

describe('authorizedNow', () => {
  it('reads the grant only once the subscription has answered, so a retirement while it is read is seen', async () => {
    const grants = memoryGrants();
    await grants.write(A, 0);
    let answer!: (s: { endpoint: string }) => void;
    const deciding = authorizedNow(() => new Promise((resolve) => (answer = resolve)), grants);
    await grants.revoke();
    answer({ endpoint: A.endpoint });
    expect(await deciding).toBe(false);
  });

  it('is false for no subscription, a grant of another endpoint, a deleted store and any failure', async () => {
    const grants = memoryGrants();
    await grants.write(A, 0);
    expect(await authorizedNow(async () => ({ endpoint: A.endpoint }), grants)).toBe(true);
    expect(await authorizedNow(async () => null, grants)).toBe(false);
    expect(await authorizedNow(async () => ({ endpoint: 'https://push.test/b' }), grants)).toBe(false);
    expect(await authorizedNow(() => Promise.reject(new Error('no worker')), grants)).toBe(false);
    expect(await authorizedNow(async () => ({ endpoint: A.endpoint }), { read: () => Promise.reject(new Error('IndexedDB refused')) })).toBe(false);
    grants.clear();
    expect(await authorizedNow(async () => ({ endpoint: A.endpoint }), grants)).toBe(false);
  });
});

describe('a grant', () => {
  it('is written only under the epoch its registration began in', async () => {
    const grants = memoryGrants();
    const began = await grants.epoch();
    await grants.revoke();
    expect(await grants.write(A, began)).toBe(false);
    expect(await grants.read()).toBeNull();
    expect(await grants.write(A, await grants.epoch())).toBe(true);
    expect(await grants.read()).toEqual(A);
  });
});
