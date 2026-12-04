import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackupDto, DuplicatiServer, ScheduleDto } from '../core/openapi';
import { TimespanLiteralsService } from '../core/services/timespan-literals.service';
import { ConnectionStringsState } from '../core/states/connection-strings.state';
import { SysinfoState } from '../core/states/sysinfo.state';
import { ServerSettingsService } from '../settings/server-settings.service';
import { BackupState } from './backup.state';

describe('BackupState', () => {
  let state: BackupState;
  let hasMakePrimaryDestination: ReturnType<typeof signal<boolean>>;
  let postMakePrimary: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    hasMakePrimaryDestination = signal(true);
    postMakePrimary = vi.fn(() => of(undefined));
    TestBed.configureTestingModule({
      providers: [
        BackupState,
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: SysinfoState, useValue: { systemInfo: signal(null), hasMakePrimaryDestination } },
        { provide: ShipDialogService, useValue: {} },
        { provide: DuplicatiServer, useValue: { postApiV1BackupByIdMakePrimary: postMakePrimary } },
        { provide: ServerSettingsService, useValue: {} },
        { provide: TimespanLiteralsService, useValue: { fromString: () => ({ value: 1, unit: 'D' }) } },
        { provide: ConnectionStringsState, useValue: { destinations: signal([]) } },
      ],
    });

    state = TestBed.inject(BackupState);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    TestBed.resetTestingModule();
  });

  it('assigns a distinct UI key to each loaded destination', () => {
    state.mapDestinationToForm({
      TargetURL: 'file://C:/backup',
      ConnectionStringID: -1,
      AdditionalTargetURLs: [
        {
          TargetUrl: 'webdav://example.com/backup',
          ConnectionStringID: -1,
          UrlKey: 'secondary',
          Mode: null,
          Options: null,
        },
      ],
    } as BackupDto);

    const [local, webdav] = state.targetUrls();

    expect(local.uiKey).toBeTruthy();
    expect(webdav.uiKey).toBeTruthy();
    expect(local.uiKey).not.toBe(webdav.uiKey);
  });

  it('preserves the UI key when a destination is updated', () => {
    state.addTargetUrl('webdav://example.com/backup', null, 'secondary');
    const originalKey = state.targetUrls()[0].uiKey;

    state.updateTargetUrl(0, 'webdav://example.com/updated', 42, 'secondary');
    state.toggleSaveConnectionString(0);

    expect(state.targetUrls()[0]).toMatchObject({
      uiKey: originalKey,
      url: 'webdav://example.com/updated',
      connectionStringId: 42,
      urlKey: 'secondary',
    });
  });

  it('retains synchronization settings and unknown options when loading and editing a secondary URL', () => {
    const options = { count: 3, 'future-option': { enabled: true } };
    state.mapDestinationToForm({
      TargetURL: 'file:///primary',
      AdditionalTargetURLs: [
        {
          TargetUrl: 'file:///secondary',
          ConnectionStringID: 8,
          UrlKey: 'second',
          Mode: 'interval',
          Interval: '2D',
          Options: options,
        },
      ],
    } as unknown as BackupDto);
    expect(state.targetUrls()[1]).toMatchObject({ mode: 'interval', interval: '2D', options });
    state.updateTargetUrl(1, 'file:///changed', 9, 'second');
    expect(state.targetUrls()[1]).toMatchObject({ mode: 'interval', interval: '2D', options });
    expect(options).toEqual({ count: 3, 'future-option': { enabled: true } });
  });

  it('makes a secondary destination the primary and hands its synchronization trigger to the old primary', () => {
    state.mapDestinationToForm({
      TargetURL: 'file:///primary',
      ConnectionStringID: 4,
      AdditionalTargetURLs: [
        { TargetUrl: 'file:///second', ConnectionStringID: -1, UrlKey: 'second', Mode: 'inline', Options: null },
        {
          TargetUrl: 'file:///third',
          ConnectionStringID: 8,
          UrlKey: 'third',
          Mode: 'counting',
          Interval: '2D',
          Options: { Count: 3, 'sync-database-path': '/third.sqlite' },
        },
      ],
    } as unknown as BackupDto);
    const [primary, second, third] = state.targetUrls();

    state.makePrimary(2);

    expect(state.targetUrls()).toEqual([
      { uiKey: third.uiKey, url: 'file:///third', connectionStringId: 8, urlKey: null, save: true },
      second,
      {
        uiKey: primary.uiKey,
        url: 'file:///primary',
        connectionStringId: 4,
        urlKey: 'third',
        save: true,
        mode: 'counting',
        interval: '2D',
        options: { count: 3 },
      },
    ]);

    state.makePrimary(0);
    state.makePrimary(3);
    expect(state.targetUrls()[0].url).toBe('file:///third');
  });

  describe('making a secondary destination of a saved backup the primary', () => {
    beforeEach(() => {
      state.backupId.set('7');
      state.mapDestinationToForm({
        TargetURL: 'file:///primary',
        AdditionalTargetURLs: [{ TargetUrl: 'file:///second', UrlKey: 'second', Mode: 'inline', Options: null }],
      } as unknown as BackupDto);
    });

    it('asks the server for the swap and then swaps in the form', () => {
      expect(state.canMakePrimary(0)).toBe(false);
      expect(state.canMakePrimary(1)).toBe(true);

      state.makePrimaryOnServer(1).subscribe();

      expect(postMakePrimary).toHaveBeenCalledWith({ path: { id: '7' }, query: { destination: 'second' } });
      expect(state.targetUrls().map((x) => [x.url, x.urlKey])).toEqual([
        ['file:///second', null],
        ['file:///primary', 'second'],
      ]);
    });

    it('is not offered for a destination that is not saved, a draft, or a server without the swap', () => {
      state.addTargetUrl('file:///unsaved', null, null);
      expect(state.canMakePrimary(2)).toBe(false);
      state.makePrimaryOnServer(2).subscribe();

      state.isDraft.set(true);
      expect(state.canMakePrimary(1)).toBe(false);
      state.isDraft.set(false);

      hasMakePrimaryDestination.set(false);
      expect(state.canMakePrimary(1)).toBe(false);
      state.makePrimaryOnServer(1).subscribe();

      expect(postMakePrimary).not.toHaveBeenCalled();
      expect(state.targetUrls()[0].url).toBe('file:///primary');
    });

    it('swaps a new backup in the form only', () => {
      state.backupId.set('new');
      state.addTargetUrl('file:///unsaved', null, null);

      expect(state.canMakePrimary(2)).toBe(true);
      state.makePrimaryOnServer(2).subscribe();
      expect(postMakePrimary).not.toHaveBeenCalled();
    });
  });

  it('round-trips a loaded schedule without changing its local date', () => {
    vi.stubEnv('TZ', 'America/New_York');
    state.mapScheduleToForm({
      Time: '2026-06-14T12:50:00Z',
      Repeat: '1D',
      AllowedDays: ['mon', 'fri'],
    } as ScheduleDto);

    expect(state.scheduleForm.nextTime.date().value()).toBe('2026-06-14');
    expect(state.scheduleForm.nextTime.time().value()).toBe('08:50');
    expect(state.scheduleForm.runAgain.allowedDays.mon().value()).toBe(true);
    expect(state.scheduleForm.runAgain.allowedDays.fri().value()).toBe(true);
    expect(state.getScheduleFormValue()?.Time).toBe('2026-06-14T12:50:00.000Z');
  });

  describe('server schedule defaults', () => {
    // Same shape as newbackup.json served by /api/v1/backupdefaults: a time without a date
    const serverDefault = {
      Repeat: '1D',
      Time: '13:00:00',
      AllowedDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    } as unknown as ScheduleDto;

    afterEach(() => vi.useRealTimers());

    it('starts today when the default time is still ahead', () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      vi.useFakeTimers({ now: new Date('2026-10-20T01:00:00.000Z'), toFake: ['Date'] });

      state.mapScheduleToForm(serverDefault);

      expect(state.scheduleForm.nextTime.date().value()).toBe('2026-10-20');
      expect(state.getScheduleFormValue()?.Time).toBe('2026-10-20T04:00:00.000Z');
      expect(state.scheduleType()).toBe('daily');
    });

    it('starts tomorrow when the default time has already passed', () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      vi.useFakeTimers({ now: new Date('2026-10-20T06:00:00.000Z'), toFake: ['Date'] });

      state.mapScheduleToForm(serverDefault);

      expect(state.scheduleForm.nextTime.date().value()).toBe('2026-10-21');
      expect(state.getScheduleFormValue()?.Time).toBe('2026-10-21T04:00:00.000Z');
      expect(state.scheduleType()).toBe('daily');
    });
  });

  it('preserves file attribute exclusions when options are loaded and saved', () => {
    state.mapOptionsToForms({
      Settings: [{ Name: '--exclude-files-attributes', Value: 'hidden' }],
    } as BackupDto);

    expect(state.mapFormsToSettings()).toContainEqual({
      Name: '--exclude-files-attributes',
      Value: 'hidden',
    });
  });

  it('continues to round-trip the managed keep-versions option', () => {
    state.mapOptionsToForms({
      Settings: [{ Name: 'keep-versions', Value: '5' }],
    } as BackupDto);

    expect(state.mapFormsToSettings()).toContainEqual({
      Name: 'keep-versions',
      Value: '5',
    });
  });
});
