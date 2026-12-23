// What a mod's pane is called where only two characters fit (a tight row of tabs): the initials of its title, or its first
// two characters, and a number after the first character where two of a session's panes would otherwise read the same.
const WORDS = /[\p{L}\p{N}]+/gu;

function initials(name: string): string {
  const words = name.match(WORDS) ?? [];
  const [first = '?', second] = words;
  const letters = second === undefined ? [...first].slice(0, 2) : [[...first][0]!, [...second][0]!];
  return letters.join('').toUpperCase();
}

/** One for each of `names`, in their order, no two alike. */
export function shortNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    let short = initials(name);
    const [first] = [...short];
    for (let n = 2; taken.has(short); n += 1) short = `${first}${n}`;
    taken.add(short);
    return short;
  });
}
