import { DOCUMENT, inject, Injectable, signal } from '@angular/core';

export type DateTimeFormat = 'language' | 'iso';
const STORAGE_KEY = 'v1:duplicati:date-time-format';

@Injectable({ providedIn: 'root' })
export class DateTimePreference {
  #document = inject(DOCUMENT);
  #format = signal<DateTimeFormat>(this.#read());
  format = this.#format.asReadonly();

  set(format: DateTimeFormat) {
    try {
      this.#document.defaultView?.localStorage.setItem(STORAGE_KEY, format);
    } catch {
      // The setting still applies for this session when browser storage is unavailable.
    }
    this.#format.set(format);
  }

  #read(): DateTimeFormat {
    try {
      if (this.#document.defaultView?.localStorage.getItem(STORAGE_KEY) === 'iso') return 'iso';
    } catch {
      // Use the language default when browser storage is unavailable.
    }
    return 'language';
  }
}
