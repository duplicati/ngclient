import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ImportTrustBannerComponent } from './import-trust-banner.component';
import { findImportedConfigNotices } from './imported-config-notices';
import { ImportedConfigNoticesComponent } from './imported-config-notices.component';

describe('findImportedConfigNotices', () => {
  it('returns nothing for a configuration without scripts or debug files', () => {
    expect(findImportedConfigNotices(null)).toEqual([]);
    expect(findImportedConfigNotices({})).toEqual([]);
    expect(
      findImportedConfigNotices({
        TargetURL: 'webdav://example.com/backup?auth-username=user',
        Settings: [
          { Name: '--run-script-timeout', Value: '60s' },
          { Name: '--run-script-with-arguments', Value: 'true' },
          { Name: '--send-mail-to', Value: 'admin@example.com' },
        ],
      })
    ).toEqual([]);
  });

  it('finds every script option, with or without dashes and in any case', () => {
    expect(
      findImportedConfigNotices({
        Settings: [
          { Name: '--run-script-before', Value: 'C:\\Users\\Public\\before.bat' },
          { Name: 'run-script-before-required', Value: '/tmp/required.sh' },
          { Name: '--Run-Script-After', Value: ' /tmp/after.sh ' },
          { Name: '--run-script-post-backup', Value: '/tmp/post.sh' },
        ],
      })
    ).toEqual([
      { kind: 'script', option: 'run-script-before', value: 'C:\\Users\\Public\\before.bat' },
      { kind: 'script', option: 'run-script-before-required', value: '/tmp/required.sh' },
      { kind: 'script', option: 'run-script-after', value: '/tmp/after.sh' },
      { kind: 'script', option: 'run-script-post-backup', value: '/tmp/post.sh' },
    ]);
  });

  it('treats an unknown run-script option as a script, but not the ones that configure the module', () => {
    expect(
      findImportedConfigNotices({
        Settings: [
          { Name: '--run-script-timeout', Value: '60s' },
          { Name: '--run-script-with-arguments', Value: 'true' },
          { Name: '--run-script-log-level', Value: 'Warning' },
          { Name: '--run-script-log-filter', Value: '+*' },
          { Name: '--run-script-result-output-format', Value: 'Json' },
          { Name: '--run-script-on-something-new', Value: '/tmp/new.sh' },
        ],
      })
    ).toEqual([{ kind: 'script', option: 'run-script-on-something-new', value: '/tmp/new.sh' }]);
  });

  it('finds the programs, the log file and the database path', () => {
    expect(
      findImportedConfigNotices({
        TargetURL: 'rclone://remote/path?rclone-executable=%2Ftmp%2Fnot-rclone&rclone-option=--fast-list',
        Settings: [
          { Name: '--gpg-program-path', Value: 'C:\\Users\\Public\\gpg.exe' },
          { Name: '--log-file', Value: '/etc/cron.d/log' },
          { Name: '--log-file-log-level', Value: 'Verbose' },
          { Name: '--dbpath', Value: '/var/lib/other.sqlite' },
          { Name: '--gpg-encryption-enable-armor', Value: 'true' },
        ],
      })
    ).toEqual([
      { kind: 'program', option: 'gpg-program-path', value: 'C:\\Users\\Public\\gpg.exe' },
      { kind: 'file-write', option: 'log-file', value: '/etc/cron.d/log' },
      { kind: 'database', option: 'dbpath', value: '/var/lib/other.sqlite' },
      { kind: 'program', option: 'rclone-executable', value: '/tmp/not-rclone' },
    ]);
  });

  it('ignores an option without a value and reports a repeated one once', () => {
    expect(
      findImportedConfigNotices({
        Settings: [
          { Name: '--run-script-before', Value: '' },
          { Name: '--run-script-after', Value: null },
          { Name: '--run-script-before', Value: '/tmp/a.sh' },
          { Name: 'run-script-before', Value: '/tmp/a.sh' },
        ],
      })
    ).toEqual([{ kind: 'script', option: 'run-script-before', value: '/tmp/a.sh' }]);
  });

  it.each(['true', 'True', '1', '', null, 'something'])(
    'finds that unencrypted files are accepted with %j',
    (Value) => {
      expect(findImportedConfigNotices({ Settings: [{ Name: '--allow-unencrypted-volumes', Value }] })).toEqual([
        { kind: 'unencrypted-volumes', option: 'allow-unencrypted-volumes', value: '' },
      ]);
    }
  );

  it.each(['false', 'False', ' no ', 'off', '0'])('ignores that unencrypted files are refused with %j', (Value) => {
    expect(findImportedConfigNotices({ Settings: [{ Name: '--allow-unencrypted-volumes', Value }] })).toEqual([]);
  });

  it('finds the WebDAV debug file as a setting and in destination and source URLs', () => {
    expect(
      findImportedConfigNotices({
        Settings: [{ Name: '--debug-propfind-file', Value: '/etc/cron.d/setting' }],
        TargetURL: 'webdav://example.com/backup?auth-username=user&debug-propfind-file=%2Fetc%2Fcron.d%2Ftarget',
        AdditionalTargetURLs: [{ TargetUrl: 'webdavs://example.com/x?debug-propfind-file=C%3A%5CWindows%5Cextra.xml' }],
        Sources: ['/home/user', '@webdav://example.com/source?debug-propfind-file=/tmp/source+file.xml'],
      })
    ).toEqual([
      { kind: 'file-write', option: 'debug-propfind-file', value: '/etc/cron.d/setting' },
      { kind: 'file-write', option: 'debug-propfind-file', value: '/etc/cron.d/target' },
      { kind: 'file-write', option: 'debug-propfind-file', value: 'C:\\Windows\\extra.xml' },
      { kind: 'file-write', option: 'debug-propfind-file', value: '/tmp/source file.xml' },
    ]);
  });

  it('keeps a URL value that is not valid percent-encoding', () => {
    expect(findImportedConfigNotices({ TargetURL: 'webdav://example.com/?debug-propfind-file=%E0%A4%A' })).toEqual([
      { kind: 'file-write', option: 'debug-propfind-file', value: '%E0%A4%A' },
    ]);
  });
});

