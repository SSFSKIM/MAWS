// What a row says of its session's owners (P5 O8 M5, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The
// label"; Q2): nothing for your own alone, "you" first, two shown and "+N" past them, former members by that name.
import { describe, expect, it } from 'vitest';
import type { OrgMember } from '@shared/ipc/schema/org';
import { ownerIdsOf, ownersLabel } from './owners';

const ME = 'me';
const members = new Map<string, OrgMember>(
  [
    { id: ME, email: 'sam@example.com', name: 'Sam' },
    { id: 'ana', email: 'ana.lopez@example.com', name: 'Ana' },
    { id: 'ben', email: 'ben@example.com', name: 'Ben' },
    { id: 'cy', email: 'cy@example.com', name: 'Cy' },
    { id: 'dee', email: 'dee@example.com', name: 'Dee' },
    { id: 'eve', email: 'eve@example.com', name: 'Eve' },
    { id: 'gone', email: null, name: 'former member' },
  ].map((m) => [m.id, m]),
);

describe('ownersLabel', () => {
  it('shows two and counts the rest', () => {
    expect(ownersLabel(['ana', 'ben', 'cy', 'dee', 'eve'], ME, members)).toBe('Ana, Ben +3');
    expect(ownersLabel(['ana', 'ben', ME], ME, members)).toBe('you, Ana +1');
  });
});

// P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §J): a peer message's owners are the names its
// sminos frame wrote, an email or a member id; the label reads them by the same rule, a name it can't place as written.
describe('ownerIdsOf', () => {
  it('reads an email a member holds as that member, and leaves any other name as written', () => {
    expect(ownerIdsOf(['ana.lopez@example.com', 'ben', 'zed@example.com', 'Sam@Example.com'], members)).toEqual(['ana', 'ben', 'zed@example.com', ME]);
  });
});
