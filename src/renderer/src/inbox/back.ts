// The Inbox's own way back, from a task's card to the list whose place it took (./InboxPage.tsx draws it as a button). Esc
// presses that button where it is drawn: what is beside its list, or has none, is left as any page is.
export function inboxBack(root: ParentNode): boolean {
  const button = root.querySelector<HTMLElement>('[data-inbox-back]');
  if (button === null || button.getClientRects().length === 0) return false;
  button.click();
  return true;
}
