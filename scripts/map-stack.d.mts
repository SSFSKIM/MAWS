// The types of scripts/map-stack.mjs, for the TypeScript that imports it (src/engine-host/bundle-guard.test.ts).
/** `text` with each frame in a file of `outDir` (a build's out/main) written as the source position it came from. */
export function mapStack(text: string, outDir: string): string;
