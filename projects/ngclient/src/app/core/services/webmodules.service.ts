import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable } from '@angular/core';
import { defer, map } from 'rxjs';
import { LazySignal } from '../functions/lazy-signal';
import { DuplicatiServer, WebModuleOutputDto } from '../openapi';
import { getApiBase } from '../utils/proxy-config.util';
import { RelayconfigState } from '../states/relayconfig.state';

export type WebModuleOption = { key: string; value: any };

/** The user item-count breakdown. `licensed` and `sharedMailboxWithStorage` require a license seat; the remainder do not. */
export type Office365UserCounts = {
  total: number;
  licensed: number;
  unlicensed: number;
  sharedMailboxWithStorage: number;
  sharedMailboxWithoutStorage: number;
};

/** The group item-count breakdown. Only `unified` groups require a seat. */
export type Office365GroupCounts = {
  total: number;
  unified: number;
  notUnified: number;
};

export type Office365LegacySiteCounts = {
  total: number;
  group: number;
  classic: number;
  communication: number;
  personal: number;
  other: number;
};

export type Office365FutureSiteCounts = {
  total: number;
  group: number;
  classic: number;
  communication: number;
  personalLicensedUser: number;
  personalUnlicensedUser: number;
  other: number;
};

export type Office365SiteCountsResponse = Office365LegacySiteCounts | Office365FutureSiteCounts;

/** The site item-count breakdown (normalized). */
export type Office365SiteCounts = {
  total: number;
  group: number;
  classic: number;
  communication: number;
  personal: number | null;
  personalLicensedUser: number | null;
  personalUnlicensedUser: number | null;
  other: number;
};

export type Office365RawCounts = {
  users: Office365UserCounts;
  groups: Office365GroupCounts;
  sites: Office365SiteCountsResponse;
};

/** The item-count breakdown returned by the office365 `CountItems` operation. */
export type Office365Counts = Omit<Office365RawCounts, 'sites'> & {
  sites: Office365SiteCounts;
};

/** The user item-count breakdown. Only `active` accounts require a license seat; `suspended` and `archived` do not. */
export type GoogleWorkspaceUserCounts = {
  total: number;
  active: number;
  suspended: number;
  archived: number;
};

/** The item count for a top-level type where every item requires a seat. */
export type GoogleWorkspaceTotalCounts = {
  total: number;
};

/** The item-count breakdown returned by the googleworkspace `CountItems` operation. */
export type GoogleWorkspaceCounts = {
  users: GoogleWorkspaceUserCounts;
  groups: GoogleWorkspaceTotalCounts;
  sharedDrives: GoogleWorkspaceTotalCounts;
  sites: GoogleWorkspaceTotalCounts;
};

/** The custom-remote modules that support the `CheckPermissions` and `CountItems` operations. */
/** What the `CountItems` operation of a database returns: the tables of the database and its size on the server. */
export type DatabaseCounts = {
  tables: { total: number };
  database: { sizeBytes: number };
};

/** The modules that check a database; they take the same options and give the same answers */
export type DatabaseModule = 'postgresql' | 'mysql';

export type CustomRemoteModule = 'office365' | 'googleworkspace' | DatabaseModule;

/** The option that tells the module what the database is checked for, and its value for a restore */
const DATABASE_PURPOSE_OPTION = 'purpose';
const DATABASE_RESTORE_PURPOSE = 'restore';

/** A single permission status entry returned by the custom-remote `CheckPermissions` operation. */
export type CustomRemotePermissionStatus = {
  name: string;
  description: string;
  requiredForBackup: boolean;
  requiredForRestore: boolean;
  enabled: boolean;
  /**
   * What the permission gives access to. Microsoft 365 reports `Directory` for the permissions of the
   * Microsoft Entra ID directory; servers that do not back up the directory leave it out.
   */
  area?: string;
};

/** The area the office365 `CheckPermissions` operation reports for the permissions of the Entra ID directory */
export const OFFICE365_DIRECTORY_PERMISSION_AREA = 'Directory';

export function isOffice365LegacySiteCounts(sites: Office365SiteCountsResponse): sites is Office365LegacySiteCounts {
  return !('personalLicensedUser' in sites);
}

export function normalizeOffice365SiteCounts(sites: Office365SiteCountsResponse): Office365SiteCounts {
  if (isOffice365LegacySiteCounts(sites)) {
    return {
      ...sites,
      personal: sites.personal,
      personalLicensedUser: null,
      personalUnlicensedUser: null,
    };
  }

  const { personalLicensedUser, personalUnlicensedUser, ...rest } = sites;
  return {
    ...rest,
    personal: personalLicensedUser + personalUnlicensedUser,
    personalLicensedUser,
    personalUnlicensedUser,
  };
}

@Injectable({
  providedIn: 'root',
})
export class WebModulesService {
  #dupServer = inject(DuplicatiServer);
  #http = inject(HttpClient);
  #relayconfigState = inject(RelayconfigState);

