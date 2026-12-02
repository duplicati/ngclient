import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DateTimePreference } from '../core/services/date-time-preference';

@Component({
  selector: 'app-date-time-format-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [':host { display: grid; gap: 0.5rem; }'],
  template: `
    <label for="date-time-format" i18n>Date and time format</label>
    <select #formatSelect id="date-time-format" [value]="format()" (change)="save(formatSelect.value)">
      <option value="language" i18n>Language default</option>
      <option value="iso" i18n>ISO 8601</option>
    </select>
  `,
})
export class DateTimeFormatSettings {
  #preference = inject(DateTimePreference);
  format = this.#preference.format;

  save(value: string) {
    if (value === 'language' || value === 'iso') this.#preference.set(value);
  }
}
