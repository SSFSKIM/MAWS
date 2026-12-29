// X2 `folder.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/folder.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`. RW9 F1.
export const commands = ['folder.open', 'folder.list', 'folder.read', 'folder.watch', 'folder.unwatch', 'folder.entry', 'folder.write'] as const;

export const events = ['folder.changed'] as const;

export const mainOnlyCommands = ['folder.asked', 'folder.acted', 'folder.place'] as const; // the endpoint's: any of the above for a member it has judged
