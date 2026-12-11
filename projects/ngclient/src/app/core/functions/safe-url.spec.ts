import { describe, expect, it } from 'vitest';
import { httpServerKey, isAllowedServer, parseHttpUrl } from './safe-url';

describe('parseHttpUrl', () => {
  it('accepts http and https URLs', () => {
    expect(parseHttpUrl('https://example.test/path?a=1')?.href).toBe('https://example.test/path?a=1');
    expect(parseHttpUrl('http://localhost:8200/')?.href).toBe('http://localhost:8200/');
  });

  it('resolves relative URLs against an http(s) base', () => {
    expect(parseHttpUrl('/oauth', 'https://example.test/app')?.href).toBe('https://example.test/oauth');
  });

  it.each([
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'blob:https://example.test/abc',
    'file:///etc/passwd',
  ])('rejects %s', (value) => {
    expect(parseHttpUrl(value)).toBeNull();
    expect(parseHttpUrl(value, 'https://example.test/')).toBeNull();
  });

  it('rejects empty and unparsable values', () => {
    expect(parseHttpUrl(null)).toBeNull();
    expect(parseHttpUrl(undefined)).toBeNull();
    expect(parseHttpUrl('  ')).toBeNull();
    expect(parseHttpUrl('not a url')).toBeNull();
  });
});

describe('httpServerKey', () => {
  it.each([
    ['https://oauth-service.duplicati.com/', 'https://oauth-service.duplicati.com:443'],
    ['HTTPS://Example.COM:443/refresh?a=b', 'https://example.com:443'],
    ['https://user:pw@example.com/', 'https://example.com:443'],
    ['http://example.com/', 'http://example.com:80'],
    ['http://localhost:8080/refresh', 'http://localhost:8080'],
    ['http://[::1]:8080/', 'http://[::1]:8080'],
  ])('reduces %s to %s', (value, expected) => {
    expect(httpServerKey(new URL(value))).toBe(expected);
  });
});

describe('isAllowedServer', () => {
  const allowed = ['https://oauth-service.duplicati.com:443', 'http://localhost:8080'];

  it('allows any server without a list', () => {
    expect(isAllowedServer(new URL('https://evil.example.test/'), null)).toBe(true);
    expect(isAllowedServer(new URL('https://evil.example.test/'), undefined)).toBe(true);
  });

  it('allows a listed server on any path', () => {
    expect(isAllowedServer(new URL('https://oauth-service.duplicati.com/refresh'), allowed)).toBe(true);
    expect(isAllowedServer(new URL('http://localhost:8080/'), allowed)).toBe(true);
  });

  it.each([
    'https://evil.example.test/',
    'http://oauth-service.duplicati.com/',
    'https://oauth-service.duplicati.com:8443/',
    'https://oauth-service.duplicati.com.evil.example.test/',
    'https://oauth-service.duplicati.com@evil.example.test/',
  ])('refuses %s', (value) => {
    expect(isAllowedServer(new URL(value), allowed)).toBe(false);
  });

  it('refuses every server with an empty list', () => {
    expect(isAllowedServer(new URL('https://oauth-service.duplicati.com/'), [])).toBe(false);
  });
});
