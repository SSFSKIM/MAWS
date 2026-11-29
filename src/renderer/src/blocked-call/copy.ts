// Board ticket 703: the card column's blocked calls. The button, the line of a row blocked again and the notices are the
// transcript's own words (`BLOCKED` in transcript/model/copy.ts, the port's answers).
export const BLOCKED_CARD = {
  title: 'Blocked by auto mode',
  countName: (n: number) => `${n} ${n === 1 ? 'command' : 'commands'}`, // the bare count's meaning (the word cut, N111's pattern)
  show: 'Show in transcript', // a command's tooltip and description: what a press on it does
} as const;
