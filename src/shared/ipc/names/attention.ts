// X2 `attention.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/attention.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`: an entry
// added there adds its name here.
export const commands = [
  'attention.list', 'attention.request', 'attention.viewing', 'attention.pendingNavigate', 'attention.acknowledge',
  'attention.onScreen', // perf-under-load M14
] as const;

export const events = [
  'attention.changed', 'attention.notified', 'attention.navigate',
] as const;

// The question sheet's C6.1: the endpoint's read of the items and their silence, never a window's
export const mainOnlyCommands = ['attention.snapshot'] as const;
