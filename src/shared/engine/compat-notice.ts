// The key of the engine host's notice that a Claude Code newer than MAWS's tested version sent something MAWS did not
// understand (W13; `src/engine-host/engine-compat.ts` raises it); the transcript's notice row links it to Settings › Engine.
export const ENGINE_COMPAT_NOTICE_KEY = 'engine:newer-than-tested';
// The key of the engine host's notice that a session's Claude Code is older than the release MAWS's built-in mod needs
// (board ticket 1115's step 7; `src/engine-host/engine-compat.ts` raises it); its row links to Settings › Engine as well,
// where Claude Code is updated.
export const ENGINE_MOD_FLOOR_NOTICE_KEY = 'engine:older-than-mod-floor';
// The key of the engine host's notice that a sheet launch's Claude Code is older than the question sheet's floor, so the
// session runs without the sheet (board ticket 1114; `src/engine-host/session.ts` raises it at the launch's spawn); its row
// links to Settings › Engine as well.
export const ENGINE_SHEET_FLOOR_NOTICE_KEY = 'engine:older-than-sheet-floor';
