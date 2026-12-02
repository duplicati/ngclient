import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DateTimePreference } from '../core/services/date-time-preference';
import { DateTimeFormatSettings } from './date-time-format-settings';

describe('DateTimeFormatSettings', () => {
  const storageKey = 'v1:duplicati:date-time-format';
  beforeEach(() => localStorage.removeItem(storageKey));
  afterEach(() => localStorage.removeItem(storageKey));

  function render() {
    const fixture = TestBed.createComponent(DateTimeFormatSettings);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('select')!;
  }

  it('defaults to the UI language and saves changes in this browser', () => {
    const select = render();
    expect(select.value).toBe('language');
    select.value = 'iso';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(TestBed.inject(DateTimePreference).format()).toBe('iso');
    expect(localStorage.getItem(storageKey)).toBe('iso');
    select.value = 'language';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(localStorage.getItem(storageKey)).toBe('language');
  });

  it('loads the saved ISO choice', () => {
    localStorage.setItem(storageKey, 'iso');
    expect(render().value).toBe('iso');
  });
});
