// X2 `messages.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/messages.ts`.
export const commands = ['messages.overview', 'messages.list', 'messages.read', 'messages.reply'] as const;

export const events = ['messages.changed'] as const;
