import { inject, Pipe, PipeTransform } from '@angular/core';
import { DateTimeFormat, DateTimePreference, NamedDateFormat } from '../services/date-time-preference';

type DateValue = Date | string | number | null | undefined;

/**
 * Shows a date or time in the format the user chose. The pipe is impure so that a view
 * that stays open follows a change of the setting, so the last result is kept to avoid
 * formatting the same value again on every change detection.
 */
@Pipe({ name: 'uiDate', pure: false })
export class UiDatePipe implements PipeTransform {
  #preference = inject(DateTimePreference);
  #last: {
    value: DateValue;
    format: NamedDateFormat;
    timezone: string | undefined;
    preference: DateTimeFormat;
    result: string | null;
  } | null = null;

  transform(value: DateValue, format: NamedDateFormat, timezone?: string): string | null {
    const preference = this.#preference.format();
    const last = this.#last;
    if (
      last &&
      last.value === value &&
      last.format === format &&
      last.timezone === timezone &&
      last.preference === preference
    ) {
      return last.result;
    }

    const result = this.#preference.formatDate(value, format, timezone);
    this.#last = { value, format, timezone, preference, result };
    return result;
  }
}
