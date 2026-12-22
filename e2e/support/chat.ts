// A session's own chat in front (session tabs, 2026-12-22): its sidebar row goes to its space, which comes up as it was
// left (Binding 5), so a space left on another of its tabs shows that tab until the chat's is pressed.
import type { Page } from '@playwright/test';
import { addressed } from './address';
import { mainTabById } from './shell';
import { sidebarRow } from './sidebar';

export async function showChat(page: Page, appSessionId: string): Promise<void> {
  await (await sidebarRow(page, { appSessionId })).click();
  await mainTabById(page, `session:${await addressed(page, appSessionId)}`).click();
}
