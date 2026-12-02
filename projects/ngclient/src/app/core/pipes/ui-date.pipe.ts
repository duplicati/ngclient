import { DATE_PIPE_DEFAULT_OPTIONS, DATE_PIPE_DEFAULT_TIMEZONE, DatePipe } from '@angular/common';
import { inject, LOCALE_ID, Pipe, PipeTransform } from '@angular/core';
import { DateTimePreference } from '../services/date-time-preference';

type NamedFormat = 'short' | 'medium' | 'shortTime' | 'mediumTime' | 'mediumDate';
const ISO_FORMAT = {
  short: 'yyyy-MM-dd HH:mm:ss',
  medium: 'yyyy-MM-dd HH:mm:ss',
  shortTime: 'HH:mm:ss',
  mediumTime: 'HH:mm:ss',
  mediumDate: 'yyyy-MM-dd',
} satisfies Record<NamedFormat, string>;

@Pipe({ name: 'uiDate', pure: false })
export class UiDatePipe implements PipeTransform {
  #preference = inject(DateTimePreference);
  #datePipe = new DatePipe(
    inject(LOCALE_ID),
    inject(DATE_PIPE_DEFAULT_TIMEZONE, { optional: true }),
    inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })
  );

  transform(value: Date | string | number | null | undefined, format: NamedFormat, timezone?: string): string | null {
    if (value == null) return null;
    return this.#preference.format() === 'iso'
      ? this.#datePipe.transform(value, ISO_FORMAT[format], timezone, 'en-US')
      : this.#datePipe.transform(value, format, timezone);
  }
}
