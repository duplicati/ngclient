import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_APP_NAME, getAppName, getBrandingName } from './app-name';

describe('getAppName', () => {
  afterEach(() => delete (window as { BRANDING_NAME?: unknown }).BRANDING_NAME);

  it('is Duplicati when the build sets no branding name', () => {
    expect(getAppName()).toBe(DEFAULT_APP_NAME);
    expect(DEFAULT_APP_NAME).toBe('Duplicati');
  });

  it('is the branding name of the build', () => {
    (window as { BRANDING_NAME?: unknown }).BRANDING_NAME = 'Acme Backup';
    expect(getAppName()).toBe('Acme Backup');
  });

  it('ignores an empty or non-text branding name', () => {
    for (const value of ['', '   ', null, 42]) {
      (window as { BRANDING_NAME?: unknown }).BRANDING_NAME = value;
      expect(getAppName()).toBe(DEFAULT_APP_NAME);
    }
  });
});

describe('getBrandingName', () => {
  afterEach(() => delete (window as { BRANDING_NAME?: unknown }).BRANDING_NAME);

  it('is null when the build sets no usable branding name', () => {
    for (const value of [undefined, '', '   ', null, 42]) {
      (window as { BRANDING_NAME?: unknown }).BRANDING_NAME = value;
      expect(getBrandingName()).toBeNull();
    }
  });

  it('is the branding name without surrounding whitespace', () => {
    (window as { BRANDING_NAME?: unknown }).BRANDING_NAME = '  Acme Backup ';
    expect(getBrandingName()).toBe('Acme Backup');
    expect(getAppName()).toBe('Acme Backup');
  });
});
