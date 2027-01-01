import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { EMPTY, of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackupDto, DuplicatiServer, SystemInfoDto } from '../core/openapi';
import { TimespanLiteralsService } from '../core/services/timespan-literals.service';
import { ConnectionStringsState } from '../core/states/connection-strings.state';
import { SysinfoState } from '../core/states/sysinfo.state';
import { ServerSettingsService } from '../settings/server-settings.service';
import { BackupState } from './backup.state';

describe('backup save lifecycle', () => {
  let state: BackupState;
  const systemInfo = signal<SystemInfoDto | null>(null);
  let response: Subject<any>;
  let connection: Subject<any>;
  const open = vi.fn((_component: unknown, _options: { closed: (confirmed: boolean) => void }) => {});
  const create = vi.fn();
  const update = vi.fn();
  const saveConnection = vi.fn();
  const reload = vi.fn();
  const navigate = vi.fn();
  function status() {
    return (state as unknown as { saveState?: () => { status: string } }).saveState?.().status;
  }
  beforeEach(() => {
    vi.clearAllMocks();
    systemInfo.set(null);
    response = new Subject();
    connection = new Subject();
    create.mockReturnValue(response);
    update.mockReturnValue(response);
    saveConnection.mockReturnValue(connection);
    navigate.mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        BackupState,
        { provide: Router, useValue: { navigate } },
        { provide: SysinfoState, useValue: { systemInfo, hasBackupRunAfter: signal(false) } },
        { provide: ShipDialogService, useValue: { open } },
        { provide: DuplicatiServer, useValue: { postApiV1Backups: create, putApiV1BackupById: update } },
        { provide: ServerSettingsService, useValue: {} },
        { provide: TimespanLiteralsService, useValue: { fromString: () => null } },
        { provide: ConnectionStringsState, useValue: { destinations: signal([]), save: saveConnection, reload } },
      ],
    });
    state = TestBed.inject(BackupState);
    state.backupId.set('new');
    state.generalForm.patchValue({ name: 'Original name', encryption: '-' });
    state.sourcePath.set('/source/');
    state.scheduleForm.autoRun().value.set(false);
    state.setTargetUrl('file:///backup');
    TestBed.tick();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    response.complete();
    connection.complete();
  });

  it('omits unchanged tags and sends both replacement tags and an empty list on later saves', () => {
    state.backupId.set('42');
    state.submit(true);
    expect(update.mock.calls[0][0].body.Backup).not.toHaveProperty('Tags');
    response.next({});
    response.complete();

    response = new Subject();
    update.mockReturnValue(response);
    state.tags.set(['Archive', 'Daily']);
    state.submit(true);
    expect(update.mock.calls[1][0].body.Backup.Tags).toEqual(['Archive', 'Daily']);
    response.next({});
    response.complete();

    response = new Subject();
    update.mockReturnValue(response);
    state.tags.set([]);
    state.submit(true);
    expect(update.mock.calls[2][0].body.Backup.Tags).toEqual([]);
  });

  it('blocks saving a value outside a server-advertised range and accepts the inclusive bound', () => {
    systemInfo.set({
      Options: [{ Name: 'new-decimal-option', Type: 'Decimal', ValueRange: { Minimum: '0', Maximum: '100' } }],
    } as SystemInfoDto);
    state.settings.set([{ Name: '--new-decimal-option', Value: '150' }]);

    expect(state.validateBeforeSubmit()).toBe('options');
    state.submit();
    expect(create).not.toHaveBeenCalled();

    state.settings.set([{ Name: '--new-decimal-option', Value: '100' }]);
    state.submit();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each(['', '0GB', '-1GB'])('rejects an enabled invalid backup size limit (%s) before saving', (value) => {
    state.optionsForm.keepSize().value.set(value);
    expect(state.validateBeforeSubmit()).toBe('options');
    state.submit();
    expect(create).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        data: expect.objectContaining({ message: expect.stringContaining('positive backup size limit') }),
      })
    );
  });

  it('sends the backup size limit together with the selected version retention', () => {
    state.optionsForm.keepSize().value.set('20GB');
    state.optionsForm.backupRetention().value.set('versions');
    state.optionsForm.backupRetentionVersions().value.set(3);
    state.submit();
    expect(create.mock.calls[0][0].body.Backup.Settings).toEqual(
      expect.arrayContaining([
        { Name: '--keep-size', Value: '20GB' },
        { Name: 'keep-versions', Value: '3' },
      ])
    );
  });

  it('sends a chosen existing database only for the matching new destination', () => {
    state.reusedDatabase.set({ url: 'file:///backup', path: '/shared.sqlite' });
    state.submit();
    expect(create.mock.calls[0][0].body.Backup.DBPath).toBe('/shared.sqlite');
    expect(create.mock.calls[0][0].query).toEqual({ existingdb: true });
    response.next({ ID: '42' });
    state.setTargetUrl('file:///other');
    state.submit();
    expect(create.mock.calls[1][0].body.Backup.DBPath).toBeUndefined();
    expect(create.mock.calls[1][0].query).toBeUndefined();
  });

  it('keeps the database of an imported configuration also when the destination is edited', () => {
    state.backupId.set('draft-id');
    state.isDraft.set(true);
    state.storeImportedDatabase({ DBPath: '/custom.sqlite', OperationType: 'Backup' } as BackupDto);
    state.setTargetUrl('file:///other');
    state.submit();
    expect(create.mock.calls[0][0].body.Backup.DBPath).toBe('/custom.sqlite');
    expect(create.mock.calls[0][0].query).toEqual({ existingdb: true });
  });

  it('starts with a new database when the imported configuration has none or its operation is changed', () => {
    state.backupId.set('draft-id');
    state.isDraft.set(true);
    state.storeImportedDatabase({ DBPath: '/custom.sqlite', OperationType: 'Backup' } as BackupDto);
    state.operationType.set('Sync');
    state.submit();
    expect(create.mock.calls[0][0].body.Backup.DBPath).toBeUndefined();
    expect(create.mock.calls[0][0].query).toBeUndefined();
    response.next({ ID: '42' });

    state.backupId.set('draft-id');
    state.isDraft.set(true);
    state.operationType.set('Backup');
    state.storeImportedDatabase({ DBPath: null } as BackupDto);
    expect(state.reusedDatabase()).toBeNull();
  });

  it('does not reuse a versioned database after switching the new job to Sync', () => {
    state.reusedDatabase.set({ url: 'file:///backup', path: '/shared.sqlite' });
    state.operationType.set('Sync');
    state.submit();
    expect(create.mock.calls[0][0].body.Backup.DBPath).toBeUndefined();
    expect(create.mock.calls[0][0].query).toBeUndefined();
  });

  it('asks before creating an unencrypted remote backup and permits cancellation or explicit confirmation', () => {
    state.setTargetUrl('s3://bucket/backup');
    state.submit();
    state.submit();
    expect(open).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    open.mock.calls[0][1].closed(false);
    expect(create).not.toHaveBeenCalled();
    state.submit();
    open.mock.calls[1][1].closed(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('does not use a confirmation for a destination that was replaced while the dialog was open', () => {
    state.setTargetUrl('s3://bucket/first');
    state.submit();
    expect(open).toHaveBeenCalledOnce();
    state.setTargetUrl('s3://bucket/second');
    open.mock.calls[0][1].closed(true);
    expect(create).not.toHaveBeenCalled();
    state.submit();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it.each(['edit', 'encrypted', 'sync'])('does not prompt for %s saves', (kind) => {
    state.setTargetUrl('s3://bucket/backup');
    if (kind === 'edit') state.backupId.set('42');
    if (kind === 'encrypted')
      state.generalForm.patchValue({ encryption: 'aes', password: 'secret', repeatPassword: 'secret' });
    if (kind === 'sync') state.operationType.set('Sync');
    state.submit();
    expect(open).not.toHaveBeenCalled();
    expect(kind === 'edit' ? update : create).toHaveBeenCalledOnce();
  });

  it('allows only one save while pending, and exits only once', () => {
    state.submit();
    state.submit();
    expect(create).toHaveBeenCalledTimes(1);
    expect(state.isSubmitting()).toBe(true);
    response.next({ ID: '42' });
    response.next({ ID: '42' });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(state.isSubmitting()).toBe(false);
    expect(status()).toBe('success');
  });
  it('saves the input snapshot taken before waiting for a connection string', () => {
    state.toggleSaveConnectionString(0);
    state.submit(true);
    expect(saveConnection.mock.calls[0][1]).not.toHaveProperty('BackupId');
    state.generalForm.controls.name.setValue('Edited while waiting');
    state.sourcePath.set('/later/');
    connection.next({ Data: { ID: 8 } });
    connection.complete();
    expect(create.mock.calls[0][0].body.Backup).toMatchObject({
      Name: 'Original name',
      Sources: ['/source/'],
      ConnectionStringID: 8,
    });
    response.next({ ID: '42' });
    expect(state.generalForm.controls.name.value).toBe('Edited while waiting');
    expect(navigate).not.toHaveBeenCalled();
  });
  it('assigns different connection-string names to destinations of the same type saved together', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      state.backupId.set('42');
      state.addTargetUrl('file:///secondary', null, 'secondary');
      state.toggleSaveConnectionString(0);
      state.toggleSaveConnectionString(1);
      saveConnection.mockReturnValueOnce(of({ Data: { ID: 8 } })).mockReturnValueOnce(of({ Data: { ID: 9 } }));

      state.submit(true);

      expect(saveConnection).toHaveBeenCalledTimes(2);
      const [primary, secondary] = saveConnection.mock.calls.map(([, body]) => body);
      expect(primary.BaseUrl).toBe('file:///backup');
      expect(secondary.BaseUrl).toBe('file:///secondary');
      expect(primary.Name).not.toBe(secondary.Name);
      expect(update.mock.calls[0][0].body.Backup).toMatchObject({
        ConnectionStringID: 8,
        AdditionalTargetURLs: [expect.objectContaining({ ConnectionStringID: 9 })],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('identifies the existing backup when saving either masked destination as a connection string', () => {
    state.backupId.set('42');
    const primary = 'webdavs://primary.example.invalid/archive?auth-password=***';
    const secondary = 'webdavs://secondary.example.invalid/archive?auth-password=***';
    state.setTargetUrl(primary);
    state.addTargetUrl(secondary, null, 'secondary');
    state.toggleSaveConnectionString(0);
    state.toggleSaveConnectionString(1);

    state.submit(true);

    expect(saveConnection.mock.calls).toEqual([
      ['new', expect.objectContaining({ BackupId: '42', BaseUrl: primary })],
      ['new', expect.objectContaining({ BackupId: '42', BaseUrl: secondary })],
    ]);
  });

  it('omits the backup ID when saving a draft as a new backup', () => {
    state.backupId.set('42');
    state.isDraft.set(true);
    state.toggleSaveConnectionString(0);

    state.submit(true);

    expect(saveConnection).toHaveBeenCalledOnce();
    expect(saveConnection.mock.calls[0][1]).not.toHaveProperty('BackupId');
  });

  it('keeps inputs on failure and allows an explicit retry', () => {
    state.submit();
    response.error(new Error('save failed'));
    expect(status()).toBe('error');
    expect(state.isSubmitting()).toBe(false);
    expect(state.generalForm.controls.name.value).toBe('Original name');
    expect(navigate).not.toHaveBeenCalled();
    create.mockReturnValue(of({ ID: '42' }));
    state.submit();
    expect(create).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledTimes(1);
  });
  it('does not save the backup after connection-string failure and can retry', () => {
    state.toggleSaveConnectionString(0);
    state.submit();
    connection.error(new Error('connection save failed'));
    expect(status()).toBe('error');
    expect(create).not.toHaveBeenCalled();
    expect(state.isSubmitting()).toBe(false);
    saveConnection.mockReturnValue(of({ Data: { ID: 9 } }));
    state.submit(true);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('ignores late responses after leaving the editor', () => {
    state.submit();
    state.exit(false);
    expect(response.observed).toBe(false);
    response.next({ ID: '42' });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(state.isSubmitting()).toBe(false);
    expect(status()).toBe('cancelled');
  });
  it('unsubscribes on destruction without navigating or resetting the inputs', () => {
    state.submit();
    TestBed.resetTestingModule();
    expect(response.observed).toBe(false);
    response.next({ ID: '42' });
    expect(navigate).not.toHaveBeenCalled();
    expect(state.generalForm.controls.name.value).toBe('Original name');
    expect(state.isSubmitting()).toBe(false);
    expect(status()).toBe('cancelled');
  });
  it('does not apply an old connection result to a changed URL', () => {
    state.toggleSaveConnectionString(0);
    state.submit();
    state.updateTargetUrl(0, 'file:///other', null, null);
    connection.next({ Data: { ID: 8 } });
    connection.complete();
    expect(create).not.toHaveBeenCalled();
    expect(state.targetUrls()[0]).toMatchObject({ url: 'file:///other', connectionStringId: null });
    expect(reload).not.toHaveBeenCalled();
    expect(status()).toBe('cancelled');
  });
  it('cancels immediately when a destination changes, without waiting for a response', () => {
    state.toggleSaveConnectionString(0);
    state.submit();
    state.setTargetUrl('file:///other');
    TestBed.tick();
    expect(connection.observed).toBe(false);
    expect(state.isSubmitting()).toBe(false);
    expect(status()).toBe('cancelled');
  });
  it('does not navigate when the response belongs to a previous backup', () => {
    state.submit();
    state.backupId.set('other' as 'string');
    response.next({ ID: '42' });
    expect(navigate).not.toHaveBeenCalled();
    expect(state.generalForm.controls.name.value).toBe('Original name');
    expect(status()).toBe('cancelled');
  });
  it('settles an empty response as cancelled rather than successful', () => {
    create.mockReturnValue(EMPTY);
    state.submit();
    expect(state.isSubmitting()).toBe(false);
    expect(status()).toBe('cancelled');
    expect(navigate).not.toHaveBeenCalled();
  });
  it('updates an existing backup without resetting or exiting during autosave', () => {
    state.backupId.set('42' as 'string');
    state.submit(true);
    response.next({});
    expect(update.mock.calls[0][0].path).toEqual({ id: '42' });
    expect(create).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(state.generalForm.controls.name.value).toBe('Original name');
    expect(status()).toBe('success');
  });
  it('reuses the connection ID on retry when only the backup save failed', () => {
    state.toggleSaveConnectionString(0);
    state.submit();
    connection.next({ Data: { ID: 8 } });
    connection.complete();
    response.error(new Error('backup save failed'));
    expect(state.targetUrls()[0].connectionStringId).toBe(8);
    create.mockReturnValue(of({ ID: '42' }));
    state.submit(true);
    expect(saveConnection).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[1][0].body.Backup.ConnectionStringID).toBe(8);
    expect(status()).toBe('success');
  });
  it('migrates legacy client options in the primary and secondary S3 URLs on save', () => {
    state.backupId.set('42');
    state.setTargetUrl('s3://primary?s3-client=minio');
    state.addTargetUrl('s3://secondary?s3-client=minio&list-api-version=v1', null, 'secondary');
    update.mockReturnValue(of({}));

    state.submit(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].body.Backup).toMatchObject({
      TargetURL: 's3://primary?s3-list-api-version=v2',
      AdditionalTargetURLs: [{ TargetUrl: 's3://secondary?list-api-version=v1', UrlKey: 'secondary' }],
    });
  });

  it('sends an empty additional destinations list after removing the last one from an existing backup', () => {
    state.backupId.set('42');
    state.addTargetUrl('file:///secondary', null, 'secondary');
    update.mockReturnValue(of({}));

    state.submit(true);
    expect(update.mock.calls[0][0].body.Backup.AdditionalTargetURLs).toEqual([
      { TargetUrl: 'file:///secondary', UrlKey: 'secondary' },
    ]);

    state.removeTargetUrl(1);
    state.submit(true);
    expect(update.mock.calls[1][0].body.Backup.AdditionalTargetURLs).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([false, true])('creates a backup without secondary destinations (draft: %s)', (draft) => {
    if (draft) {
      state.backupId.set('draft');
      state.isDraft.set(true);
    }
    state.submit(true);
    expect(create.mock.calls[0][0].body.Backup.TargetURL).toBe('file:///backup');
    expect(create.mock.calls[0][0].body.Backup.AdditionalTargetURLs).toBeUndefined();
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps draft metadata and additional destinations in the submitted snapshot', () => {
    state.backupId.set('draft' as 'string');
    state.isDraft.set(true);
    state.backupMetadata.set({ Created: 'original' });
    state.updateTargetUrl(0, 'file:///backup', 7, null);
    state.addTargetUrl('webdav://example/second', 8, 'secondary');
    state.submit(true);
    expect(create.mock.calls[0][0].body.Backup).toMatchObject({
      ConnectionStringID: 7,
      Metadata: { Created: 'original' },
      AdditionalTargetURLs: [{ TargetUrl: 'webdav://example/second', ConnectionStringID: 8, UrlKey: 'secondary' }],
    });
    expect(update).not.toHaveBeenCalled();
    response.next({ ID: '42' });
    expect(status()).toBe('success');
    expect(navigate).not.toHaveBeenCalled();
  });
  it('does not report a stale connection error for a changed URL', () => {
    state.toggleSaveConnectionString(0);
    state.submit();
    state.updateTargetUrl(0, 'file:///other', null, null);
    connection.error(new Error('old URL failed'));
    expect(status()).toBe('cancelled');
    expect(create).not.toHaveBeenCalled();
    expect(state.isSubmitting()).toBe(false);
  });

  it.each([
    { Mode: 'inline', Interval: null, Options: { 'future-option': true } },
    { Mode: 'interval', Interval: '2D3h', Options: { 'dst-options': { retries: 2 } } },
    { Mode: 'counting', Interval: null, Options: { count: 4, 'future-option': true } },
  ])('round-trips secondary synchronization metadata: $Mode', (sync) => {
    state.mapDestinationToForm({
      TargetURL: 'file:///primary',
      AdditionalTargetURLs: [{ TargetUrl: 'file:///secondary', ConnectionStringID: 8, UrlKey: 'second', ...sync }],
    } as unknown as BackupDto);
    state.submit(true);
    expect(create.mock.calls[0][0].body.Backup.AdditionalTargetURLs).toEqual([
      { TargetUrl: 'file:///secondary', ConnectionStringID: 8, UrlKey: 'second', ...sync },
    ]);
  });

  it.each([0, -1, 1.5, '3', null, 2147483648])('does not save an invalid synchronization count %s', (count) => {
    state.addTargetUrl('file:///secondary', null, null);
    state.targetUrls.update((targets) =>
      targets.map((target, index) => (index === 1 ? { ...target, mode: 'counting', options: { count } } : target))
    );
    expect(state.validateBeforeSubmit()).toBe('destination');
    state.submit(true);
    expect(create).not.toHaveBeenCalled();
  });

  it.each(['', '0s', '-1h', 'nonsense', '1.5h', '7.00:00:00', '30000Y-29999Y'])(
    'does not save an invalid synchronization interval %s',
    (interval) => {
      state.addTargetUrl('file:///secondary', null, null);
      state.targetUrls.update((targets) =>
        targets.map((target, index) => (index === 1 ? { ...target, mode: 'interval', interval } : target))
      );
      expect(state.validateBeforeSubmit()).toBe('destination');
      state.submit(true);
      expect(create).not.toHaveBeenCalled();
    }
  );

  it.each(['7D', '1D2h', ' 2h30m ', '3600'])('accepts a positive interval in server format: %s', (interval) => {
    state.addTargetUrl('file:///secondary', null, null);
    state.targetUrls.update((targets) =>
      targets.map((target, index) => (index === 1 ? { ...target, mode: 'interval', interval } : target))
    );
    expect(state.validateBeforeSubmit()).toBe('');
    state.submit(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending save if secondary synchronization settings change', () => {
    state.addTargetUrl('file:///secondary', null, null);
    state.toggleSaveConnectionString(0);
    state.submit(true);
    state.targetUrls.update((targets) =>
      targets.map((target, index) => (index === 1 ? { ...target, mode: 'counting', options: { count: 3 } } : target))
    );
    connection.next({ Data: { ID: 8 } });
    connection.complete();
    expect(create).not.toHaveBeenCalled();
    expect(status()).toBe('cancelled');
  });
});
