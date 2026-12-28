// X2 `triage.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/triage.ts`.
export const commands = ['triage.list', 'triage.act', 'triage.undo', 'triage.completeAll', 'triage.undoAll', 'triage.takeHidden', 'triage.folders', 'triage.terminalMod', 'triage.setTerminalMod'] as const;

export const events = ['triage.changed'] as const;
