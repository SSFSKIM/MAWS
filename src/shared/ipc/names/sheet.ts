// X2 `sheet.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/sheet.ts`. The question sheet's C3, M2.
export const commands = ['sheet.list', 'sheet.read', 'sheet.put', 'sheet.body', 'sheet.picture', 'sheet.upload', 'sheet.file' /* C9, Track V */, 'sheet.closed', 'sheet.closedQuestion', 'sheet.closedBody' /* C11 */, 'sheet.view', 'sheet.lookup' /* C6.1 */] as const;

export const events = ['sheet.changed'] as const;

// C6.1: the endpoint's read of the index's binding of an engine session, never a window's; C6.3: the phone's cut of a
// view and a body of an open question's reference, the endpoint's for a request it admitted
export const mainOnlyCommands = ['sheet.uploadPart', 'sheet.session', 'sheet.cards', 'sheet.cardsBody'] as const;
