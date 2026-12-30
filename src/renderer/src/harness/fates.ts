// RW10 G7: a conversation whose sent messages stand at every step a listing of their fates can say (`fates/steps`,
// invented content), for its pictures: a turn of what is on its way, one of what came to something, and one message to
// several sessions that stand at different steps.
import type { FateMessage, FateRecipient } from '@shared/sessions/fates';
import { builder } from '../transcript/model/test-events';
import type { LoadedFixture } from './fixtures';

export const FATES_FIXTURE = 'fates/steps';
/** The turns in reading order, as the harness counts them (1-based). */
export const FATE_TURNS = ['on-the-way', 'arrived-or-not', 'several'] as const;

type Sent = { text: string; to: [alias: string, machine: string | null, fate: Partial<FateRecipient>][] };
const sent = (alias: string, machine: string | null, text: string, fate: Partial<FateRecipient>): Sent => ({ text, to: [[alias, machine, fate]] });

const TURNS: { prompt: string; sent: Sent[]; answer: string }[] = [
  {
    prompt: 'Tell the others that the shed plans are ready.',
    sent: [
      sent('planner', 'garage', 'The plans are ready to be read.', { step: 'kept' }),
      sent('timber', 'garage', 'We need twelve boards of larch.', { step: 'left' }),
      sent('painter', 'attic', 'Sage for the door, matte.', { step: 'there', machine: 'attic' }),
      sent('roofer', 'attic', 'Can the roof be measured again?', { step: 'held', why: 'cwd', machine: 'attic' }),
      sent('gardener', 'attic', 'Please keep the path clear on Tuesday.', { step: 'handed', machine: 'attic' }),
    ],
    answer: 'I told five of them.',
  },
  {
    prompt: 'And what came of the questions?',
    sent: [
      sent('surveyor', 'garage', 'Is the ground level enough?', { step: 'entered', machine: 'garage' }),
      sent('glazier', 'garage', 'Which glass fits the small window?', { step: 'answered', machine: 'garage' }),
      sent('mason', 'garage', 'The footing can wait until spring.', { step: 'undelivered', why: 'ended', machine: 'garage' }),
      sent('carpenter', 'cellar', 'The hinges have arrived.', { step: 'undelivered', why: 'read-only', machine: 'cellar' }),
      sent('electrician', 'cellar', 'One lamp above the bench is enough.', { step: 'unknown' }),
    ],
    answer: 'Two of the five have it for certain.',
  },
  {
    prompt: 'Ask everyone for Thursday.',
    sent: [
      {
        text: 'Does Thursday at nine suit you?',
        to: [
          ['planner', 'garage', { step: 'answered', machine: 'garage' }],
          ['timber', 'garage', { step: 'left' }],
          ['roofer', 'attic', { step: 'held', why: 'mode', machine: 'attic' }],
          ['carpenter', 'cellar', { step: 'undelivered', why: 'read-only', machine: 'cellar' }],
          ['painter', null, {}], // on this machine, where the tool itself says that it was given over
        ],
      },
    ],
    answer: 'I asked all five.',
  },
];

export function fatesFixture(): LoadedFixture {
  const b = builder();
  const fates: FateMessage[] = [];
  let n = 0;
  TURNS.forEach((turn, i) => {
    const user = `fates-u${i + 1}`;
    b.turn(user, turn.prompt);
    for (const { text, to } of turn.sent) {
      n += 1;
      const call = `toolu_fates_${n}`;
      const at = new Date(b.at).toISOString();
      b.toolUse(call, 'MessageAgent', { to: to.length === 1 ? `@${to[0]![0]}` : to.map(([alias]) => `@${alias}`), message: text });
      b.result(call, [`recorded 5ed00001:${n} in garden`, ...to.map(([alias, machine]) => `${alias}: ${machine === null ? 'sent' : `recorded (on ${machine})`}`)].join('\n'));
      const known = to.flatMap(([alias, machine, fate], place): FateRecipient[] =>
        machine === null ? [] : [{ n: place, session: `5ed0${String(n).padStart(4, '0')}-0000-4000-8000-${String(place).padStart(12, '0')}`, alias, step: 'left', at, ...fate }]);
      fates.push({ id: `fates:${n}`, project: 'garden', ref: `5ed00001:${n}`, at, to: known });
    }
    b.text(`fates-answer-${i + 1}`, 0, turn.answer);
    b.end([user]);
  });
  return { events: b.events, streamFrom: null, fates };
}
