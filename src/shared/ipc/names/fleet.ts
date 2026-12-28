// X2 `fleet.*` names without their schemas (`../names.ts`). Exactly the keys of `../schema/fleet.ts`.
export const commands = ['fleet.read', 'fleet.watch', 'fleet.channel', 'fleet.fate', 'fleet.write', 'fleet.kept', 'fleet.stand'] as const;

export const events = ['fleet.changed', 'fleet.keptChanged'] as const;

export const mainOnlyCommands = ['fleet.press', 'fleet.pressed', 'fleet.channels', 'fleet.keep'] as const;
