// What keeps the endpoint acceptance command (P5 O10 M11) from doing to production what it does to staging: production
// asked for by name twice (deploy/endpoint-acceptance.ts), and there only the clauses it lists (deploy/endpoint-items.ts).
import { expect, it } from 'vitest';
import { mode } from '../../deploy/endpoint-acceptance.ts';
import { productionAdmit } from '../../deploy/endpoint-items.ts';
import { ItemReport } from '../../deploy/endpoint-verdicts.ts';
import { PRODUCTION_HOST, STAGING_HOST } from '../../deploy/config.ts';

const staging = { worker: 'desk-hub-staging', host: STAGING_HOST };
const production = { worker: 'desk-hub', host: PRODUCTION_HOST };

it('runs production only when asked by name twice, with production’s own config', () => {
  const both = { production: true, 'confirm-production': PRODUCTION_HOST };
  const refused = { refused: expect.any(String) };
  expect(mode(both, production)).toEqual({ mode: 'production' });
  for (const values of [{ production: true }, { 'confirm-production': PRODUCTION_HOST }, { production: true, 'confirm-production': 'desk-hub.example.workers.dev' }]) {
    expect(mode(values, production), JSON.stringify(values)).toEqual(refused);
  }
  // The device keys do not stand in for the flags, and the flags do not lead a staging config to production.
  expect(mode({ 'device-keys': '/k.json' }, production)).toEqual(refused);
  expect(mode(both, staging)).toEqual(refused);
});

it('runs in production only the clauses it lists, a hub write only when allowed, and never a hub deploy or an org-state change', async () => {
  const report = new ItemReport(['2', '3', '5'], () => {});
  const ran: string[] = [];
  const run = (name: string) => async () => (ran.push(name), 'ran');
  report.admit = productionAdmit(false);
  await report.check('3', 'an action resent under a used nonce is refused `replayed`', run('caps'));
  await report.check('3', 'a device a new org state removes is refused at once', run('revoked'));
  await report.check('2', 'a hub deploy, then the forced cut: the relayed channel resumes by replay', run('deploy'));
  await report.check('5', 'a device’s words arrive verified and are delivered into the session', run('words'));
  await report.check('3', 'a clause nobody listed', run('unlisted'));
  expect(ran).toEqual(['caps']);
  report.admit = productionAdmit(true);
  await report.check('5', 'a device’s words arrive verified and are delivered into the session', run('words'));
  expect(ran).toEqual(['caps', 'words']);
});
