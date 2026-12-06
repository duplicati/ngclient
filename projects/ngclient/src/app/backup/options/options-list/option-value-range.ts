import { CommandLineArgumentRange } from '../../../core/openapi';
import { FormView } from '../../destination/destination.config-utilities';

function parseInvariantNumber(value: string | null | undefined): number | undefined {
  const text = value?.trim();
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return undefined;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
}

export function isOptionOutOfRange(value: string | null | undefined, range?: CommandLineArgumentRange | null): boolean {
  if (!range) return false;
  const number = parseInvariantNumber(value);
  if (number === undefined) return false;
  const minimum = parseInvariantNumber(range.Minimum);
  const maximum = parseInvariantNumber(range.Maximum);
  return (minimum !== undefined && number < minimum) || (maximum !== undefined && number > maximum);
}

export function findOutOfRangeOption(
  settings: ReadonlyArray<{ Name?: string | null; Value?: string | null }>,
  definitions: readonly FormView[]
): string | undefined {
  return (
    settings.find((setting) => {
      const name = setting.Name?.replace(/^--/, '');
      return isOptionOutOfRange(setting.Value, definitions.find((definition) => definition.name === name)?.valueRange);
    })?.Name ?? undefined
  );
}
