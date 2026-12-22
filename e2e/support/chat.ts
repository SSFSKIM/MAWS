// A session's own chat in front (session tabs, 2026-12-22): its sidebar row goes to its space, which comes up as it was
// left (Binding 5), so a space left on another of its tabs shows that tab until the chat's is pressed.
import type { Page } from '@playwright/test';
import { addressed } from './address';
import { mainTabById, mainTabs } from './shell';
import { sidebarRow } from './sidebar';

export async function showChat(page: Page, appSessionId: string): Promise<void> {
  await (await sidebarRow(page, { appSessionId })).click();
  await mainTabById(page, `session:${await addressed(page, appSessionId)}`).click();
}

/**
 * Whether the build under test keeps one strip of tabs for everything (master's arm, before session tabs: its row is named
 * "Open tabs"). There a session kept open is a tab of that strip; here it has a space of its own, and the ones shown last
 * are what counts as open (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Bindings 5 and 9).
 */
export const oneStrip = async (page: Page): Promise<boolean> => (await mainTabs(page).getByRole('tablist', { name: 'Open tabs', exact: true }).count()) > 0;
