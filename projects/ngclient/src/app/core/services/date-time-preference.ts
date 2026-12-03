import { DATE_PIPE_DEFAULT_OPTIONS, DATE_PIPE_DEFAULT_TIMEZONE, DatePipe } from '@angular/common';
import { computed, inject, Injectable, LOCALE_ID } from '@angular/core';
import { localStorageSignal } from '../functions/localstorage-signal';

export type DateTimeFormat = 'language' | 'iso';
export type NamedDateFormat = 'short' | 'medium' | 'shortTime' | 'mediumTime' | 'mediumDate';

const LOCALSTORAGE_DATE_TIME_FORMAT = 'dateTimeFormat';

const ISO_FORMAT = {
  short: 'yyyy-MM-dd HH:mm:ss',
  medium: 'yyyy-MM-dd HH:mm:ss',
  shortTime: 'HH:mm:ss',
  mediumTime: 'HH:mm:ss',
  mediumDate: 'yyyy-MM-dd',
} satisfies Record<NamedDateFormat, string>;

/**
 * How dates and times are shown: in the format of the interface language, or as ISO 8601.
 * The setting is stored per browser.
 */
@Injectable({ providedIn: 'root' })
export class DateTimePreference {
  #stored = localStorageSignal<DateTimeFormat>(LOCALSTORAGE_DATE_TIME_FORMAT, 'language');
  #datePipe = new DatePipe(
    inject(LOCALE_ID),
    inject(DATE_PIPE_DEFAULT_TIMEZONE, { optional: true }),
    inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })
  );

  // Anything but a known choice in the browser storage gives the language default
  format = computed<DateTimeFormat>(() => (this.#stored() === 'iso' ? 'iso' : 'language'));

  set(format: DateTimeFormat) {
    this.#stored.set(format);
  }

  /** Formats a date or time the way the user chose to see it */
  formatDate(
    value: Date | string | number | null | undefined,
    format: NamedDateFormat,
    timezone?: string
  ): string | null {
    if (value == null) return null;
    return this.format() === 'iso'
      ? this.#datePipe.transform(value, ISO_FORMAT[format], timezone, 'en-US')
      : this.#datePipe.transform(value, format, timezone);
  }
}
