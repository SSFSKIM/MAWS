// The grant's rules (src/sw/grant.ts): content only for the subscription held now and the grant written for it; the
// grant read after the subscription. Its IndexedDB store is read by a browser in e2e/push.spec.ts.
import { describe, expect, it } from 'vitest';
import { authorizedNow, memoryGrants } from './grant';

const A = { endpoint: 'https://push.test/a', owner: 'org-1/member-a' };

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
