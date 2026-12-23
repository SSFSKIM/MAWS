// A move gives the keyboard to the tab once its new row has drawn it, two frames on (`focusTabElement`): a suite whose moves
// end a test waits them out, or that focus lands in the next test and closes the menu it opens.
export const tabFocusSettled = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
