// The spine's half of the Fleet page's teams (docs/doperpowers/specs/2026-12-27-fleet-page-design.md): where the person
// put sessions by hand, for this machine's windows, and what main had written for them. A session that is archived, by
// whomever, gives up its place in a team.
import type { ServicesBus } from '@shared/spine/bus';
import type { Index } from '../index/index';

export function startTeams({ index, register, emit }: { index: Pick<Index, 'teams' | 'sessions'>; register: ServicesBus['register']; emit: ServicesBus['emit'] }): { stop(): void } {
  const { teams, sessions } = index;
  const offs = [
    teams.onChange((told) => void emit('fleet.keptChanged', told)),
    sessions.onChange(({ appId, archived }) => {
      if (archived) teams.stand(appId, null);
    }),
  ];
  register('fleet.kept', () => ({ stands: teams.stands(), through: teams.through(), written: teams.written() }));
  register('fleet.stand', ({ session, stand, from, heir }) => teams.stand(session, stand, { from, heir }));
  register('fleet.keep', (written) => teams.write(written));
  return { stop: () => offs.forEach((off) => off()) };
}
