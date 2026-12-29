import { expect, it } from 'vitest';

// The actions lead to a chat's start, that to its terminals (before-chat.ts), and those to the actions again. The page's
// bundle may take the actions first, and a value read across that ring while it loads leaves the window empty.
it('loads from the actions as well as from the terminals', async () => {
  const { runAction } = await import('../keymap/actions-runtime');
  expect(runAction).toBeTypeOf('function');
});
