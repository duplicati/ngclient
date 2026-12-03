import { DatePipe, registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DateTimePreference } from '../services/date-time-preference';
import { LOCALSTORAGE } from '../services/localstorage.token';
import { UiDatePipe } from './ui-date.pipe';

describe('UiDatePipe', () => {
  const timestamp = '2026-07-09T23:06:05Z';
  const storageKey = 'v1:duplicati:dateTimeFormat';

  beforeEach(() => {
    localStorage.removeItem(storageKey);
    registerLocaleData(localeFr);
    TestBed.configureTestingModule({ providers: [UiDatePipe, LOCALSTORAGE, { provide: LOCALE_ID, useValue: 'fr' }] });
  });
  afterEach(() => localStorage.removeItem(storageKey));

  it.each([
    ['short', '2026-07-09 23:06:05'],
    ['medium', '2026-07-09 23:06:05'],
    ['shortTime', '23:06:05'],
    ['mediumTime', '23:06:05'],
    ['mediumDate', '2026-07-09'],
  ] as const)('honors the format preference for %s', (format, iso) => {
    const pipe = TestBed.inject(UiDatePipe);
    expect(pipe.transform(timestamp, format, 'UTC')).toBe(new DatePipe('fr').transform(timestamp, format, 'UTC'));
    TestBed.inject(DateTimePreference).set('iso');
    expect(pipe.transform(timestamp, format, 'UTC')).toBe(iso);
  });

  it('keeps the timezone and handles missing timestamps', () => {
    const pipe = TestBed.inject(UiDatePipe);
    TestBed.inject(DateTimePreference).set('iso');
    expect(pipe.transform(timestamp, 'medium', '+0200')).toBe('2026-07-10 01:06:05');
    expect(pipe.transform(null, 'medium', 'UTC')).toBeNull();
  });

  it('follows a change of the preference for a value it has shown before', () => {
    const pipe = TestBed.inject(UiDatePipe);
    const preference = TestBed.inject(DateTimePreference);
    preference.set('iso');
    expect(pipe.transform(timestamp, 'mediumDate', 'UTC')).toBe('2026-07-09');
    preference.set('language');
    expect(pipe.transform(timestamp, 'mediumDate', 'UTC')).toBe(
      new DatePipe('fr').transform(timestamp, 'mediumDate', 'UTC')
    );
  });
});
