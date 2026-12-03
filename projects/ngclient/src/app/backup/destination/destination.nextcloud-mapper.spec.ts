import { describe, expect, it } from 'vitest';
import { DestinationEditSession } from './destination-edit-session';
import {
  fromTargetPath,
  getConfigurationByKey,
  getConfigurationByUrl,
  toTargetPath,
  type ValueOfDestinationFormGroup,
} from './destination.config-utilities';

const nextcloud = getConfigurationByKey('nextcloud');

describe('Nextcloud / ownCloud destination', () => {
  it('encodes the user ID as one segment and the folder as a path', () => {
    const fields: ValueOfDestinationFormGroup = {
      destinationType: 'nextcloud',
      custom: { server: 'cloud.example.com', port: '8443', path: 'Daily backups/Week 1' },
      advanced: {},
      dynamic: { 'use-ssl': 'true', 'auth-username': 'jane+ops@example.com', 'auth-password': 'A+B&%' },
    };

    expect(toTargetPath(fields)).toBe(
      'webdav://cloud.example.com:8443/remote.php/dav/files/jane%2Bops%40example.com/Daily%20backups/Week%201' +
        '?use-ssl=true&auth-username=jane%2Bops%40example.com&auth-password=A%2BB%26%25'
    );
  });

  it('recognizes and round-trips a server in a subdirectory with a distinct login and user ID', () => {
    const url =
      'webdav://cloud.example.com:80/owncloud/remote.php/dav/files/ldap%2Fid/back%20ups' +
      '?use-ssl=true&auth-username=jane&auth-password=secret';
    expect(getConfigurationByUrl(url)).toBe(nextcloud);
    const fields = fromTargetPath(url)!;
    expect(fields.custom).toMatchObject({ installationPath: 'owncloud', userId: 'ldap/id', path: 'back ups' });
    expect(fields.dynamic['auth-username']).toBe('jane');
    expect(toTargetPath(fields)).toBe(url);
  });

  it.each([
    'webdav://example.com/other/folder',
    'webdav://example.com/remote.php/dav/files/',
    'sftp://example.com/remote.php/dav/files/jane/',
  ])('keeps the normal provider for %s', (url) => {
    expect(getConfigurationByUrl(url).customKey).toBeUndefined();
  });

  it('fills the fields from the personal WebDAV URL and saves an ordinary WebDAV connection', () => {
    const draft = nextcloud.mapper.default!('');
    const session = new DestinationEditSession();
    const fields = session.load(draft);
    expect(fields.dynamic['use-ssl']).toBe('true');
    expect(
      nextcloud.customFields!['server'].onPaste!(
        'https://cloud.example.com:8443/owncloud/remote.php/dav/files/jane%40example.com/Daily%20backups',
        fields
      )
    ).toBe(true);
    expect(fields.custom).toMatchObject({
      server: 'cloud.example.com',
      port: '8443',
      installationPath: 'owncloud',
      userId: '',
      path: 'Daily backups',
    });
    expect(fields.dynamic['auth-username']).toBe('jane@example.com');
    fields.dynamic['auth-password'] = 'app password';
    expect(session.commit(fields)).toBe(
      'webdav://cloud.example.com:8443/owncloud/remote.php/dav/files/jane%40example.com/Daily%20backups' +
        '?use-ssl=true&auth-username=jane%40example.com&auth-password=app%20password'
    );
  });

  it('preserves the login and password when a pasted URL supplies a different user ID', () => {
    const fields = { custom: {}, advanced: {}, dynamic: { 'auth-username': 'login', 'auth-password': 'secret' } };
    const paste = nextcloud.customFields!['server'].onPaste!;
    expect(paste('https://cloud.example.com/remote.php/dav/files/ldap-id/', fields)).toBe(true);
    expect(fields.custom).toMatchObject({ server: 'cloud.example.com', userId: 'ldap-id', path: '' });
    expect(fields.dynamic).toMatchObject({ 'auth-username': 'login', 'auth-password': 'secret', 'use-ssl': 'true' });
    expect(paste('https://other.example.com/unrelated/', fields)).toBe(false);
    expect(fields.custom).toMatchObject({ server: 'cloud.example.com' });
  });

  it('keeps the provider and field values while the URL is still incomplete', () => {
    const session = new DestinationEditSession();
    const fields = session.load(nextcloud.mapper.default!(''));
    fields.custom['server'] = 'cloud.example.com';
    fields.custom['path'] = 'Backups';
    const draft = session.commit(fields)!;
    expect(getConfigurationByUrl(draft)).toBe(nextcloud);
    const reopened = session.load(draft);
    expect(reopened.custom).toMatchObject({ server: 'cloud.example.com', path: 'Backups' });
    reopened.dynamic['auth-username'] = 'jane';
    expect(session.commit(reopened)).toBe(
      'webdav://cloud.example.com/remote.php/dav/files/jane/Backups?use-ssl=true&auth-username=jane'
    );
  });
});
