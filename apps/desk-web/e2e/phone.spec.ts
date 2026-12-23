// In a phone's viewport against the DX3 double: a notification's tap that reaches a window before its sign-in is known.
// A push drawn and its landing on the cards are e2e-hub/cards.spec.ts's; installing to an iPhone's home screen,
// Access, the passkey, and a real push service are the owner's walk (the DC5 plan's M4).
import type { Page } from '@playwright/test';
import type { HubDouble } from '../test/double/hub-double';
import { expect, seedKey, test } from './fixtures';
import { PROJECT, S, stageProject } from './scene';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

const center = (page: Page) => page.getByRole('region', { name: 'Channel' });
const QUESTIONS = [{ question: 'Which column do we keep?', header: 'Column', options: [{ label: 'user_id', description: 'what the API reads' }, { label: 'owner_id', description: 'the new name' }], multiSelect: false }];
const raiseQuestion = (hub: HubDouble, request: string) => hub.raise(PROJECT, 'mini', { request, session: S.asks, tool: 'AskUserQuestion', input: { questions: QUESTIONS } });

test('a tap reaches a window still waiting on its sign-in, and lands on the card once the desk is drawn', async ({ page, hub }) => {
  await stageProject(hub);
  await seedKey(page, hub);
  let signIn!: () => void;
  const signedIn = new Promise<void>((resolve) => (signIn = resolve));
  await page.route('**/api/me', async (route) => (await signedIn, route.continue()));
  await page.goto(hub.url); // the document is loaded: a message no listener takes is dropped from here on
  await raiseQuestion(hub, 'toolu_q3');
  await page.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'desk-open', url } })), `/p/${PROJECT}/s/${S.asks}?request=toolu_q3`);
  signIn();
  await expect(center(page).locator('[data-landed]')).toContainText('Which column do we keep?');
  await expect(page).toHaveURL(new RegExp(`/p/${PROJECT}/s/${S.asks}$`));
});
