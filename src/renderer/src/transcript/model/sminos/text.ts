// What the sminos tools' results share: a refusal's wrapping, and the calls whose end the text does not tell. Pure.

export interface ToolText {
  text: string;
  isError: boolean;
}

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export const words = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** A result without the engine's error wrapping. */
export function plain(text: string): string {
  return text.replace(/<\/?tool_use_error>/g, '').trim().replace(/^Error: /, '');
}

/** The first line that gives a reason, without sminos's own prefixes; null when none does. */
export function reason(text: string): string | null {
  for (const line of plain(text).split('\n')) {
    const said = line.trim().replace(/^failed(?: or uncertain)?: /, '').replace(/^(?:(?:sminos|MessageAgent|SpawnThread|StopThread)(?: refused)?: (?:warning: )?)+/, '').trim();
    if (said !== '' && said !== 'nothing was sent' && !/^(?:recorded|copy) \S+ in /.test(said)) return said;
  }
  return null;
}

/**
 * An error that does not say the act was not done: the tool's own hook failed or timed out (`<Tool> failed: …`), or the
 * person interrupted it while it ran.
 */
export function endUnknown(text: string): boolean {
  const said = plain(text);
  return /^(?:MessageAgent|SpawnThread|StopThread) failed: (?!nothing was sent)/.test(said) || /^\[?Request interrupted/i.test(said);
}