  #s3Providers = new LazySignal(() => this.getS3Config('Providers'));
  #s3Regions = new LazySignal(() => this.getS3Config('Regions'));
  #s3RegionHosts = new LazySignal(() => this.getS3Config('RegionHosts'));
  #s3StorageClasses = new LazySignal(() => this.getS3Config('StorageClasses'));
  #s3AllProviders = computed(() => {
    const providers = this.#s3Providers.value()();
    const regionHosts = this.#s3RegionHosts.value()();

    const merged = [
      ...(providers ?? []),
      ...(regionHosts?.map((x) => ({ key: `Amazon ${x.key}`, value: x.value })) ?? []),
    ];

    return Array.from(new Map(merged.map((item) => [item.value, item])).values());
  });

  #storjSatellites = new LazySignal(() => this.getStorjConfig('Satellites'));
  #storjAuthenticationMethods = new LazySignal(() => this.getStorjConfig('AuthenticationMethods'));

  #openstackProviders = new LazySignal(() => this.getOpenstackConfig('Providers'));
  #openstackVersions = new LazySignal(() => this.getOpenstackConfig('Versions'));

  #gcsLocations = new LazySignal(() => this.getGcsConfig('Locations'));
  #gcsStorageClasses = new LazySignal(() => this.getGcsConfig('StorageClasses'));

  getS3AllProviders() {
    this.#s3Providers.load();
    this.#s3RegionHosts.load();
    return this.#s3AllProviders;
  }

  getS3ProvidersFiltered(predicate: (option: WebModuleOption) => boolean) {
    return computed(() => this.getS3AllProviders()().filter(predicate));
  }

  getS3Providers() {
    return this.#s3Providers.load();
  }
  getS3Regions() {
    return this.#s3Regions.load();
  }
  getS3RegionHosts() {
    return this.#s3RegionHosts.load();
  }
  getS3StorageClasses() {
    return this.#s3StorageClasses.load();
  }
  getStorjSatellites() {
    return this.#storjSatellites.load();
  }
  getStorjAuthenticationMethods() {
    return this.#storjAuthenticationMethods.load();
  }
  getOpenstackProviders() {
    return this.#openstackProviders.load();
  }
  getOpenstackVersions() {
    return this.#openstackVersions.load();
  }
  getGcsLocations() {
    return this.#gcsLocations.load();
  }
  getGcsStorageClasses() {
    return this.#gcsStorageClasses.load();
  }

  private getS3Config(config: 'Providers' | 'Regions' | 'RegionHosts' | 'StorageClasses') {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 's3-getconfig' },
        body: {
          's3-config': config,
        },
      })
    ).pipe(map((x) => this.#defaultMapResultObjToArray(x)));
  }

  createS3IamUser(username: string, password: string) {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 's3-iamconfig' },
        body: {
          's3-operation': 'CanCreateUser',
          's3-username': username,
          's3-password': password,
        },
      })
    );
  }

  createS3PolicyIAM(path: string) {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 's3-iamconfig' },
        body: {
          's3-operation': 'GetPolicyDoc',
          path, // "${bucketname}/{path on server}"
        },
      })
    );
  }

  private getStorjConfig(config: 'Satellites' | 'AuthenticationMethods') {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 'storj-getconfig' },
        body: {
          'storj-config': config,
        },
      })
    ).pipe(map((x) => this.#defaultMapResultObjToArray(x)));
  }

  private getOpenstackConfig(config: 'Providers' | 'Versions') {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 'openstack-getconfig' },
        body: {
          'openstack-config': config,
        },
      })
    ).pipe(map((x) => this.#defaultMapResultObjToArray(x)));
  }

  private getGcsConfig(config: 'Locations' | 'StorageClasses') {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 'gcs-getconfig' },
        body: {
          'gcs-config': config,
        },
      })
    ).pipe(map((x) => this.#defaultMapResultObjToArray(x)));
  }

  #defaultMapResultObjToArray(x: WebModuleOutputDto) {
    return ((x.Result &&
      typeof x.Result === 'object' &&
      Object.entries(x.Result).map(([key, value]) => ({
        key,
        value,
      }))) ??
      []) as WebModuleOption[];
  }

  getDuplicatiStorageBackups(url: string) {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 'duplicati-list-backups' },
        body: {
          action: 'ListBackups',
          url,
        },
      })
    ).pipe(
      map((x) => this.#defaultMapResultObjToArray(x)),
      map((res) => res.find((r) => r.key === 'folders')?.value as string),
      map((folders) => JSON.parse(folders) as string[])
    );
  }

  getFilenApiKey(url: string, backupId?: string | null) {
    return defer(() =>
      this.#dupServer.postApiV1WebmoduleByModulekey({
        path: { modulekey: 'filen-get-api-key' },
        body: {
          'filen-operation': 'GetApiKey',
          'backup-id': backupId ?? '',
          url,
        },
      })
    ).pipe(
      map((x) => this.#defaultMapResultObjToArray(x)),
      map((res) => res.find((r) => r.key === 'api-key')?.value as string)
    );
  }

  /**
   * Counts the number of top-level Microsoft 365 items (users, groups, sites)
   * for the given destination URL, broken down by license seat usage and sub-type.
   */
  getOffice365Counts(url: string, sourcePrefix: string, backupId: string | null) {
    return this.#getCustomRemoteCounts<Office365RawCounts>('office365', url, sourcePrefix, backupId).pipe(
      map((raw) => ({
        users: raw.users,
        groups: raw.groups,
        sites: normalizeOffice365SiteCounts(raw.sites),
      }))
    );
  }

  /**
   * Counts the number of top-level Google Workspace items (users, groups, shared drives, sites)
   * for the given destination URL, with users broken down by license seat usage.
   */
  getGoogleWorkspaceCounts(url: string, sourcePrefix: string, backupId: string | null) {
    return this.#getCustomRemoteCounts<GoogleWorkspaceCounts>('googleworkspace', url, sourcePrefix, backupId);
  }

  /**
   * Counts the tables of a database and reads its size, as the server reports it.
   */
  getDatabaseCounts(module: DatabaseModule, url: string, sourcePrefix: string, backupId: string | null) {
    return this.#getCustomRemoteCounts<DatabaseCounts>(module, url, sourcePrefix, backupId);
  }

  /**
   * Runs the `CountItems` operation for a custom-remote module and parses the JSON result.
   *
   * Counting items in a large tenant can take a while, so when the websocket
   * relay proxy is active a `timeout` header is sent to extend the relayed
   * request timeout beyond the default.
   */
  #getCustomRemoteCounts<T>(module: CustomRemoteModule, url: string, sourcePrefix: string, backupId: string | null) {
    // The websocket relay interceptor reads the timeout from this header
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.#relayconfigState.relayIsEnabled()) {
      headers['timeout'] = `${5 * 60 * 1000}`;
    }

    return this.#http
      .post<WebModuleOutputDto>(
        `${getApiBase()}/api/v1/webmodule/${module}`,
        // The websocket relay only supports string bodies, so serialize here
        JSON.stringify({
          'backup-id': backupId ?? '',
          'source-prefix': sourcePrefix,
          operation: 'CountItems',
          url,
        }),
        { headers }
      )
      .pipe(map((x) => JSON.parse(this.#customRemoteResult(x, 'counts')) as T));
  }

  /**
   * Checks the Microsoft 365 permissions granted to the app registration
   * for the given destination URL, indicating which are required for
   * backup and/or restore and whether they are currently enabled.
   */
  getOffice365Permissions(url: string, sourcePrefix: string, backupId: string | null) {
    return this.#getCustomRemotePermissions('office365', url, sourcePrefix, backupId, {});
  }

  /**
   * Checks the Google Workspace permissions granted to the service account
   * for the given destination URL, indicating which are required for
   * backup and/or restore and whether they are currently enabled.
   */
  getGsuitePermissions(url: string, sourcePrefix: string, backupId: string | null) {
    return this.#getCustomRemotePermissions('googleworkspace', url, sourcePrefix, backupId, {});
  }

  /**
   * Checks what a backup of a database needs of it: the connection, the server version and
   * what the user can read. For a restore it checks what the database needs as the target instead.
   */
  getDatabasePermissions(
    module: DatabaseModule,
    url: string,
    sourcePrefix: string,
    backupId: string | null,
    forRestore: boolean
  ) {
    return this.#getCustomRemotePermissions(
      module,
      url,
      sourcePrefix,
      backupId,
      forRestore ? { [DATABASE_PURPOSE_OPTION]: DATABASE_RESTORE_PURPOSE } : {}
    );
  }

  #getCustomRemotePermissions(
    module: CustomRemoteModule,
    url: string,
    sourcePrefix: string,
    backupId: string | null,
    moduleOptions: Record<string, string>
  ) {
    return this.#http
      .post<WebModuleOutputDto>(
        `${getApiBase()}/api/v1/webmodule/${module}`,
        JSON.stringify({
          'backup-id': backupId ?? '',
          'source-prefix': sourcePrefix,
          operation: 'CheckPermissions',
          url,
          ...moduleOptions,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
      .pipe(map((x) => JSON.parse(this.#customRemoteResult(x, 'permissions')) as CustomRemotePermissionStatus[]));
  }

  /**
   * Reads one value from a web module reply. A failing module (e.g. a misconfigured tenant)
   * still answers with HTTP 200, but with status FAILED and the reason under "error".
   */
  #customRemoteResult(output: WebModuleOutputDto, key: string) {
    const error = output.Result?.['error'];
    if (output.Status === 'FAILED' || error) {
      throw new Error(error || $localize`The server could not complete the request`);
    }

    const value = output.Result?.[key];
    if (!value) throw new Error($localize`The server returned no result`);
    return value;
  }
}
