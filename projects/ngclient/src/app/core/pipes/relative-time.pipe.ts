import { inject, LOCALE_ID, Pipe, type PipeTransform } from '@angular/core';
import { getIntlDisplayLocale } from '../locales/intl-display-locale';
import { DateTimePreference } from '../services/date-time-preference';
import { relativeTimeMagnitude } from './relative-time-magnitude';

@Pipe({
  name: 'relativeTime',
  standalone: true,
})
export class RelativeTimePipe implements PipeTransform {
  #format = new Intl.RelativeTimeFormat(getIntlDisplayLocale(inject(LOCALE_ID)));
  #dateTimePreference = inject(DateTimePreference);

  // Convert Basic ISO 8601 timestamp to Extended ISO 8601 format that Date can parse
  private convertTimestamp(input: string): string {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(input);
    if (match) {
      const [_, year, month, day, hour, minute, second] = match;
      return `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
    }
    return input;
  }

  transform(
    value: string | number | Date | undefined | null,
    forceActualDate = false,
    ...args: unknown[]
  ): string | null {
    if (!value) return 'N/A';

    if (forceActualDate) {
      return this.#dateTimePreference.formatDate(value, 'short');
    }

    if (typeof value === 'string') {
      value = this.convertTimestamp(value);
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Invalid Date';
    const now = new Date();
    const [amount, unit] = relativeTimeMagnitude(date, now);
    return this.#format.format(date > now ? amount : -amount, unit);
  }
}
