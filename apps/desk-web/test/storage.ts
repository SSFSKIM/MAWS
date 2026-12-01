// A `Storage` in memory, for the sheet's suites under Node (which has no `localStorage`): what the browser's keeps, its
// keys in insertion order, and `full` to answer a write as a full store does (QuotaExceededError).
export class MemoryStorage implements Storage {
  [name: string]: unknown;
  readonly #items = new Map<string, string>();
  /** Every write from now on is refused as a full store refuses it. */
  full = false;

  get length(): number {
    return this.#items.size;
  }
  key(index: number): string | null {
    return [...this.#items.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.#items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new DOMException('the store is full', 'QuotaExceededError');
    this.#items.set(key, String(value));
  }
  removeItem(key: string): void {
    this.#items.delete(key);
  }
  clear(): void {
    this.#items.clear();
  }
  /** Every key held, in order. */
  keys(): string[] {
    return [...this.#items.keys()];
  }
}
