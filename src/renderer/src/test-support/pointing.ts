// Pointing as a hand moves the pointer: a tip arms only for a pointer that moved onto its owner (ui/tip.tsx, board 939:
// a pointermove at a position the document had not last seen), and user-event's own hover leaves every pointer event at
// 0, 0, which after the first is no movement. Each pointing here lands at a position no earlier one had.
import type { UserEvent } from '@testing-library/user-event';

let x = 0;

export function hover(user: UserEvent, target: Element): Promise<void> {
  x += 1;
  return user.pointer({ target, coords: { clientX: x, clientY: 1 } });
}

export function unhover(user: UserEvent, target: Element): Promise<void> {
  return hover(user, target.ownerDocument.body);
}
