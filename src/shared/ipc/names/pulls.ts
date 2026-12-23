// X2 `pulls.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/pulls.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`.
export const commands = [
  'pulls.list', 'pulls.states', 'pulls.projects', 'pulls.read', 'pulls.files', 'pulls.patch', 'pulls.log', 'pulls.picture', 'pulls.choices',
  'pulls.ask', 'pulls.answer', 'pulls.act', 'pulls.tells', 'pulls.tell', 'pulls.worktree',
  'pulls.account', 'pulls.writeAccount', 'pulls.stopAccount',
] as const;

export const events = ['pulls.changed', 'pulls.tellChanged', 'pulls.accountChanged'] as const;
