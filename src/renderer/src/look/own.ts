// MAWS's own colours in a mode, whatever look the window wears: what a look is checked against, and what a part that
// keeps MAWS's colours is drawn in, read from tokens.css through an element that takes them (`data-own-look`).
import { MOVED, type Mode, type Tokens } from './colours';

const values = new Map<Mode, Tokens>();
export function ownTokens(mode: Mode): Tokens {
  const held = values.get(mode);
  if (held) return held;
  const probe = document.createElement('span');
  probe.dataset.ownLook = mode;
  probe.hidden = true;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const read = Object.fromEntries(MOVED.map((token) => [token, style.getPropertyValue(`--${token}`).trim()] as const).filter(([, value]) => value !== ''));
  probe.remove();
  if (read.bg !== undefined) values.set(mode, read); // with no stylesheet yet there is nothing to hold
  return read;
}
