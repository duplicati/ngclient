import { describe, expect, it } from 'vitest';
import {
  fromTargetPath,
  getConfigurationByKey,
  toTargetPath,
  type ValueOfDestinationFormGroup,
} from './destination.config-utilities';

const imap = getConfigurationByKey('imap');

function imapFields(path: string | null, port: string | null = null): ValueOfDestinationFormGroup {
  return {
    destinationType: 'imap',
    custom: { server: 'imap.example.com', port, path },
    advanced: {},
    dynamic: {
      'use-ssl': true,
      'auth-username': 'user@example.com',
      'auth-password': 'p@ss%w&rd',
    },
  } as ValueOfDestinationFormGroup;
}

const QUERY = '?use-ssl=true&auth-username=user%40example.com&auth-password=p%40ss%25w%26rd';

describe('IMAP source mapper', () => {
  it('writes the server, the port and the folder to the source URL', () => {
    expect(imap.mapper.to(imapFields('Archive/Ümläute 100%', '1993'))).toBe(
      `imap://imap.example.com:1993/Archive/%C3%9Cml%C3%A4ute%20100%25${QUERY}`
    );
  });

  it('leaves out the port and the folder when they are empty', () => {
    expect(imap.mapper.to(imapFields(null))).toBe(`imap://imap.example.com${QUERY}`);
    expect(imap.mapper.to(imapFields('', ''))).toBe(`imap://imap.example.com${QUERY}`);
  });

  it('drops a leading slash of the folder', () => {
    expect(imap.mapper.to(imapFields('/INBOX'))).toBe(`imap://imap.example.com/INBOX${QUERY}`);
  });

  it.each([
    `imap://imap.example.com:1993/Archive/%C3%9Cml%C3%A4ute%20100%25${QUERY}`,
    `imap://imap.example.com${QUERY}`,
    `imap://imap.example.com/INBOX${QUERY}&accept-any-ssl-certificate=true`,
  ])('keeps the source URL %s when it is edited', (url) => {
    const fields = fromTargetPath(url)!;

    expect(fields.destinationType).toBe('imap');
    expect(fields.custom['server']).toBe('imap.example.com');
    expect(fields.dynamic).toEqual({
      'use-ssl': 'true',
      'auth-username': 'user@example.com',
      'auth-password': 'p@ss%w&rd',
    });
    const [path, query] = toTargetPath(fields).split('?');
    const [expectedPath, expectedQuery] = url.split('?');
    expect(path).toBe(expectedPath);
    expect(query.split('&').sort()).toEqual(expectedQuery.split('&').sort());
  });

  it('starts a new source with SSL and no server', () => {
    const fields = fromTargetPath(imap.mapper.default!(''))!;

    expect(fields.custom['server']).toBe('');
    expect(fields.dynamic).toEqual({ 'use-ssl': 'true' });
  });

  it('does not offer to browse for the folder', () => {
    expect(imap.customFields!['path'].type).toBe('String');
  });

  it('is offered as a source', () => {
    expect(imap.sourceDescription).toBeTruthy();
    expect(imap.icon).toBe('assets/dest-icons/imap.svg');
  });
});
