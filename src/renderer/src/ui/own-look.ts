// A part of the window that keeps MAWS's own colours whatever look a mod gave the window (mod client repair, U6;
// `data-own-look` in styles/tokens.css): a permission request, a plan, a question, the look's own line. `OwnPart` is such a
// part's element. What opens from it in a portal (a menu, a tooltip) stands outside that element, so a portal's content
// spreads `useOwnLook()`, from the context, which crosses portals.
import { createContext, createElement, useContext, type HTMLAttributes, type Ref } from 'react';

const Scope = createContext(false);
const OWN = { 'data-own-look': '' } as const;
const THEMED = {} as const;
export const useOwnLook = (): typeof OWN | typeof THEMED => (useContext(Scope) ? OWN : THEMED);

type OwnPartProps<T extends HTMLElement> = HTMLAttributes<HTMLElement> & { as?: 'div' | 'section' | 'p'; ref?: Ref<T> } & { [data: `data-${string}`]: unknown };
export function OwnPart<T extends HTMLElement = HTMLElement>({ as = 'div', ...props }: OwnPartProps<T>) {
  return createElement(Scope.Provider, { value: true }, createElement(as, { ...OWN, ...props } as HTMLAttributes<HTMLElement>));
}
