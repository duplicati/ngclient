import { describe, expect, it } from 'vitest';
import { DestinationEditSession } from './destination-edit-session';
import {
  fromTargetPath,
  getConfigurationByKey,
  getConfigurationByUrl,
  toTargetPath,
} from './destination.config-utilities';

describe('Yandex Disk destination', () => {
  it.each([
    ['', ''],
    ['Backups', 'Backups'],
    ['Daily backups/日本語', 'Daily%20backups/%E6%97%A5%E6%9C%AC%E8%AA%9E'],
  ])('round-trips folder %j with SSL enabled', (path, encoded) => {
    const fields = {
      destinationType: 'yandex',
      custom: { path },
      advanced: { 'use-ssl': 'false' },
      dynamic: { 'auth-username': 'alice+backup', 'auth-password': 'a+b&%' },
    };
    const url = toTargetPath(fields);
    expect(url).toBe(
      'webdav://webdav.yandex.ru/' + encoded + '?use-ssl=true&auth-username=alice%2Bbackup&auth-password=a%2Bb%26%25'
    );
    expect(fromTargetPath(url)).toEqual({
      ...fields,
      advanced: {},
    });
  });

  it.each(['WEBDAV.YANDEX.RU', 'webdav.Yandex.COM'])('recognizes an existing URL on %s', (host) => {
    const fields = fromTargetPath(`webdav://${host}:443/Folder?auth-username=alice&auth-password=application`)!;
    expect(fields.destinationType).toBe('yandex');
    expect(toTargetPath(fields)).toBe(
      'webdav://webdav.yandex.ru/Folder?use-ssl=true&auth-username=alice&auth-password=application'
    );
  });

  it('keeps an ordinary WebDAV URL in the generic editor', () => {
    const url = 'webdav://webdav.yandex.ru.example.com/Backups?use-ssl=true';
    expect(getConfigurationByUrl(url).displayName).toBe('WebDAV');
    expect(fromTargetPath(url)?.destinationType).toBe('webdav');
  });

  it('keeps the preset and folder while credentials are still blank', () => {
    const session = new DestinationEditSession();
    const fields = session.load(getConfigurationByKey('yandex').mapper.default!(''));
    fields.custom['path'] = 'Draft folder';
    const draft = session.commit(fields)!;
    expect(getConfigurationByUrl(draft).customKey).toBe('yandex');
    expect(session.load(draft).custom).toEqual({ path: 'Draft folder' });
  });
});
