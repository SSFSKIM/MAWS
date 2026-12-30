import type { TestContext } from 'vitest';

// Macs and GitHub Actions must exercise every case, even if their setup changes.
export function missingCapability(ctx: TestContext, reason: string): never {
  if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS === 'true') throw new Error(reason);
  console.log(`Skipping: ${reason}`);
  return ctx.skip(reason);
}
