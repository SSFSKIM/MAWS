// X2 `ssh.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/ssh.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`. Board ticket 934
// (Add machine over SSH, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, Interfaces 6;
// the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
export const commands = ['ssh.hosts', 'ssh.links', 'ssh.add.start', 'ssh.add.status', 'ssh.add.checkName', 'ssh.add.install', 'ssh.add.answer', 'ssh.add.approve', 'ssh.add.cancel', 'ssh.upkeep.status', 'ssh.upkeep.ask', 'ssh.upkeep.look', 'ssh.upkeep.begin', 'ssh.upkeep.answer', 'ssh.upkeep.cancel', 'ssh.upkeep.dismiss'] as const;

export const events = ['ssh.add.changed', 'ssh.links.changed', 'ssh.upkeep.changed'] as const;
