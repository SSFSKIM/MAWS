import { describe, expect, it } from 'vitest';
import { plainLine, plainPieces } from './plain-line';

describe('plainLine', () => {
  it.each([
    ['**[PR #918](https://example.com/918)** is merged', 'PR #918 is merged'],
    ["It's at `~/notes/a_b*c*.md`, as *you* asked", "It's at ~/notes/a_b*c*.md, as you asked"],
    ['Yes. The [agents file](/r/AGENTS.md#L4) says so', 'Yes. The agents file says so'],
    ['The [agents file](/r/AGE', 'The agents file'], // the preview's bound cut it off
    ['**The build is green, and', 'The build is green, and'],
    ['## Done', 'Done'],
    ['- first point', 'first point'],
    ['2 * 3 * 4 and [x] and snake_case_name', '2 * 3 * 4 and [x] and snake_case_name'],
    ['Changed src/*.ts and test/*.ts today', 'Changed src/*.ts and test/*.ts today'],
    ['in src/**/a.ts, *not* in lib/**/b.ts', 'in src/**/a.ts, not in lib/**/b.ts'],
    ['***both*** and *one*, **두 말**은', 'both and one, 두 말은'],
    ['ls `*.ts` **and** `*.js`', 'ls *.ts and *.js'],
  ])('%s', (line, shown) => expect(plainLine(line)).toBe(shown));

  it('tells what stood inside inline code from the words around it', () => {
    expect(plainPieces('- the **reader** takes `a*b*.py` whole')).toEqual([{ text: 'the reader takes ', code: false }, { text: 'a*b*.py', code: true }, { text: ' whole', code: false }]);
    expect(plainPieces('')).toEqual([]);
  });
});
