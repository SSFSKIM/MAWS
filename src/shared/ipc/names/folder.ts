// X2 `folder.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/folder.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`. RW9 F1.
export const commands = ['folder.open', 'folder.list', 'folder.read', 'folder.watch', 'folder.unwatch', 'folder.entry', 'folder.trust', 'folder.write', 'folder.git.watch', 'folder.git.unwatch', 'folder.git.diff', 'folder.git.changesSince', 'folder.git.commitDiff', 'folder.git.branchCommits' /* RW9 F4 */] as const;

export const events = ['folder.changed', 'folder.git.changed'] as const;

export const mainOnlyCommands = ['folder.asked', 'folder.acted', 'folder.place', 'folder.writePart'] as const; // the endpoint's: any of the above for a member it has judged
