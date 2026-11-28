// X2 `sheet.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/sheet.ts`. The question sheet's C3, M2.
export const commands = ['sheet.list', 'sheet.read', 'sheet.put', 'sheet.body', 'sheet.upload', 'sheet.view', 'sheet.lookup' /* C6.1 */] as const;

export const events = ['sheet.changed'] as const;

// C6.1: the endpoint's read of the index's binding of an engine session, never a window's
export const mainOnlyCommands = ['sheet.session'] as const;
