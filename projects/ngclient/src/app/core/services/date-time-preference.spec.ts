import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DateTimePreference } from './date-time-preference';
import { LOCALSTORAGE } from './localstorage.token';

describe('DateTimePreference', () => {
  const storageKey = 'v1:duplicati:dateTimeFormat';
  const timestamp = '2026-07-09T23:06:05Z';

  beforeEach(() => {
    localStorage.removeItem(storageKey);
    TestBed.configureTestingModule({ providers: [LOCALSTORAGE] });
  });
  afterEach(() => localStorage.removeItem(storageKey));

  it('defaults to the language format and stores a change in this browser', () => {
    const preference = TestBed.inject(DateTimePreference);
    expect(preference.format()).toBe('language');

    preference.set('iso');
    expect(preference.format()).toBe('iso');
    expect(localStorage.getItem(storageKey)).toBe('"iso"');
    expect(preference.formatDate(timestamp, 'medium', 'UTC')).toBe('2026-07-09 23:06:05');

    preference.set('language');
    expect(localStorage.getItem(storageKey)).toBe('"language"');
    expect(preference.formatDate(timestamp, 'mediumDate', 'UTC')).toBe('Jul 9, 2026');
  });

  it('loads the stored choice', () => {
    localStorage.setItem(storageKey, '"iso"');
    expect(TestBed.inject(DateTimePreference).format()).toBe('iso');
  });

  it('uses the language format for a stored value it does not know', () => {
    localStorage.setItem(storageKey, '"rfc2822"');
    expect(TestBed.inject(DateTimePreference).format()).toBe('language');
  });

  it('shows nothing for a missing date', () => {
    expect(TestBed.inject(DateTimePreference).formatDate(null, 'medium')).toBeNull();
  });
});
