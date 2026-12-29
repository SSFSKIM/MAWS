// E4a: the commands the browser's own surfaces send main (E4a execution document, Interfaces "IPC `browser.*`"). Every
// URL here has passed `validateBrowserUrl` and is its parsed form, never typed text (Decision Log 34). A tab that closed
// meanwhile answers `invalid_input` "unknown browser tab", which is no fault of the person's and is dropped silently;
// every other refusal is warned.
import { UNKNOWN_BROWSER_TAB, type BrowserTab, type BrowserViewport } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { writeSettings } from '../../settings-tab/parts';
import { useLayout } from '../../stores/layout';
import { chatMachine } from './forward';
import { raiseNotice, tabOpened } from './store';

type Answer<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

// The answer's value, or null after a refusal (warned unless the tab is merely gone).
const quietly =
  (what: string) =>
  <T>(result: Answer<T>): T | null => {
    if (result.ok) return result.value;
    if (!(result.error.code === 'invalid_input' && result.error.message === UNKNOWN_BROWSER_TAB)) console.warn(`[browser] ${what} failed: ${result.error.message}`);
    return null;
  };

export function navigate(tabId: string, to: CommandInput<'browser.tabs.navigate'>['to']): void {
  void ipc.invoke('browser.tabs.navigate', { tabId, to }).then(quietly('navigating'));
}

export function place(report: CommandInput<'browser.view.place'>): void {
  void ipc.invoke('browser.view.place', report).then(quietly('placing the page'));
}

// ---- the chrome's (Task 3.3) -------------------------------------------------------------------------------------------

// A new tab of the session, selected: the tab main made (already in the store, so whatever the caller opens on it finds
// it), or null when it refused.
export async function openTab(appSessionId: AppSessionId, url: string | null): Promise<BrowserTab | null> {
  const value = quietly('opening a tab')(await ipc.invoke('browser.tabs.open', { appSessionId, url, select: true, ...chatMachine(appSessionId) }));
  if (value) tabOpened(value.tab);
  return value?.tab ?? null;
}

// One of the session's browser tabs as its own main tab (X14).
export function openMainTab(appSessionId: AppSessionId, browserTabId: string): void {
  useLayout.getState().openTab({ kind: 'browser', appSessionId, browserTabId });
}

export function closeTab(tabId: string): void {
  void ipc.invoke('browser.tabs.close', { tabId }).then(quietly('closing a tab'));
}

export function selectTab(appSessionId: AppSessionId, tabId: string): void {
  void ipc.invoke('browser.tabs.select', { appSessionId, tabId }).then(quietly('selecting a tab'));
}

// RW9 F5: whose `localhost` the tab means from now on; a page it shows on one is loaded from there.
export function setMachine(tabId: string, machine: MachineRef): void {
  said.add(tabId);
  meansMachine(tabId, machine);
}
const said = new Set<string>(); // the tabs the person said it of
/** A tab that has shown nothing means the machine its chat is set to, as that changes, unless the person said which. */
export function followChat(tab: BrowserTab, chat: { machine?: MachineRef }): void {
  if (tab.url === '' && chat.machine !== undefined && !said.has(tab.tabId) && (tab.machine ?? ipc.localMachine) !== chat.machine) meansMachine(tab.tabId, chat.machine);
}
function meansMachine(tabId: string, machine: MachineRef): void {
  void ipc.invoke('browser.tabs.setMachine', { tabId, machine }).then(quietly('changing whose localhost it is'));
}

export function zoom(tabId: string, action: CommandInput<'browser.tabs.zoom'>['action']): void {
  void ipc.invoke('browser.tabs.zoom', { tabId, action }).then(quietly('zooming'));
}

// U12a (Interfaces §D): the tab's device size, null for Responsive. The menu's mark follows the tab as main lists it, so
// nothing is set here: a refused change leaves the old mark.
export function setViewport(tabId: string, viewport: BrowserViewport | null): void {
  void ipc.invoke('browser.tabs.setViewport', { tabId, viewport }).then(quietly('setting the device size'));
}

// U12a: Copy screenshot, written to the clipboard by main; the chrome's line says what came of it once main answers (a
// refusal, warned, reads as nothing copied).
export async function copyScreenshot(appSessionId: AppSessionId, tabId: string): Promise<void> {
  const value = quietly('copying a screenshot')(await ipc.invoke('browser.view.copyScreenshot', { tabId }));
  raiseNotice({ appSessionId, tabId, kind: value?.copied === true ? 'screenshotCopied' : 'screenshotFailed' });
}

export function find(request: CommandInput<'browser.tabs.find'>): void {
  void ipc.invoke('browser.tabs.find', request).then(quietly('finding in the page'));
}

export function dismiss(tabId: string, notice: CommandInput<'browser.tabs.dismiss'>['notice']): void {
  void ipc.invoke('browser.tabs.dismiss', { tabId, notice }).then(quietly('dismissing a notice'));
}

export function inspect(tabId: string): void {
  void ipc.invoke('browser.tabs.devtools', { tabId }).then(quietly('opening the developer tools'));
}

export function revealDownload(tabId: string): void {
  void ipc.invoke('browser.tabs.revealDownload', { tabId }).then(quietly('revealing the download'));
}

export function handBack(tabId: string): void {
  void ipc.invoke('browser.control.handBack', { tabId }).then(quietly('handing the page back'));
}

// cua #90: the profile popover's Switch profile. `browser.profile` (app-wide: the profile every session's new tabs open
// in) is written first, then a new selected tab of this session opens in it; a main tab moves to the new tab's own main
// tab, as "+" does. The tab the popover was opened from keeps its partition (a tab's is fixed when it opens).
export async function switchProfile(appSessionId: AppSessionId, surface: 'panel' | 'main', profileDir: string | null): Promise<BrowserTab | null> {
  if (!(await writeSettings({ browser: { profile: profileDir } }))) return null;
  const tab = await openTab(appSessionId, null);
  if (tab && surface === 'main') openMainTab(appSessionId, tab.tabId);
  return tab;
}

/** The tab's page in the default browser, at the address main knows it by now (RW9 F5: another machine's page is on a port that may have closed). */
export function openExternal(tabId: string): void {
  void ipc.invoke('browser.tabs.openExternal', { tabId }).then(quietly('opening the page in the system browser'));
}
