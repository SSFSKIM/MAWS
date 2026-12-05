// The page's shell before it has places (M2): the page's name and nothing of the store. M3 puts pairing and M4 the
// sign-in in front of it; M5 makes it the shell of its places (src/shell/).
export function Shell() {
  return (
    <main data-fleet-shell className="flex h-dvh flex-col bg-bg text-fg">
      <header className="flex h-[var(--row-h)] items-center px-3 text-ui font-medium">Fleet</header>
    </main>
  );
}
