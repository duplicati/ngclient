import { describe, expect, it } from 'vitest';
import { SettingDto } from '../core/openapi';
import { isBackupPassphraseMissing, resolveBackupEncryptionSettings } from './backup-encryption-settings';

const settings = (values: Array<[string, string]>) => values.map(([Name, Value]) => ({ Name, Value }) as SettingDto);

describe('resolveBackupEncryptionSettings', () => {
  it('resolves encryption settings without option prefixes', () => {
    expect(
      resolveBackupEncryptionSettings(
        settings([
          ['encryption-module', 'aes'],
          ['passphrase', 'secret'],
        ])
      )
    ).toEqual({
      encryptionDisabled: false,
      encryptionModule: 'aes',
      passphrase: 'secret',
    });
  });

  it('normalizes option prefixes and casing', () => {
    expect(
      resolveBackupEncryptionSettings(
        settings([
          ['--Encryption-Module', 'aes'],
          ['--PASSPHRASE', 'secret'],
        ])
      )
    ).toEqual({
      encryptionDisabled: false,
      encryptionModule: 'aes',
      passphrase: 'secret',
    });
  });

  it.each(['true', 'TRUE', '1', 'yes', 'on'])('recognizes %s as disabling encryption', (value) => {
    expect(resolveBackupEncryptionSettings(settings([['--no-encryption', value]])).encryptionDisabled).toBe(true);
  });

  it('does not disable encryption for an explicit false value', () => {
    expect(
      resolveBackupEncryptionSettings(
        settings([
          ['--no-encryption', 'false'],
          ['encryption-module', 'aes'],
        ])
      )
    ).toMatchObject({
      encryptionDisabled: false,
      encryptionModule: 'aes',
    });
  });

  it('reads a passphrase without an encryption module as the default module', () => {
    expect(resolveBackupEncryptionSettings(settings([['passphrase', 'secret']]))).toEqual({
      encryptionDisabled: false,
      encryptionModule: 'aes',
      passphrase: 'secret',
    });
  });

  it('does not add a module when encryption is disabled or there is no passphrase', () => {
    expect(
      resolveBackupEncryptionSettings(
        settings([
          ['--no-encryption', 'true'],
          ['passphrase', 'secret'],
        ])
      ).encryptionModule
    ).toBe('');
    expect(resolveBackupEncryptionSettings(settings([])).encryptionModule).toBe('');
  });
});

describe('isBackupPassphraseMissing', () => {
  it('finds an encrypted backup with an empty or absent passphrase', () => {
    expect(
      isBackupPassphraseMissing(
        settings([
          ['encryption-module', 'aes'],
          ['passphrase', ''],
        ])
      )
    ).toBe(true);
    expect(isBackupPassphraseMissing(settings([['passphrase', '']]))).toBe(true);
    expect(isBackupPassphraseMissing(settings([['encryption-module', 'aes']]))).toBe(true);
  });

  it('accepts a stored passphrase, including the masked value the server returns', () => {
    expect(
      isBackupPassphraseMissing(
        settings([
          ['encryption-module', 'aes'],
          ['passphrase', '***************'],
        ])
      )
    ).toBe(false);
  });

  it('ignores backups without encryption and GPG backups that use a public key', () => {
    expect(
      isBackupPassphraseMissing(
        settings([
          ['--no-encryption', 'true'],
          ['passphrase', ''],
        ])
      )
    ).toBe(false);
    expect(
      isBackupPassphraseMissing(
        settings([
          ['encryption-module', 'gpg'],
          ['--gpg-encryption-command', '--encrypt'],
        ])
      )
    ).toBe(false);
  });
});
