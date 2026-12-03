import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';
import { DuplicatiServer, SystemInfoDto } from '../openapi';
import { SysinfoState } from './sysinfo.state';

describe('SysinfoState server capabilities', () => {
  afterEach(() => TestBed.resetTestingModule());
  function setup(server = {}) {
    TestBed.configureTestingModule({ providers: [SysinfoState, { provide: DuplicatiServer, useValue: server }] });
    return TestBed.inject(SysinfoState);
  }

  it.each([
    [undefined, false],
    [['v2:backup:list-versions'], false],
    [['v1:backup:file-versions'], true],
  ])('requires the dedicated file versions capability: %j', (extensions, expected) => {
    const state = setup();
    expect(state.hasFileVersions()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasFileVersions()).toBe(expected);
  });

  it.each([
    [undefined, false],
    [[], false],
    [['v1:ipc:controller'], false],
    [['v1:ipc:controller', 'v2:mcp:server'], true],
  ])('reports the MCP server when the server lists its extension: %j', (extensions, expected) => {
    const state = setup();
    expect(state.hasMcpServer()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasMcpServer()).toBe(expected);
  });

  it.each([
    [undefined, false],
    [[], false],
    [[{ Name: 'store-task-config' }], false],
    [[{ Name: 'store-task-config' }, { Name: 'use-file-watcher' }], true],
  ])('reports the file watcher when the server lists its option: %j', (serverOnlyOptions, expected) => {
    const state = setup();
    expect(state.hasFileWatcher()).toBe(false);
    state.systemInfo.set({ ServerOnlyOptions: serverOnlyOptions } as SystemInfoDto);
    expect(state.hasFileWatcher()).toBe(expected);
  });

  it.each([
    [[], false],
    [['v2:backup:list-filesets'], false],
    [['v2:backup:list-folder'], false],
    [['v2:backup:list-filesets', 'v2:backup:list-folder'], true],
  ])('requires both v2 listing operations: %j', (extensions, expected) => {
    const state = setup();
    expect(state.hasV2ListOperations()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasV2ListOperations()).toBe(expected);
    state.systemInfo.set(null);
    expect(state.hasV2ListOperations()).toBe(false);
  });

  it.each([
    [[], false],
    [['v2:backup:list-broken-files'], false],
    [['v2:backup:purge-broken-files'], false],
    [['v2:backup:list-broken-files', 'v2:backup:purge-broken-files'], true],
  ])('requires both broken-file operations: %j', (extensions, expected) => {
    const state = setup();
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasV2BrokenFiles()).toBe(expected);
  });

  it.each([
    [[], false],
    [['v2:backup:purge-files'], false],
    [['v2:backup:purge-files', 'v2:backup:purge-files:suppress-compact'], true],
  ])('reports purge-files compact suppression only when the server advertises it: %j', (extensions, expected) => {
    const state = setup();
    expect(state.hasV2PurgeFilesSuppressCompact()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasV2PurgeFilesSuppressCompact()).toBe(expected);
  });

  it.each([
    [[], false],
    [['v1:backup:sync-mode'], false],
    [['v1:backup:enable-disable'], true],
  ])('reports backup enable/disable support only when the server advertises it: %j', (extensions, expected) => {
    const state = setup();
    expect(state.hasBackupEnableDisable()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasBackupEnableDisable()).toBe(expected);
  });

  it.each([
    [[], false],
    [['v1:backup:enable-disable'], false],
    [['v1:backup:skip-next-run'], true],
  ])('reports skip-next-run support only when the server advertises it: %j', (extensions, expected) => {
    const state = setup();
    expect(state.hasSkipNextRun()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasSkipNextRun()).toBe(expected);
  });

  it.each([
    [[], false, false],
    [['v1:backup:sync-mode'], false, false],
    [['v1:backup:sync-snapshots'], true, false],
    [['v1:backup:sync-restore'], false, true],
    [['v1:backup:sync-snapshots', 'v1:backup:sync-restore'], true, true],
  ])('reports Sync snapshots and Sync restore separately: %j', (extensions, snapshots, restore) => {
    const state = setup();
    expect(state.hasSyncSnapshots()).toBe(false);
    expect(state.hasSyncRestore()).toBe(false);
    state.systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    expect(state.hasSyncSnapshots()).toBe(snapshots);
    expect(state.hasSyncRestore()).toBe(restore);
  });

  it.each([
    [false, false, false],
    [true, false, false],
    [false, true, false],
    [true, true, true],
  ])('requires restore options and the registration argument (%s, %s)', (extension, option, expected) => {
    const state = setup();
    state.systemInfo.set({
      APIExtensions: extension ? ['v1:backup:restore-options'] : [],
      Options: option ? [{ Name: 'register-restored-items' }] : [],
    } as SystemInfoDto);
    expect(state.hasRegisterRestoredItems()).toBe(expected);
  });

  it('publishes capabilities only after a deferred system-info request responds', () => {
    const response = new Subject<SystemInfoDto>();
    const getApiV1Systeminfo = vi.fn(() => response);
    const state = setup({ getApiV1Systeminfo });
    const request = state.preload(true)!;
    expect(getApiV1Systeminfo).not.toHaveBeenCalled();
    request.subscribe();
    expect(state.isLoaded()).toBe(false);
    expect(state.hasWebSocket()).toBe(false);
    response.next({ APIExtensions: ['v1:websocket'] } as SystemInfoDto);
    expect(state.hasWebSocket()).toBe(true);
    response.complete();
    expect(state.isLoaded()).toBe(true);
    expect(getApiV1Systeminfo).toHaveBeenCalledOnce();
  });

  it('expands module choices while preserving default and deprecated option metadata', () => {
    const state = setup();
    state.systemInfo.set({
      Options: [
        {
          Name: 'encryption-module',
          Type: 'String',
          DefaultValue: 'aes',
          Deprecated: true,
          DeprecationMessage: 'Use another module',
        },
      ],
      ServerOnlyOptions: [{ Name: 'server-port', Type: 'Integer' }],
      EncryptionModules: [
        { Key: 'aes', DisplayName: 'AES', Options: [{ Name: 'aes-key', Type: 'Password' }] },
        { Key: null },
      ],
      GenericModules: [{ Key: 'report', Options: [{ Name: 'report-url', Type: 'String' }] }],
    } as SystemInfoDto);
    expect(state.allOptionsGrouped()[0].options).toEqual([
      expect.objectContaining({
        name: 'encryption-module',
        type: 'Enumeration',
        options: ['aes'],
        defaultValue: 'aes',
        deprecatedDescription: 'Use another module',
      }),
      expect.objectContaining({ name: 'server-port', type: 'Integer' }),
    ]);
    expect(state.allOptionsGrouped().find((x) => x.displayName === 'report')?.options[0].name).toBe('report-url');
    expect(state.allOptions().map((x) => x.name)).toEqual([
      'encryption-module',
      'server-port',
      'report-url',
      'aes-key',
    ]);
    state.systemInfo.set(null);
    expect(state.allOptions()).toEqual([]);
  });
});
