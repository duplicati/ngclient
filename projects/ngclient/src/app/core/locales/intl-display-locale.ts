export function getIntlDisplayLocale(locale: string): string {
  // Keep the Serbian Latin script used by the existing date and duration displays.
  // Intl defaults Serbian to Cyrillic, so every Serbian id without a script of its own gets Latin.
  const [language, ...rest] = locale.split('-');
  if (language.toLowerCase() !== 'sr' || rest.some((part) => part.length === 4)) return locale;
  return ['sr', 'Latn', ...rest].join('-');
}
