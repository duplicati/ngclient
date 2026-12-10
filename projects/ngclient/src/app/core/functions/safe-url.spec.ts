import { describe, expect, it } from 'vitest';
import { parseHttpUrl } from './safe-url';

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
