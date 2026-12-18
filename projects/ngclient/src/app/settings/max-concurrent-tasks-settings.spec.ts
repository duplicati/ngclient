import { describe, expect, it } from 'vitest';
import { isValidMaxConcurrentTasks, toMaxConcurrentTasks } from './max-concurrent-tasks-settings';

describe('max concurrent tasks setting', () => {
  it.each<[string | null | undefined, number]>([
    [undefined, 1],
    [null, 1],
    ['', 1],
    ['1', 1],
    ['2', 2],
    [' 4 ', 4],
    ['0', 1],
    ['-3', 1],
    ['2.5', 1],
    ['two', 1],
  ])('reads %j as %s', (value, count) => {
    expect(toMaxConcurrentTasks(value)).toBe(count);
  });

  it('accepts only whole numbers of at least 1', () => {
    expect(isValidMaxConcurrentTasks(1)).toBe(true);
    expect(isValidMaxConcurrentTasks(8)).toBe(true);
    expect(isValidMaxConcurrentTasks(0)).toBe(false);
    expect(isValidMaxConcurrentTasks(1.5)).toBe(false);
    expect(isValidMaxConcurrentTasks(Number.NaN)).toBe(false);
    expect(isValidMaxConcurrentTasks('2')).toBe(false);
  });
});
