// The key of the engine host's notice that a Claude Code newer than MAWS's tested version sent something MAWS did not
// understand (W13; `src/engine-host/engine-compat.ts` raises it); the transcript's notice row links it to Settings › Engine.
export const ENGINE_COMPAT_NOTICE_KEY = 'engine:newer-than-tested';
// The key of the engine host's notice that a session's Claude Code is older than the release MAWS's built-in mod needs
// (board ticket 1115's step 7; `src/engine-host/engine-compat.ts` raises it); its row links to Settings › Engine as well,
// where Claude Code is updated.
export const ENGINE_MOD_FLOOR_NOTICE_KEY = 'engine:older-than-mod-floor';