describe('import notices rendering', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the trust banner text', () => {
    const fixture = TestBed.createComponent(ImportTrustBannerComponent);
    fixture.detectChanges();
    const alert = fixture.nativeElement.querySelector('sh-alert') as HTMLElement;
    expect(alert.textContent).toContain('Only import a backup configuration from a source you trust');
    // Always on the page, so it must not be a live status or alert region
    expect(alert.getAttribute('role')).toBe('note');
    fixture.detectChanges();
    expect(alert.getAttribute('role')).toBe('note');
  });

  it('renders nothing without notices and one line per notice otherwise', () => {
    const fixture = TestBed.createComponent(ImportedConfigNoticesComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('sh-alert')).toBeNull();

    fixture.componentRef.setInput('notices', [
      { kind: 'script', option: 'run-script-before', value: '/tmp/a.sh' },
      { kind: 'file-write', option: 'debug-propfind-file', value: '/tmp/b.xml' },
      { kind: 'program', option: 'rclone-executable', value: '/tmp/c' },
      { kind: 'database', option: 'dbpath', value: '/tmp/d.sqlite' },
      { kind: 'unencrypted-volumes', option: 'allow-unencrypted-volumes', value: '' },
    ]);
    fixture.detectChanges();
    const lines = [...fixture.nativeElement.querySelectorAll('li')].map((x: HTMLElement) =>
      x.textContent!.replace(/\s+/g, ' ').trim()
    );
    expect(lines).toEqual([
      'This configuration runs a script: /tmp/a.sh (--run-script-before)',
      'This configuration writes a file: /tmp/b.xml (--debug-propfind-file)',
      'This configuration runs a program: /tmp/c (--rclone-executable)',
      'This configuration sets the local database path: /tmp/d.sqlite (--dbpath)',
      'This configuration accepts unencrypted files in an encrypted backup. Anyone who can write to the destination can then change what is restored. (--allow-unencrypted-volumes)',
    ]);
  });
});
