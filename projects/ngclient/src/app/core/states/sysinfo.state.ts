import { computed, inject, Injectable, signal } from '@angular/core';
import { defer, finalize, Observable, tap } from 'rxjs';
import { FormView } from '../../backup/destination/destination.config-utilities';
import { ArgumentType, DuplicatiServer, ICommandLineArgument, SystemInfoDto } from '../openapi';
import { SELECTION_FILTERS_EXTENSION } from '../functions/selection-filters';

type FilterGroups = {
  FilterGroups: {
    [key: string]: string[];
  };
};
@Injectable({
  providedIn: 'root',
})
export class SysinfoState {
  #dupServer = inject(DuplicatiServer);

  isLoaded = signal(false);
  systemInfo = signal<SystemInfoDto | null>(null);

  hasExportGlobalSettings = computed(() =>
    (this.systemInfo()?.APIExtensions ?? []).includes('v1:backup:export-global-settings')
  );

  /** An import can keep using the local database named in the configuration file */
  hasImportKeepDatabasePath = computed(() =>
    (this.systemInfo()?.APIExtensions ?? []).includes('v1:backup:import-keep-database-path')
  );

  /** The server takes the export of a configuration as a POST request, with the passphrase in the request body */
  hasExportPost = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v1:backup:export-post'));

  canRemoveWaitingTasks = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v1:task:remove-waiting'));
  canMoveWaitingTasks = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v1:task:move-waiting'));

  hasFileVersions = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v1:backup:file-versions'));

  hasCombinedBackupLog = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v1:backup:combined-log'));

  filterGroups = signal<FilterGroups | null>(null);
  backendModules = computed(() => {
    // KEEP - for debugging to find a field by type
    //
    // const modules = this.systemInfo()?.BackendModules ?? [];
    //
    // for (let index = 0; index < modules.length; index++) {
    //   const module = modules[index];

    //   const sizeField = module.Options?.find((x) => x.Type === 'Size');

    //   console.log('module.DisplayName', module.DisplayName);
    //   console.log('sizeField', sizeField);
    // }

    return this.systemInfo()?.BackendModules ?? [];
  });

  sourceProviderModules = computed(() => {
    return this.systemInfo()?.SourceProviderModules ?? [];
  });

  restoreDestinationProviderModules = computed(() => {
    return this.systemInfo()?.RestoreDestinationProviderModules ?? [];
  });

  /** The storage destinations that files can be restored to; empty on servers that cannot do that */
  storageRestoreModules = computed(() => {
    const backends = new Set((this.systemInfo()?.BackendModules ?? []).map((x) => x.Key));
    return this.restoreDestinationProviderModules().filter((x) => x.Key !== 'file' && backends.has(x.Key));
  });

  /** The time zones the server can schedule in; empty on servers that do not report them */
  timeZones = computed(() => {
    return this.systemInfo()?.TimeZones ?? [];
  });

