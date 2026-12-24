// P3-H: the connector grant's portable shapes (docs/doperpowers/plans/2026-10-12-p3-co-work.md, P3 Decision Log 80; the
// P3 interface ledger's X23 grant rows).
import { describe, expect, it } from 'vitest';
import { ConnectorToolRefSchema, connectorToolKey, sameConnectorTool } from './connectors';

describe('the connector grant shapes (X23, P3-H)', () => {
  it('refuses an empty, overlong or control-character name, and any extra field', () => {
    for (const bad of [
      { server: '', tool: 'rows' },
      { server: 'fixture', tool: '' },
      { server: 'x'.repeat(257), tool: 'rows' },
      { server: 'fixture', tool: 't'.repeat(257) },
      { server: 'fix\nture', tool: 'rows' },
      { server: 'fixture', tool: 'ro\u0000ws' },
      { server: 'fixture', tool: 'rows', args: {} },
    ]) {
      expect(ConnectorToolRefSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('compares and keys tools exactly by both names, so no two tools share a key', () => {
    expect(sameConnectorTool({ server: 'a', tool: 'b' }, { server: 'a', tool: 'b' })).toBe(true);
    expect(sameConnectorTool({ server: 'a', tool: 'b' }, { server: 'A', tool: 'b' })).toBe(false);
    expect(connectorToolKey({ server: 'a', tool: 'b' })).toBe(connectorToolKey({ server: 'a', tool: 'b' }));
    // a name holding the other's separator cannot collide
    expect(connectorToolKey({ server: 'a:b', tool: 'c' })).not.toBe(connectorToolKey({ server: 'a', tool: 'b:c' }));
    expect(connectorToolKey({ server: 'a__b', tool: 'c' })).not.toBe(connectorToolKey({ server: 'a', tool: 'b__c' }));
  });
});
