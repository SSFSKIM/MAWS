// X2 `remote.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/remote.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`. P5 O7 M2.
export const commands = ['remote.forward.open', 'remote.forward.close', 'remote.openCopy', 'remote.outcome', 'remote.replying', 'remote.showing', 'remote.saved', 'remote.keeps', 'remote.save'] as const; // P5 O7 M3; remote.openCopy: M5a; remote.outcome: RW6; remote.showing: RW10 G10; remote.saved, remote.keeps, remote.save: RW5

export const events = ['remote.session', 'remote.view', 'remote.terminal', 'remote.gap', 'remote.historyTooLarge', 'remote.reopened', 'remote.upload', 'remote.unsaved', 'remote.kept', 'remote.attention', 'remote.summaries'] as const; // remote.attention: P5 O7 M6; remote.reopened: M8 (m8-3's task review); remote.view: RW4; remote.summaries: RW10 G3