  allOptionsGrouped = computed(() => {
    const defaultOptions = {
      displayName: 'Default',
      options:
        [...(this.systemInfo()?.Options ?? []), ...(this.systemInfo()?.ServerOnlyOptions ?? [])].map((x) =>
          this.#mapCommandLineArgumentsToFormViewsExpanding(x, this.systemInfo())
        ) ?? [],
    };

    const generic =
      this.systemInfo()?.GenericModules?.map((x) => {
        return {
          displayName: x.DisplayName ?? x.Key,
          options: x.Options?.map(this.#mapCommandLineArgumentsToFormViews) ?? [],
        };
      }) ?? [];

    const compression =
      this.systemInfo()?.CompressionModules?.map((x) => {
        return {
          displayName: x.DisplayName ?? x.Key,
          options: x.Options?.map(this.#mapCommandLineArgumentsToFormViews) ?? [],
        };
      }) ?? [];

    const encryption =
      this.systemInfo()?.EncryptionModules?.map((x) => {
        return {
          displayName: x.DisplayName ?? x.Key,
          options: x.Options?.map(this.#mapCommandLineArgumentsToFormViews) ?? [],
        };
      }) ?? [];

    return [defaultOptions, ...generic, ...compression, ...encryption];
  });

  allOptions = computed(() => {
    return this.allOptionsGrouped().reduce((acc, curr) => {
      return [...acc, ...curr.options];
    }, [] as FormView[]);
  });

  hasPauseSchedule = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v1:server:pause-schedule'));

  // True if the server has the "console-control-level" setting; without it there is only the on/off setting
  hasConsoleControlLevel = computed(() =>
    (this.systemInfo()?.APIExtensions ?? []).includes('v1:serversettings:console-control-level')
  );

  // True if the server can pause itself while the connection is metered
  hasPauseOnMeteredConnection = computed(() =>
    (this.systemInfo()?.APIExtensions ?? []).includes('v1:server:pause-on-metered-connection')
  );

  hasWebSocket = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:websocket');
  });

  hasV2ListFolderRootPaging = computed(
    () => this.systemInfo()?.APIExtensions?.includes('v2:backup:list-folder-root-paging') ?? false
  );

  hasV2ListOperations = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:backup:list-filesets') && apiExtensions.includes('v2:backup:list-folder');
  });

  /** The server can make a secondary destination of a saved backup the primary one */
  hasMakePrimaryDestination = computed(() =>
    (this.systemInfo()?.APIExtensions ?? []).includes('v1:backup:make-primary')
  );

  hasV2ListVersions = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes('v2:backup:list-versions'));

  hasV2DeleteVersions = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:backup:delete-versions');
  });

  hasV2SetVersionLabel = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:backup:set-version-label');
  });

  hasV2RestoreTest = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:backup:restore-test');
  });

  // Backups can be enabled and disabled; the scheduler skips disabled backups
  hasBackupEnableDisable = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:enable-disable');
  });

  // A backup can be set to run each time another backup finishes
  hasBackupRunAfter = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:run-after');
  });

  // The server can shut down or restart the computer when the task queue has run empty
  hasQueueCompletionAction = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:serverstate:queue-completion-action');
  });

  hasSkipNextRun = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:skip-next-run');
  });

  // The server can restore to a file that the browser downloads; not reported when the server turns it off
  hasRestoreDownload = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:restore-download');
  });

  hasRestoreOptions = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:restore-options');
  });

  // Registering restored items (e.g. Hyper-V machines) is set through the restore options,
  // so it needs both the restore options and a server that reports the option
  hasRegisterRestoredItems = computed(() => {
    const options = this.systemInfo()?.Options ?? [];
    return this.hasRestoreOptions() && options.some((x) => x.Name === 'register-restored-items');
  });

  hasV2BrokenFiles = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return (
      apiExtensions.includes('v2:backup:list-broken-files') && apiExtensions.includes('v2:backup:purge-broken-files')
    );
  });

  hasV2PurgeFiles = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:backup:purge-files');
  });

  // Older servers always compact after purging files and do not accept the SuppressCompact field
  // Older servers read the entries left out of a restore or purge as paths, so they need the filters as paths
  hasSelectionFilters = computed(() => (this.systemInfo()?.APIExtensions ?? []).includes(SELECTION_FILTERS_EXTENSION));

  hasV2PurgeFilesSuppressCompact = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:backup:purge-files:suppress-compact');
  });

  hasV2TestOperations = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:destination:test');
  });

  hasV2ListBackendOperations = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:destination:list');
  });

  hasV2FilterOperations = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:filesystem:test-filter');
  });

  hasRestoreControlFilesOperation = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:restorecontrolfiles');
  });

  hasProgressSubscribeOption = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:subscribe:progress');
  });

  hasTaskSubscribeOption = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:subscribe:taskqueue');
  });

  hasTaskCompletedOption = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:subscribe:taskcompleted');
  });

  hasBackupListSubscribeOption = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:subscribe:backuplist');
  });

  hasWebSocketAuth = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:websocket:authenticate');
  });
  hasWsRemoteControl = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:subscribe:remotecontrol');
  });
  /** The system status websocket subscription and REST endpoint, with active files and transfer totals in the progress */
  hasSystemStatus = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:systemstatus');
  });
  hasWsNotifications = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:subscribe:notifications');
  });
  hasIpcController = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:ipc:controller');
  });

  /** The server lists the per-backup file watcher option, so it has the file system watcher feature */
  hasFileWatcher = computed(() => {
    const serverOnlyOptions = this.systemInfo()?.ServerOnlyOptions ?? [];
    return serverOnlyOptions.some((x) => x.Name === 'use-file-watcher');
  });

  /** The server has the MCP endpoint; reported whether the endpoint is switched on or off */
  hasMcpServer = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v2:mcp:server');
  });

  hasSyncMode = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:sync-mode');
  });

  /** Sync jobs can keep each run in a dated snapshot folder, with a number of snapshots to keep */
  hasSyncSnapshots = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:sync-snapshots');
  });

  /** Sync jobs can be restored through the restore flow: versions, folder listing and restore */
  hasSyncRestore = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backup:sync-restore');
  });

  /** The temporary backups made for a direct restore can be listed */
  hasTemporaryBackupList = computed(() => {
    const apiExtensions = this.systemInfo()?.APIExtensions ?? [];
    return apiExtensions.includes('v1:backups:temporary');
  });

  defaultOAuthUrl = computed(() => {
    const url = this.systemInfo()?.DefaultOAuthURL ?? 'https://duplicati-oauth-handler.appspot.com/';
    if (url.endsWith('/refresh')) return url.slice(0, -'/refresh'.length);

    return url;
  });
  defaultOAuthUrlV2 = computed(() => {
    const url = this.systemInfo()?.DefaultOAuthURLv2 ?? 'https://oauth-service.duplicati.com/';
    if (url.endsWith('/refresh')) return url.slice(0, -'/refresh'.length);

    return url;
  });

  /**
   * The OAuth servers the server sends an AuthID to, as scheme, host and port.
   * Null if the server accepts any OAuth server, or does not report the list.
   */
  allowedOAuthServers = computed(() => this.systemInfo()?.AllowedOAuthServers ?? null);

  resolveShorthandPath(path: string) {
    if (!path.startsWith('%') || !path.endsWith('%')) {
      return path;
    }

    const specialFolders = this.systemInfo()?.SpecialFolders;

    if (!specialFolders) {
      return path;
    }

    const found = specialFolders.find((x) => x.ID?.startsWith(path));

    return found?.Path ?? path;
  }

  preload(returnObservable = false): Observable<SystemInfoDto> | void {
    const obs = defer(() => this.#dupServer.getApiV1Systeminfo()).pipe(
      tap((systemInfo) => {
        this.systemInfo.set(systemInfo);
      }),
      finalize(() => this.isLoaded.set(true))
    );

    if (returnObservable) {
      return obs;
    }

    obs.subscribe();
  }

  preloadFilterGroups(returnObservable = false): Observable<FilterGroups> | void {
    const obs = (defer(() => this.#dupServer.getApiV1SysteminfoFiltergroups()) as Observable<FilterGroups>).pipe(
      tap((filterGroups) => {
        this.filterGroups.set(filterGroups);
      }),
      finalize(() => this.isLoaded.set(true))
    );

    if (returnObservable) {
      return obs;
    }

    obs.subscribe();
  }

  #mapCommandLineArgumentsToFormViewsExpanding(x: ICommandLineArgument, sysinfo: SystemInfoDto | null) {
    if (x.Name === 'encryption-module') {
      const options = sysinfo?.EncryptionModules?.map((y) => y.Key)
        .filter((x) => x)
        .map((x) => x!);

      if (options && options.length > 0) {
        return {
          name: x.Name as string,
          type: 'Enumeration',
          shortDescription: x.ShortDescription ?? undefined,
          longDescription: x.LongDescription ?? undefined,
          deprecatedDescription: (x.Deprecated ?? false) ? (x.DeprecationMessage ?? undefined) : undefined,
          options: options,
          defaultValue: x.DefaultValue,
        } as FormView;
      }
    }

    if (x.Name === 'compression-module') {
      const options = sysinfo?.CompressionModules?.map((y) => y.Key)
        .filter((x) => x)
        .map((x) => x!);

      if (options && options.length > 0) {
        return {
          name: x.Name as string,
          type: 'Enumeration',
          shortDescription: x.ShortDescription ?? undefined,
          longDescription: x.LongDescription ?? undefined,
          deprecatedDescription: (x.Deprecated ?? false) ? (x.DeprecationMessage ?? undefined) : undefined,
          options: options,
          defaultValue: x.DefaultValue,
        } as FormView;
      }
    }

    return this.#mapCommandLineArgumentsToFormViews(x);
  }

  #mapCommandLineArgumentsToFormViews(x: ICommandLineArgument) {
    return {
      name: x.Name as string,
      type: x.Type as ArgumentType,
      shortDescription: x.ShortDescription ?? undefined,
      longDescription: x.LongDescription ?? undefined,
      deprecatedDescription: (x.Deprecated ?? false) ? (x.DeprecationMessage ?? undefined) : undefined,
      options: x.ValidValues,
      valueRange: x.ValueRange,
      defaultValue: x.DefaultValue,
    } as FormView;
  }
}
