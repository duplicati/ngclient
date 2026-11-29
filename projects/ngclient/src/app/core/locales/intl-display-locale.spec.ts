import { describe, expect, it } from 'vitest';
import { getIntlDisplayLocale } from './intl-display-locale';

describe('getIntlDisplayLocale', () => {
  it.each([
    ['sr-RS', 'sr-Latn-RS'],
    ['sr', 'sr-Latn'],
    ['sr-ME', 'sr-Latn-ME'],
  ])('uses the Latin script for %s', (locale, expected) => {
    expect(getIntlDisplayLocale(locale)).toBe(expected);
    expect(new Intl.RelativeTimeFormat(getIntlDisplayLocale(locale)).format(-5, 'second')).toBe('pre 5 sekundi');
  });

  it.each(['sr-Cyrl-RS', 'sr-Latn-RS', 'en-US', 'sv-SE', 'zh-Hant', 'da'])('leaves %s unchanged', (locale) => {
    expect(getIntlDisplayLocale(locale)).toBe(locale);
  });
});
