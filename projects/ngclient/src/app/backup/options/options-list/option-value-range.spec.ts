import { describe, expect, it } from 'vitest';
import { findOutOfRangeOption, isOptionOutOfRange } from './option-value-range';

describe('server option ranges', () => {
  it.each([
    ['0', false],
    ['100', false],
    ['0.125', false],
    ['-0.001', true],
    ['100.001', true],
    ['', false],
    ['  ', false],
  ])('checks %j against an inclusive decimal range', (value, invalid) => {
    expect(isOptionOutOfRange(value, { Minimum: '0', Maximum: '100' })).toBe(invalid);
  });

  it('handles both kinds of one-sided range and missing metadata', () => {
    expect(isOptionOutOfRange('0', { Minimum: '1' })).toBe(true);
    expect(isOptionOutOfRange('1', { Minimum: '1' })).toBe(false);
    expect(isOptionOutOfRange('11', { Maximum: '10' })).toBe(true);
    expect(isOptionOutOfRange('10', { Maximum: '10' })).toBe(false);
    expect(isOptionOutOfRange('150', undefined)).toBe(false);
  });

  it('looks up the range by the option provided by the server', () => {
    const settings = [{ Name: '--new-server-option', Value: '101' }];
    expect(findOutOfRangeOption(settings, [{ name: 'new-server-option', type: 'Decimal' }])).toBeUndefined();
    expect(
      findOutOfRangeOption(settings, [{ name: 'new-server-option', type: 'Decimal', valueRange: { Maximum: '100' } }])
    ).toBe('--new-server-option');
  });
});
