// X2 `spaces.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/spaces.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`.
export const commands = ['spaces.list', 'spaces.create', 'spaces.update', 'spaces.delete', 'spaces.instructions', 'spaces.setInstructions' /* UX wave U10b */] as const;

// Remote writes use the artifact ledger's no-session form. The listing remains library.spaces.
export const SPACE_WRITES = ['spaces.create', 'spaces.update', 'spaces.delete', 'spaces.setInstructions'] as const;
export const isSpaceWrite = (name: string): boolean => SPACE_WRITES.some(command => command === name);

export const events = ['spaces.changed'] as const;
