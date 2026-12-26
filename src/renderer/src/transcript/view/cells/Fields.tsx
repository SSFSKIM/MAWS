// What a tool was given, or answered with, as its own fields (spec 2026-12-23, binding 7): a name and its value a line, a
// value of several lines set as it was written, what is nested or empty left to the raw data.
import { fieldName } from '../../model/copy';
import { Truncated } from './Truncated';

const MANY = 24;
const plainValue = (value: unknown): string | null => {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.length > 0 && value.length <= 12 && value.every((part) => typeof part === 'string' || typeof part === 'number')) return value.join(', ');
  return null;
};

/** The fields of an object that can be read as words; none for anything else, or for one of too many. */
export function fieldsOf(value: unknown): { name: string; value: string }[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const flat = Object.entries(value).flatMap(([name, held]): [string, unknown][] => (typeof held === 'object' && held !== null && !Array.isArray(held) ? Object.entries(held).filter(([, one]) => typeof one !== 'object').map(([inner, one]) => [`${name} ${inner}`, one]) : [[name, held]]));
  const fields = flat.flatMap(([name, held]) => {
    const said = plainValue(held);
    return said === null ? [] : [{ name: fieldName(name), value: said }];
  });
  return fields.length > MANY ? [] : fields;
}

export function Fields({ fields }: { fields: readonly { name: string; value: string }[] }) {
  if (fields.length === 0) return null;
  return (
    <dl className="transcript-fields">
      {fields.map(({ name, value }, i) => (
        <div key={i} className="transcript-field">
          <dt>{name}</dt>
          <dd data-lines={value.includes('\n') ? '' : undefined}><Truncated text={value} /></dd>
        </div>
      ))}
    </dl>
  );
}
