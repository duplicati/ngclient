/**
 * The server setting holding how many tasks the server runs at the same time.
 * Servers that run one task at a time keep the value but do not use it.
 */
export const MAX_CONCURRENT_TASKS_KEY = 'max-concurrent-tasks';

/**
 * Reads the stored value as the server does: a missing value, or one that is not a positive whole number, is 1.
 */
export function toMaxConcurrentTasks(value: string | null | undefined): number {
  const text = (value ?? '').trim();
  if (!/^\d+$/.test(text)) return 1;

  const count = Number(text);
  return Number.isSafeInteger(count) && count >= 1 ? count : 1;
}

/** True for a value the field can save: a whole number of at least 1 */
export function isValidMaxConcurrentTasks(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}
