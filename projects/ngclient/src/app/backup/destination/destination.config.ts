import { LEGACY_S3_CLIENT_OPTION } from './legacy-s3-client';
import { signal } from '@angular/core';
import { FormBuilder, Validators } from '@angular/forms';
import { ArgumentType } from '../../core/openapi';
import { WebModulesService } from '../../core/services/webmodules.service';
import {
  buildUrl,
  buildUrlFromFields,
  concatPaths,
  CreateCustomS3ProviderEntry,
  DestinationConfig,
  DestinationConfigEntry,
  DestinationFormValues,
  DoubleSlashConfig,
  encodePathPreservingSlashes,
  fromSearchParams,
  fromUrlObj,
  getSimplePath,
  toSearchParams,
  UrlLike,
  ValueOfDestinationFormGroup,
} from './destination.config-utilities';
import {
  isMysqlConnectionString,
  MYSQL_CLIENT_PATH_OPTION,
  MYSQL_DATABASE_OPTION,
  MYSQL_DEFAULT_SOURCE_URL,
  MYSQL_HOST_OPTION,
  MYSQL_PASSWORD_OPTION,
  MYSQL_PORT_OPTION,
  MYSQL_SCHEME,
  MYSQL_SSLCA_CONTENT_OPTION,
  MYSQL_SSLCA_OPTION,
  MYSQL_SSLMODE_OPTION,
  MYSQL_USERNAME_OPTION,
  mysqlConnectionStringToOptions,
  mysqlOptionsInUrlOrder,
} from './destination.mysql';
import {
  isPostgresqlConnectionString,
  POSTGRESQL_CLIENT_PATH_OPTION,
  POSTGRESQL_DATABASE_OPTION,
  POSTGRESQL_DEFAULT_SOURCE_URL,
  POSTGRESQL_HOST_OPTION,
  POSTGRESQL_PASSWORD_OPTION,
  POSTGRESQL_PORT_OPTION,
  POSTGRESQL_SCHEME,
  POSTGRESQL_SSLMODE_OPTION,
  POSTGRESQL_SSLROOTCERT_CONTENT_OPTION,
  POSTGRESQL_SSLROOTCERT_OPTION,
  POSTGRESQL_USERNAME_OPTION,
  postgresqlConnectionStringToOptions,
  postgresqlOptionsInUrlOrder,
} from './destination.postgresql';
import {
  fromRaid0DestinationOptions,
  isRaid0DestinationOption,
  RAID0_DESTINATION_OPTIONS,
  RAID0_MAX_DESTINATIONS,
  RAID0_MIN_DESTINATIONS,
  raid0DestinationsError,
  toRaid0DestinationOptions,
} from './destination.raid0';
import { parseS3EndpointUrl } from './destination.s3-endpoint';
import {
  DIGITALOCEAN_SERVERS,
  EXOSCALE_SERVERS,
  HETZNER_SERVERS,
  HUAWEI_OBS_SERVERS,
  IONOS_SERVERS,
  LINODE_SERVERS,
  OVHCLOUD_SERVERS,
  SYNOLOGY_C2_SERVERS,
} from './destination.s3-provider-servers';

const fb = new FormBuilder();

/**
 * Important!!
 *
 * Read this before adding a new destination
 * It's important to keep the same order of the destinations in the config
 * Not for run time purposes but to easy write and maintain them
 *
 * To add a new destination:
 * 1. Add the title and description needed to select the destination
 * 2. Then add the fields that are needed to configure the destination
 * 3. Then add the mapper to convert the fields to a string and back
 */

// TODO - add better runtime validation for the fields
// TODO - deprecate the customFields just replace advancedFields if they come from the backend,
//        otherwise expect them as custom fields this way we can enforce order.
// NTH - add that dynamic fields are order sensitive instead of using the order field
// NTH - add support for a server/port field type
// NTH - Would be great to use the typing of the fields to validate the mapper if all fields are mapped

const DEFAULT_DOUBLESLASH_CONFIG: DoubleSlashConfig = {
  type: 'error',
  message: $localize`Using a leading slash is most likely wrong, and will result in objects being created with a leading slash in the name.`,
};

export const DESTINATION_CONFIG_DEFAULT = {
  description: $localize`Unknown destination type`,
  sourceDescription: null,
  icon: 'assets/dest-icons/file-system.png',
  isDefaultEntry: true,
  customFields: {
    path: {
      type: 'String' as ArgumentType,
      name: 'path',
      doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
      shortDescription: $localize`Path`,
      formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
    },
  },
  mapper: {
    to: (fields: ValueOfDestinationFormGroup): string => {
      return buildUrlFromFields(fields, null, null, fields.custom.path);
    },
    from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
      const hasLeadingSlash = plainPath.startsWith(`${destinationType}:///`);
      const path = hasLeadingSlash
        ? plainPath.split(`${destinationType}:///`)[1]
        : plainPath.split(`${destinationType}://`)[1];

      return <ValueOfDestinationFormGroup>{
        destinationType,
        custom: {
          path: path.split('?')[0],
        },
        ...fromSearchParams(destinationType, urlObj),
      };
    },
  },
};

/** Backend option that turns off AWS chunked (streaming SigV4) uploads in the AWS S3 client. */
export const S3_DISABLE_CHUNK_ENCODING_OPTION = 's3-disable-chunk-encoding';

/**
 * Hostname suffixes of S3 providers known to reject AWS chunked uploads
 * (`Content-Encoding: aws-chunked` / `x-amz-content-sha256: STREAMING-AWS4-HMAC-SHA256-PAYLOAD`).
 * New connections to these hosts get `s3-disable-chunk-encoding=true` set automatically.
 *
 * Sources:
 * - Wasabi: docs.wasabi.com "AWS SDK for .NET With Wasabi" recommends UseChunkEncoding = false
 * - Cloudflare R2: returns "STREAMING-AWS4-HMAC-SHA256-PAYLOAD not implemented"
 * - Infomaniak (Swiss Backup / Public Cloud): Swift s3api, "aws-chunked is not supported"
 * - Poli Systems: their Duplicati guide requires ticking s3-disable-chunk-encoding
 * - Alibaba OSS: "Aws MultiChunkedEncoding is not supported" (duplicati/duplicati#4994)
 * - Oracle OCI: S3 compatibility API does not support aws-chunked uploads
 */
export const S3_NO_CHUNK_ENCODING_HOST_SUFFIXES: readonly string[] = [
  '.wasabisys.com',
  '.r2.cloudflarestorage.com',
  '.infomaniak.com',
  '.infomaniak.cloud',
  '.polisystems.ch',
  '.aliyuncs.com',
  '.oraclecloud.com',
  '.customer-oci.com',
];

/** True when the given S3 server name belongs to a provider that does not support chunked uploads. */
export function s3HostRequiresDisabledChunkEncoding(serverName: string | null | undefined): boolean {
  const host = (serverName ?? '').trim().toLowerCase();
  if (!host) return false;
  return S3_NO_CHUNK_ENCODING_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Field hook for the `s3-server-name` field: when the chosen server is known not to
 * support chunked uploads, set `s3-disable-chunk-encoding=true` unless the user has
 * already configured that option themselves.
 */
export function applyS3ChunkEncodingDefault(serverName: string | null | undefined, form: DestinationFormValues) {
  if (!s3HostRequiresDisabledChunkEncoding(serverName)) return;
  if (form.dynamic[S3_DISABLE_CHUNK_ENCODING_OPTION] !== undefined) return;
  form.dynamic[S3_DISABLE_CHUNK_ENCODING_OPTION] = 'true';
}

/**
 * Applies an endpoint URL pasted into an S3 form field, e.g.
 * `https://my-bucket.ams3.digitaloceanspaces.com/folder`, by splitting it into
 * server, bucket, folder and TLS setting. Returns false when the text is not an
 * endpoint URL, so the paste goes through unchanged.
 *
 * With `requireBucket`, the text is only applied when it names a bucket; used for
 * the bucket field, where pasting a bare server name would otherwise be swallowed.
 */
export function applyPastedS3Endpoint(
  text: string,
  form: DestinationFormValues,
  options?: { requireBucket?: boolean }
): boolean {
  const parts = parseS3EndpointUrl(text, { requireUrl: options?.requireBucket });
  if (!parts) return false;
  if (options?.requireBucket && !parts.bucket) return false;

  form.dynamic['s3-server-name'] = parts.server;
  if (parts.useSsl !== undefined) form.dynamic['use-ssl'] = parts.useSsl ? 'true' : 'false';
  if (parts.bucket) form.custom['bucket'] = parts.bucket;
  if (parts.path) form.custom['path'] = parts.path;
  applyS3ChunkEncodingDefault(parts.server, form);
  return true;
}

const NEXTCLOUD_KEY = 'nextcloud';
const YANDEX_DISK_KEY = 'yandex';
const YANDEX_DISK_HOST = 'webdav.yandex.ru';
const NEXTCLOUD_DAV_PATH = '/remote.php/dav/files/';
const NEXTCLOUD_CUSTOM_FIELDS = ['server', 'port', 'installationPath', 'userId', 'path'] as const;

function parseNextcloudPath(pathname: string) {
  const marker = pathname.indexOf(NEXTCLOUD_DAV_PATH);
  if (marker < 0) return null;

  const [user, ...folder] = pathname.slice(marker + NEXTCLOUD_DAV_PATH.length).split('/');
  if (!user) return null;
  try {
    return {
      installationPath: decodeURIComponent(pathname.slice(1, marker)),
      userId: decodeURIComponent(user),
      path: folder.map(decodeURIComponent).join('/'),
    };
  } catch {
    return null;
  }
}

function onNextcloudServerPaste(text: string, form: DestinationFormValues) {
  try {
    const url = new URL(text.trim());
    if (!['https:', 'http:'].includes(url.protocol)) return false;
    const path = parseNextcloudPath(url.pathname);
    if (!path) return false;

    const username = form.dynamic['auth-username'];
    Object.assign(form.custom, path, {
      server: url.hostname,
      port: url.port,
      userId: username && username !== path.userId ? path.userId : '',
    });
    form.dynamic['auth-username'] = username || path.userId;
    form.dynamic['use-ssl'] = url.protocol === 'https:' ? 'true' : 'false';
    return true;
  } catch {
    return false;
  }
}

const onS3ServerPaste = (text: string, form: DestinationFormValues) => applyPastedS3Endpoint(text, form);
const onS3BucketPaste = (text: string, form: DestinationFormValues) =>
  applyPastedS3Endpoint(text, form, { requireBucket: true });

const S3_USE_TLS_FIELD = {
  name: 'use-ssl',
  order: 2,
  shortDescription: $localize`Use TLS (https)`,
  longDescription: $localize`Use TLS (https) to encrypt the connection to the server`,
};

const S3_DISABLE_CHUNK_ENCODING_FIELD = {
  name: S3_DISABLE_CHUNK_ENCODING_OPTION,
  order: 3,
  shortDescription: $localize`Disable chunk encoding`,
  longDescription: $localize`Disable chunked (streaming) uploads. Required by some S3 compatible providers that do not support chunk encoding.`,
};

export const S3_BASE: DestinationConfigEntry = {
  key: 's3',
  displayName: $localize`S3 Compatible`,
  description: $localize`Store backups in any S3 compatible bucket.`,
  sourceDescription: $localize`Use files from any S3 compatible bucket as a remote source.`,
  icon: 'assets/dest-icons/s3compat.png',
  customFields: {
    bucket: {
      type: 'Bucketname',
      name: 'bucket',
      shortDescription: $localize`Bucket name`,
      longDescription: $localize`The name of the bucket. You can also paste a bucket URL from your provider, and the server, bucket and folder are filled in from it.`,
      formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      isMandatory: true,
      onPaste: onS3BucketPaste,
    },
    path: {
      type: 'Path',
      name: 'path',
      doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
      shortDescription: $localize`Folder path`,
      longDescription: $localize`Folder path`,
      formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
    },
  },
  dynamicFields: [
    {
      name: 's3-server-name',
      order: 1,
      shortDescription: $localize`Server`,
      longDescription: $localize`The hostname of the S3 compatible server to connect to. You can also paste the endpoint or bucket URL from your provider, and the server, bucket and folder are filled in from it.`,
      type: 'NonValidatedSelectableString', // Convert to string before submitting
      loadOptions: (injector) => injector.get(WebModulesService).getS3AllProviders(),
      isMandatory: true,
      formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      onPaste: onS3ServerPaste,
      acceptsPastedUrl: true,
      onValueChange: applyS3ChunkEncodingDefault,
    },
    {
      name: 'auth-username',
      isMandatory: true,
    },
    {
      name: 'auth-password',
      isMandatory: true,
    },
    S3_USE_TLS_FIELD,
    S3_DISABLE_CHUNK_ENCODING_FIELD,
  ],
  ignoredAdvancedFields: [LEGACY_S3_CLIENT_OPTION],
  mapper: {
    to: (fields: ValueOfDestinationFormGroup): string => {
      const { bucket, path } = fields.custom;
      return buildUrlFromFields(fields, bucket, null, path);
    },
    from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
      const { bucket, path } = fromUrlObj(urlObj);
      return <ValueOfDestinationFormGroup>{
        destinationType,
        custom: {
          path: path,
          bucket: bucket,
        },
        ...fromSearchParams(destinationType, urlObj),
      };
    },
  },
};

export const DESTINATION_CONFIG: DestinationConfig = [
  {
    key: 'file',
    displayName: $localize`File system`,
    description: $localize`Store backups on your local file system.`,
    sourceDescription: $localize`Use files from your local file system as a remote source.`,
    icon: 'assets/dest-icons/file-system.png',
    searchTerms: 'local disk harddrive localdisk filesystem unc server share drive',
    sortOrder: 110,
    customFields: {
      path: {
        type: 'FolderTree',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`File path`,
        longDescription: $localize`The path to store the backup`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
    },
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const hasLeadingSlash = plainPath.startsWith('file:///');
        const _tempPath = decodeURIComponent(
          (hasLeadingSlash ? plainPath.split('file:///')[1] : plainPath.split('file://')[1]).split('?')[0]
        );
        const isWindows =
          _tempPath.slice(1).startsWith(':\\') || _tempPath.slice(1).startsWith(':/') || _tempPath.startsWith('\\\\'); // Check for drive letter or UNC path

        const path = isWindows ? _tempPath : '/' + _tempPath;

        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'duplicati',
    displayName: $localize`Duplicati Storage`,
    description: $localize`Store backups with Duplicati Storage.`,
    sourceDescription: $localize`Use files from Duplicati Storage as a remote source.`,
    icon: 'assets/dest-icons/duplicati.png',
    searchTerms: 'duplicati internal built-in',
    sortOrder: 100,
    dynamicFields: [
      {
        name: 'duplicati-backup-id',
        type: 'DuplicatiBackupId',
        isMandatory: true,
        shortDescription: $localize`Unique Backup ID`,
        longDescription: $localize`A unique identifier for the backup job. It is recommended to not change this value.`,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        return buildUrlFromFields(fields, null, null, null);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          ...fromSearchParams(destinationType, urlObj),
        };
      },
      default: (backupName: string): string => {
        if (backupName && backupName.length > 0)
          return `duplicati://?duplicati-backup-id=${encodeURIComponent(backupName)}`;

        return 'duplicati://';
      },
    },
  },
  {
    key: 'ssh',
    displayName: $localize`SFTP (SSH)`,
    description: $localize`Store backups with SFTP (SSH).`,
    sourceDescription: $localize`Use files from SFTP (SSH) as a remote source.`,
    icon: 'assets/dest-icons/ssh.png',
    searchTerms: 'sftp scp secure shell',
    sortOrder: 80,
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`The server to connect to`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`The port to connect to`,
        formElement: (defaultValue?: string) =>
          fb.control<string>(defaultValue ?? '', [Validators.required, Validators.max(65535)]),
      },
      path: {
        type: 'Path',
        name: 'path',
        shortDescription: $localize`Folder path`,
        longDescription: $localize`Folder path`,
        doubleSlash: {
          type: 'warning',
          message: $localize`Using a leading slash makes the path absolute, pointing to the root of the filesystem.`,
        },
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        longDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        longDescription: $localize`Password`,
      },
    ],
    advancedFields: [
      {
        type: 'FileTree',
        name: 'ssh-keyfile',
        accepts: '.key,',
        shortDescription: $localize`This is a path to a private key file locally on the machine`,
        longDescription: $localize`This is a path to a private key file locally on the machine`,
      },
      {
        type: 'FreeText',
        name: 'ssh-key',
        shortDescription: $localize`SSH private key`,
        longDescription: $localize`An SSH private key. Supported formats are OpenSSL, OpenSSH, PuTTY, and PEM.`,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { server, port, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server,
            port,
            path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 's3',
    displayName: $localize`S3 Compatible`,
    description: $localize`Store backups in any S3 compatible bucket.`,
    sourceDescription: $localize`Use files from any S3 compatible bucket as a remote source.`,
    icon: 'assets/dest-icons/s3compat.png',
    searchTerms:
      'spaces cloud digitalocean cloudian minio linode bunnycdn oracle cloudflare alibaba huawei tencent baidu jd ucloud qiniu aliyun tcloud tencent ',
    sortOrder: 90,
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket name`,
        longDescription: $localize`The name of the bucket. You can also paste a bucket URL from your provider, and the server, bucket and folder are filled in from it.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
        onPaste: onS3BucketPaste,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Folder path`,
        longDescription: $localize`Folder path`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 's3-server-name',
        order: 1,
        shortDescription: $localize`Server`,
        longDescription: $localize`The hostname of the S3 compatible server to connect to. You can also paste the endpoint or bucket URL from your provider, and the server, bucket and folder are filled in from it.`,
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getS3AllProviders(),
        isMandatory: true,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        onPaste: onS3ServerPaste,
        acceptsPastedUrl: true,
        onValueChange: applyS3ChunkEncodingDefault,
      },
      S3_USE_TLS_FIELD,
      S3_DISABLE_CHUNK_ENCODING_FIELD,
      {
        name: 'auth-username',
        isMandatory: true,
      },
      {
        name: 'auth-password',
        isMandatory: true,
      },
    ],
    ignoredAdvancedFields: [LEGACY_S3_CLIENT_OPTION],
    advancedFields: [
      {
        name: 's3-storage-class',
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getS3StorageClasses(),
      },
      {
        name: 's3-location-constraint',
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getS3Regions(),
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket, path } = fields.custom;
        return buildUrlFromFields(fields, bucket, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { bucket, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: path,
            bucket: bucket,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
      default: (backupName: string): string => {
        return `s3://?use-ssl=true&${S3_DISABLE_CHUNK_ENCODING_OPTION}=true`;
      },
    },
  },
  {
    key: 's3',
    customKey: 's3-aws',
    displayName: $localize`Amazon S3`,
    description: $localize`Store backups in Amazon S3.`,
    sourceDescription: $localize`Use files from Amazon S3 as a remote source.`,
    icon: 'assets/dest-icons/aws.png',
    searchTerms: 'amazon aws',
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket name`,
        longDescription: $localize`The name of the bucket. You can also paste a bucket URL from your provider, and the server, bucket and folder are filled in from it.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
        onPaste: onS3BucketPaste,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Folder path`,
        longDescription: $localize`Folder path`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 's3-server-name',
        order: 1,
        shortDescription: $localize`Server`,
        longDescription: $localize`The hostname of the S3 compatible server to connect to. You can also paste the endpoint or bucket URL from your provider, and the server, bucket and folder are filled in from it.`,
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) =>
          injector.get(WebModulesService).getS3ProvidersFiltered((x) => x.value.endsWith('.amazonaws.com')),
        isMandatory: true,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        onPaste: onS3ServerPaste,
        acceptsPastedUrl: true,
      },
      S3_USE_TLS_FIELD,
      S3_DISABLE_CHUNK_ENCODING_FIELD,
      {
        name: 'auth-username',
        isMandatory: true,
      },
      {
        name: 'auth-password',
        isMandatory: true,
      },
    ],
    ignoredAdvancedFields: [LEGACY_S3_CLIENT_OPTION],
    advancedFields: [
      {
        name: 's3-storage-class',
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getS3StorageClasses(),
      },
      {
        name: 's3-location-constraint',
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getS3Regions(),
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket, path } = fields.custom;
        if (fields.dynamic['s3-server-name']?.endsWith('.amazonaws.com')) fields.destinationType = `s3`;
        return buildUrlFromFields(fields, bucket, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { bucket, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: path,
            bucket: bucket,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
      default: (backupName: string): string => {
        return `s3-aws://?use-ssl=true&${S3_DISABLE_CHUNK_ENCODING_OPTION}=false`;
      },
      intercept: (urlObj: UrlLike): boolean => {
        return urlObj.searchParams.get('s3-server-name')?.endsWith('.amazonaws.com') ?? false;
      },
    },
  },
  {
    key: 'gcs',
    displayName: $localize`Google Cloud Storage`,
    description: $localize`Store backups in Google Cloud Storage.`,
    sourceDescription: $localize`Use files from Google Cloud Storage as a remote source.`,
    icon: 'assets/dest-icons/google-cloud.png',
    oauthField: 'authid',
    searchTerms: 'gcp googlecloud',
    sortOrder: 70,
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket name`,
        longDescription: $localize`Bucket name`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Folder path`,
        longDescription: $localize`Folder path`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        isMandatory: true,
        longDescription: $localize`An OAuth token with access to the Google Cloud Storage. Not required if service account JSON is provided.`,
      },
    ],
    advancedFields: [
      {
        name: 'gcs-location',
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getGcsLocations(),
      },
      {
        name: 'gcs-storage-class',
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => injector.get(WebModulesService).getGcsStorageClasses(),
      },
      {
        name: 'gcs-service-account-file',
        type: 'FileTree',
        accepts: '.json,',
        shortDescription: $localize`Service account JSON file`,
        longDescription: $localize`Pick the path to a file with service account JSON.`,
      },
      {
        name: 'gcs-service-account-json',
        type: 'FreeText',
        shortDescription: $localize`Service account JSON`,
        longDescription: $localize`Paste the service account JSON here.`,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket, path } = fields.custom;
        return buildUrlFromFields(fields, bucket, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { bucket, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: path,
            bucket: bucket,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'googledrive',
    displayName: $localize`Google Drive`,
    description: $localize`Store backups in Google Drive.`,
    sourceDescription: $localize`Use files from Google Drive as a remote source.`,
    icon: 'assets/dest-icons/google-drive.png',
    oauthField: 'authid',
    searchTerms: 'gdrive',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Folder path`,
        longDescription: $localize`Folder path`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        type: 'Password',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'pcloud',
    displayName: $localize`pCloud`,
    description: $localize`Store backups in pCloud.`,
    sourceDescription: $localize`Use files from pCloud as a remote source.`,
    icon: 'assets/dest-icons/pcloud.png',
    oauthField: 'authid',
    customFields: {
      server: {
        type: 'Enumeration',
        name: 'server',
        loadOptions: () => {
          return signal([
            {
              key: 'pCloud Global',
              value: 'api.pcloud.com',
            },
            {
              key: 'pCloud Europe',
              value: 'eapi.pcloud.com',
            },
          ]);
        },
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Folder path`,
        longDescription: $localize`Folder path`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        type: 'Password',
        oauthVersion: 2,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { server, path } = fields.custom;
        return buildUrlFromFields(fields, server, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'azure',
    displayName: $localize`Azure Blob Storage`,
    description: $localize`Store backups in Azure Blob Storage.`,
    sourceDescription: $localize`Use files from Azure Blob Storage as a remote source.`,
    icon: 'assets/dest-icons/azure.png',
    searchTerms: 'microsoft ms',
    sortOrder: 60,
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Container name`,
        longDescription: $localize`Container name`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Account name`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Access key`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'onedrivev2',
    displayName: $localize`OneDrive`,
    description: $localize`Store backups in OneDrive.`,
    sourceDescription: $localize`Use files from OneDrive as a remote source.`,
    icon: 'assets/dest-icons/one-drive.png',
    oauthField: 'authid',
    searchTerms: 'micorsoft ms',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'od4b',
    displayName: $localize`OneDrive Business (deprecated)`,
    description: $localize`Store backups in OneDrive Business. Deprecated, use Sharepoint instead.`,
    sourceDescription: $localize`Use files from OneDrive Business as a remote source. Deprecated, use SharePoint instead.`,
    icon: 'assets/dest-icons/one-drive.png',
    searchTerms: 'microsoft ms',
    sortOrder: -1,
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Account name`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Access key`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { port, server, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'mssp',
    displayName: $localize`Microsoft SharePoint (deprecated)`,
    description: $localize`Store backups in Microsoft SharePoint using legacy API.`,
    sourceDescription: $localize`Use files from Microsoft SharePoint as a remote source using the legacy API.`,
    icon: 'assets/dest-icons/sharepoint.png',
    searchTerms: 'microsoft ms',
    sortOrder: -1,
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'String',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Account name`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Access key`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { port, server, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'sharepoint',
    displayName: $localize`Microsoft SharePoint`,
    description: $localize`Store backups in Microsoft SharePoint.`,
    sourceDescription: $localize`Use files from Microsoft SharePoint as a remote source.`,
    icon: 'assets/dest-icons/sharepoint.png',
    oauthField: 'authid',
    searchTerms: 'microsoft ms',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'site-id',
        isMandatory: true,
      },
      {
        name: 'authid',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'dropbox',
    displayName: $localize`Dropbox`,
    description: $localize`Store backups in Dropbox.`,
    sourceDescription: $localize`Use files from Dropbox as a remote source.`,
    icon: 'assets/dest-icons/dropbox.png',
    oauthField: 'authid',
    searchTerms: 'dbx',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'box',
    displayName: $localize`Box.com`,
    description: $localize`Store backups in Box.com.`,
    sourceDescription: $localize`Use files from Box.com as a remote source.`,
    icon: 'assets/dest-icons/box-com.png',
    oauthField: 'authid',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'jottacloud',
    displayName: $localize`Jottacloud`,
    description: $localize`Store backups in Jottacloud.`,
    sourceDescription: $localize`Use files from Jottacloud as a remote source.`,
    icon: 'assets/dest-icons/jottacloud.png',
    oauthField: 'authid',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'b2',
    displayName: $localize`B2 Cloud Storage`,
    description: $localize`Store backups in B2 Cloud Storage.`,
    sourceDescription: $localize`Use files from B2 Cloud Storage as a remote source.`,
    icon: 'assets/dest-icons/backblaze.png',
    searchTerms: 'backblaze',
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket name`,
        longDescription: $localize`Bucket name`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
        validate: (value: string) => {
          function isValidBucketnameB2(name: string): boolean {
            if (!name) return false;

            const length = name.length;

            // Length between 3 and 63 characters
            if (length < 6 || length > 63) return false;

            // Must be letters, numbers, dots, or hyphens
            if (!/^[a-zA-Z0-9.-]+$/.test(name)) return false;

            // Must start and end with a letter or number
            if (!/^[a-zA-Z0-9]/.test(name) || !/[a-zA-Z0-9]$/.test(name)) return false;

            // Cannot be formatted like an IP address
            if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return false;

            // Cannot contain adjacent periods or dashes next to periods
            if (/(\.\.)|(\.-)|(-\.)/.test(name)) return false;

            // Cannot start with "b2-"
            if (name.toLowerCase().startsWith('b2-')) return false;

            return true;
          }
          return isValidBucketnameB2(value) ? null : { type: 'error', message: $localize`Invalid bucket name.` };
        },
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path in the bucket`,
        longDescription: $localize`Path in the bucket`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Application ID`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Application Key`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        const { bucket, path } = fields.custom;
        return buildUrlFromFields(fields, bucket, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { bucket, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: path,
            bucket: bucket,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'e2',
    displayName: $localize`IDrive e2`,
    description: $localize`Store backups in IDrive e2.`,
    sourceDescription: $localize`Use files from IDrive e2 as a remote source.`,
    icon: 'assets/dest-icons/idrive-e2.png',
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket name`,
        longDescription: $localize`Bucket name`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      path: {
        type: 'String',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path in the bucket`,
        longDescription: $localize`Path in the bucket`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Access ID`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Access Secret`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        const { bucket, path } = fields.custom;
        return buildUrlFromFields(fields, bucket, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { bucket, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            bucket: bucket,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'mega',
    displayName: $localize`Mega.nz`,
    description: $localize`Store backups in Mega.nz.`,
    sourceDescription: $localize`Use files from Mega.nz as a remote source.`,
    icon: 'assets/dest-icons/mega-nz.png',
    sortOrder: -1,
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        const path = fields.custom.path;
        return buildUrlFromFields(fields, null, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'msgroup',
    displayName: $localize`Microsoft Office 365 Group`,
    description: $localize`Store backups in Microsoft Office 365 Group.`,
    sourceDescription: $localize`Use files from Microsoft Office 365 Group as a remote source.`,
    icon: 'assets/dest-icons/office-365.png',
    oauthField: 'authid',
    searchTerms: 'ms',
    customFields: {
      groupEmail: {
        type: 'Email',
        name: 'groupEmail',
        shortDescription: $localize`Group email`,
        longDescription: $localize`Group email`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? '', [Validators.email]),
        isMandatory: true,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'authid',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'cloudfiles',
    displayName: $localize`Rackspace CloudFiles`,
    description: $localize`Store backups in Rackspace CloudFiles.`,
    sourceDescription: $localize`Use files from Rackspace CloudFiles as a remote source.`,
    icon: 'assets/dest-icons/rackspace.png',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { port, server, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'rclone',
    displayName: $localize`Rclone`,
    description: $localize`Store backups in Rclone.`,
    sourceDescription: $localize`Use files from Rclone as a remote source.`,
    icon: 'assets/dest-icons/rclone.png',
    searchTerms: 'rcl',
    dynamicFields: [
      {
        name: 'rclone-local-repository',
        shortDescription: $localize`Local repository`,
        defaultValue: '',
      },
      {
        name: 'rclone-remote-repository',
        shortDescription: $localize`Remote repository`,
        defaultValue: '',
      },
      {
        name: 'rclone-remote-path',
        type: 'Path',
        shortDescription: $localize`Path on remote repository`,
        defaultValue: '',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const rcloneRemoteRepository = fields.dynamic['rclone-remote-repository'];
        const rcloneRemotePath = fields.dynamic['rclone-remote-path'];
        const rest = Object.entries(fields.dynamic).filter(
          ([key]) => !['rclone-remote-repository', 'rclone-remote-path'].includes(key)
        );

        return buildUrl(fields.destinationType ?? 'rclone', rcloneRemoteRepository, null, rcloneRemotePath, [
          ...Object.entries(fields.advanced ?? {}),
          ...rest,
        ]);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { advanced, dynamic } = fromSearchParams(destinationType, urlObj);
        const { bucket, path } = fromUrlObj(urlObj);

        return <ValueOfDestinationFormGroup>{
          destinationType,
          dynamic: {
            'rclone-remote-repository': bucket,
            'rclone-remote-path': path,
            ...dynamic,
          },
          advanced: {
            ...advanced,
          },
        };
      },
    },
  },

  // Validated against the old destination test url
  {
    key: 'openstack',
    displayName: $localize`OpenStack Object Storage`,
    description: $localize`Store backups in OpenStack Object Storage.`,
    sourceDescription: $localize`Use files from OpenStack Object Storage as a remote source.`,
    icon: 'assets/dest-icons/open-stack.png',
    searchTerms: 'swift',
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket`,
        longDescription: $localize`Bucket`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
    },
    dynamicFields: [
      {
        name: 'openstack-authuri',
        shortDescription: $localize`Auth URI`,
        type: 'Enumeration',
        loadOptions: (injector) => injector.get(WebModulesService).getOpenstackProviders(),
        isMandatory: true,
      },
      {
        name: 'openstack-version',
        shortDescription: $localize`Version`,
        type: 'Enumeration',
        loadOptions: (injector) => injector.get(WebModulesService).getOpenstackVersions(),
      },
      {
        name: 'openstack-domain-name',
        type: 'Hostname',
        shortDescription: $localize`Domain name`,
      },
      {
        name: 'openstack-tenant-name',
        shortDescription: $localize`Tenant name`,
      },
      {
        name: 'openstack-region',
        shortDescription: $localize`Region`,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket } = fields.custom;
        return buildUrlFromFields(fields, bucket, null, null);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { bucket, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: path,
            bucket: bucket,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },

  // Validated against the old destination test url
  {
    key: 'webdav',
    displayName: $localize`WebDAV`,
    description: $localize`Store backups in WebDAV.`,
    sourceDescription: $localize`Use files from WebDAV as a remote source.`,
    icon: 'assets/dest-icons/webdav.png',
    searchTerms: 'web dav',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'use-ssl',
        shortDescription: $localize`Use SSL`,
      },
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        isMandatory: true,
      },
    ],
    advancedFields: [
      {
        type: 'FileTree',
        name: 'debug-propfind-file',
        accepts: '.txt,.log',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { server, port, path } = fields.custom;
        const normalizedPath = typeof path === 'string' ? path.replace(/^\/+/, '') : path;
        return buildUrlFromFields(fields, server, port, normalizedPath);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },

  {
    key: 'webdav',
    customKey: YANDEX_DISK_KEY,
    backupDestinationOnly: true,
    displayName: $localize`Yandex Disk`,
    description: $localize`Store backups in Yandex Disk using WebDAV.`,
    sourceDescription: null,
    icon: 'assets/dest-icons/webdav.png',
    searchTerms: 'yandex',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        shortDescription: $localize`Folder`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      { name: 'auth-username', shortDescription: $localize`Username`, isMandatory: true },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        longDescription: $localize`Create a WebDAV app password in Yandex ID and use it here.`,
        isMandatory: true,
      },
    ],
    ignoredAdvancedFields: ['use-ssl'],
    mapper: {
      to: ({ custom, advanced, dynamic }) => {
        const folder = encodePathPreservingSlashes((custom.path ?? '').replace(/^\/+/, ''));
        const options = { ...advanced, ...dynamic };
        delete options['use-ssl'];
        return `webdav://${YANDEX_DISK_HOST}/${folder}${toSearchParams([['use-ssl', 'true'], ...Object.entries(options)])}`;
      },
      from: (_destinationType, urlObj) => {
        const { advanced, dynamic } = fromSearchParams(YANDEX_DISK_KEY, urlObj);
        delete advanced['use-ssl'];
        if (urlObj.username) dynamic['auth-username'] ??= decodeURIComponent(urlObj.username);
        if (urlObj.password) dynamic['auth-password'] ??= decodeURIComponent(urlObj.password);
        return { destinationType: YANDEX_DISK_KEY, custom: { path: fromUrlObj(urlObj).path }, advanced, dynamic };
      },
      default: () => `webdav://${YANDEX_DISK_HOST}/?use-ssl=true`,
      intercept: (urlObj) =>
        ['webdav:', 'webdavs:'].includes(urlObj.protocol) &&
        [YANDEX_DISK_HOST, 'webdav.yandex.com'].includes(urlObj.hostname.toLowerCase()),
    },
  },

  {
    key: 'webdav',
    customKey: NEXTCLOUD_KEY,
    displayName: $localize`Nextcloud / ownCloud`,
    description: $localize`Store backups in Nextcloud or ownCloud Server using WebDAV.`,
    sourceDescription: $localize`Use files from Nextcloud or ownCloud Server as a remote source.`,
    icon: 'assets/dest-icons/webdav.png',
    searchTerms: 'nextcloud owncloud',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Enter the server name or paste the WebDAV URL from the Files settings.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
        onPaste: onNextcloudServerPaste,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        shortDescription: $localize`Folder`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      userId: {
        type: 'String',
        name: 'userId',
        shortDescription: $localize`WebDAV user ID (optional)`,
        longDescription: $localize`Use the user ID from the WebDAV URL if it differs from your login name.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      installationPath: {
        type: 'String',
        name: 'installationPath',
        shortDescription: $localize`Installation path (optional)`,
        longDescription: $localize`Enter the path before remote.php if the server is installed in a subfolder.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      { name: 'use-ssl', shortDescription: $localize`Use SSL` },
      { name: 'auth-username', shortDescription: $localize`Username`, isMandatory: true },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        longDescription: $localize`Use an app password if your account uses two-factor authentication.`,
        isMandatory: true,
      },
    ],
    advancedFields: [{ type: 'FileTree', name: 'debug-propfind-file', accepts: '.txt,.log' }],
    mapper: {
      to: (fields) => {
        const { server, port, path, installationPath, userId } = fields.custom;
        const username = fields.dynamic['auth-username'];
        const args = [...Object.entries(fields.advanced), ...Object.entries(fields.dynamic)];
        if (!server || !username) {
          // Keep the provider selected and the entered fields editable before a URL can be built.
          return (
            NEXTCLOUD_KEY +
            '://' +
            toSearchParams([
              ...args,
              ...NEXTCLOUD_CUSTOM_FIELDS.filter((key) => fields.custom[key]).map((key): [string, unknown] => [
                `nextcloud-${key}`,
                fields.custom[key],
              ]),
            ])
          );
        }

        const prefix = encodePathPreservingSlashes((installationPath ?? '').replace(/^\/+|\/+$/g, ''));
        const folder = encodePathPreservingSlashes((path ?? '').replace(/^\/+/, ''));
        return (
          buildUrl('webdav', server, port, null, []) +
          (prefix ? `/${prefix}` : '') +
          NEXTCLOUD_DAV_PATH +
          encodeURIComponent(userId || username) +
          '/' +
          folder +
          toSearchParams(args)
        );
      },
      from: (_destinationType, urlObj, plainPath) => {
        const { advanced, dynamic } = fromSearchParams(NEXTCLOUD_KEY, urlObj);
        if (plainPath.startsWith(NEXTCLOUD_KEY + '://')) {
          const custom = Object.fromEntries(
            NEXTCLOUD_CUSTOM_FIELDS.map((key) => {
              const draftKey = `nextcloud-${key}`;
              const value = advanced[draftKey] ?? '';
              delete advanced[draftKey];
              return [key, value];
            })
          );
          return { destinationType: NEXTCLOUD_KEY, custom, advanced, dynamic };
        }

        const { server, port } = fromUrlObj(new UrlLike(plainPath));
        const path = parseNextcloudPath(urlObj.pathname)!;
        const username =
          dynamic['auth-username'] ?? (urlObj.username ? decodeURIComponent(urlObj.username) : path.userId);
        dynamic['auth-username'] = username;
        return {
          destinationType: NEXTCLOUD_KEY,
          custom: { ...path, server, port, userId: username === path.userId ? '' : path.userId },
          advanced,
          dynamic,
        };
      },
      default: () => NEXTCLOUD_KEY + '://?use-ssl=true',
      intercept: (urlObj) =>
        ['webdav:', 'webdavs:'].includes(urlObj.protocol) && parseNextcloudPath(urlObj.pathname) !== null,
    },
  },

  {
    key: 'aftp',
    displayName: $localize`Alternative FTP`,
    description: $localize`Store backups in FTP.`,
    sourceDescription: $localize`Use files from FTP as a remote source.`,
    icon: 'assets/dest-icons/ftp.png',
    searchTerms: 'alt file transfer protocol ftps',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        doubleSlash: {
          type: 'warning',
          message: $localize`Using a leading slash makes the path absolute, pointing to the root of the filesystem.`,
        },
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { server, port, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },

  {
    key: 'ftp',
    displayName: $localize`FTP`,
    description: $localize`Store backups in FTP.`,
    sourceDescription: $localize`Use files from FTP as a remote source.`,
    icon: 'assets/dest-icons/ftp.png',
    searchTerms: 'file transfer protocol ftps',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        doubleSlash: {
          type: 'warning',
          message: $localize`Using a leading slash makes the path absolute, pointing to the root of the filesystem.`,
        },
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { port, server, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },

  // Validated against the old destination test url
  {
    key: 'sia',
    displayName: $localize`Sia Decentralized Cloud`,
    description: $localize`Store backups in Sia Decentralized Cloud.`,
    sourceDescription: $localize`Use files from Sia Decentralized Cloud as a remote source.`,
    icon: 'assets/dest-icons/sia-cloud.png',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
    },
    dynamicFields: ['sia-targetpath', 'sia-password', 'sia-redundancy'],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const server = fields.custom.server;
        const targetpath = fields.dynamic['sia-targetpath'];
        const urlParams = [
          ...Object.entries(fields.advanced),
          ...Object.entries(fields.dynamic).filter(([key]) => key !== 'sia-targetpath'),
        ];

        return buildUrl(fields.destinationType ?? 'sia', server, null, targetpath, urlParams);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },

  // Validated against the old destination test url
  {
    key: 'cos',
    displayName: $localize`Tencent COS`,
    description: $localize`Store backups in Tencent COS.`,
    sourceDescription: $localize`Use files from Tencent COS as a remote source.`,
    icon: 'assets/dest-icons/tencent-cloud.png',
    customFields: {
      bucket: {
        name: 'bucket',
        type: 'Bucketname',
        shortDescription: $localize`Bucket`,
        isMandatory: true,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'cos-region',
        shortDescription: $localize`Region`,
      },
      {
        name: 'cos-app-id',
        shortDescription: $localize`COS App Id`,
        isMandatory: true,
      },
      {
        name: 'cos-secret-id',
        shortDescription: $localize`COS Secret Id`,
        isMandatory: true,
      },
      {
        name: 'cos-secret-key',
        shortDescription: $localize`COS Secret Key`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket, path } = fields.custom;
        const patched = {
          ...fields,
          advanced: {
            ...fields.advanced,
            'cos-bucket': bucket,
          },
        };

        return buildUrlFromFields(patched, null, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const searchParams = fromSearchParams(destinationType, urlObj);
        const bucket = searchParams.advanced['cos-bucket'];
        delete searchParams.advanced['cos-bucket'];

        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
            bucket: bucket,
          },
          ...searchParams,
        };
      },
    },
  },

  // Validated against the old destination test url
  {
    key: 'tahoe',
    displayName: $localize`Tahoe LAFS`,
    description: $localize`Store backups in Tahoe LAFS.`,
    sourceDescription: $localize`Use files from Tahoe LAFS as a remote source.`,
    icon: 'assets/dest-icons/tahoelafs.png',
    searchTerms: 'least authority file system',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Port`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'use-ssl',
        shortDescription: $localize`Use SSL`,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { server, port, path } = fields.custom;
        return buildUrlFromFields(fields, server, port, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            port: port,
            path: path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'smb',
    displayName: $localize`Windows Share (SMB)`,
    description: $localize`Store backups on SMB storage.`,
    sourceDescription: $localize`Use files from SMB storage as a remote source.`,
    icon: 'assets/dest-icons/smb.png',
    searchTerms: 'cifs samba',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`Server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      share: {
        type: 'Hostname',
        name: 'share',
        shortDescription: $localize`Share Name`,
        longDescription: $localize`Share Name`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on server`,
        longDescription: $localize`Path on server`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      'transport',
      {
        name: 'auth-username',
        isMandatory: true,
      },
      {
        name: 'auth-password',
        isMandatory: true,
      },
      'auth-domain',
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { share, server, path } = fields.custom;
        return buildUrlFromFields(fields, server, null, concatPaths(share, path));
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, path } = fromUrlObj(urlObj);

        const share = path.split('/')[0];
        const subpath = path.split('/').slice(1).join('/');

        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server: server,
            share: share,
            path: subpath,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'cifs',
    displayName: $localize`CIFS (deprecated)`,
    description: $localize`Same as SMB backend, but with a different name. Use SMB instead.`,
    sourceDescription: $localize`Use files from CIFS storage as a remote source. Deprecated, use SMB instead.`,
    icon: 'assets/dest-icons/smb.png',
    sortOrder: -1,
    mapper: DESTINATION_CONFIG_DEFAULT.mapper,
  },
  {
    key: 'filen',
    displayName: $localize`Filen.io`,
    description: $localize`Store backups in Filen.io.`,
    sourceDescription: $localize`Use files from Filen.io as a remote source.`,
    icon: 'assets/dest-icons/filen.png',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on Filen`,
        longDescription: $localize`Path on Filen`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        isMandatory: true,
      },
      {
        name: 'auth-password',
        isMandatory: true,
      },
      {
        name: 'two-factor-code',
        type: 'Filen2FACode',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'filejump',
    displayName: $localize`Filejump`,
    description: $localize`Store backups in Filejump.`,
    sourceDescription: $localize`Use files from Filejump as a remote source.`,
    icon: 'assets/dest-icons/file-jump.png',
    sortOrder: -1,
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path on Filejump`,
        longDescription: $localize`Path on Filejump`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        type: 'Password',
        name: 'api-token',
        shortDescription: $localize`API Token`,
        longDescription: $localize`Filejump API Token`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      // TODO: Support password based auth?
      // 'auth-username',
      // 'auth-password'
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { path } = fields.custom;
        return buildUrlFromFields(fields, null, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },

  // Validated against the old destination test url
  {
    key: 'storj',
    customKey: 'storjAccessGrant',
    displayName: $localize`Storj Access Grant`,
    description: $localize`Store backups in Storj Access Grant.`,
    sourceDescription: $localize`Use files from Storj with an access grant as a remote source.`,
    icon: 'assets/dest-icons/storj.png',
    dynamicFields: [
      {
        name: 'storj-shared-access',
        shortDescription: $localize`Access Grant`,
        isMandatory: true,
      },
      {
        name: 'storj-bucket',
        type: 'Bucketname',
        shortDescription: $localize`Bucket`,
        isMandatory: true,
      },
      {
        name: 'storj-folder',
        type: 'Path',
        shortDescription: $localize`Path on server`,
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
      },
      {
        name: 'storj-satellite',
        shortDescription: $localize`Satellite`,
        type: 'NonValidatedSelectableString',
        loadOptions: (injector) => injector.get(WebModulesService).getStorjSatellites(),
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const obj = { 'storj-auth-method': 'Acccess grant' };
        const urlParams = toSearchParams([
          ...Object.entries(fields.advanced),
          ...Object.entries(fields.dynamic),
          ...Object.entries(obj),
        ]);
        return `storj://storj.io/config${urlParams}`;
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const fields = fromSearchParams(destinationType, urlObj);
        delete fields.advanced['storj-auth-method'];
        return <ValueOfDestinationFormGroup>{
          destinationType,
          ...fields,
        };
      },

      intercept: (urlObj: UrlLike): boolean => {
        if (urlObj.protocol !== 'storj:') return false;

        if (urlObj.searchParams.get('storj-shared-access')) return true;
        if (urlObj.searchParams.get('storj-auth-method') === 'Acccess grant') return true;

        return false;
      },

      default: () => 'storj://?storj-shared-access=&storj-auth-method=Acccess+grant',
    },
  },

  // Validated against the old destination test url
  {
    key: 'storj',
    customKey: 'storjApiKey',
    displayName: $localize`Storj API Key`,
    description: $localize`Store backups in Storj API Key.`,
    sourceDescription: $localize`Use files from Storj with an API key as a remote source.`,
    icon: 'assets/dest-icons/storj.png',
    dynamicFields: [
      {
        name: 'storj-satellite',
        shortDescription: $localize`Satellite`,
        type: 'NonValidatedSelectableString',
        loadOptions: (injector) => injector.get(WebModulesService).getStorjSatellites(),
        isMandatory: true,
      },
      {
        name: 'storj-api-key',
        shortDescription: $localize`API Key`,
        isMandatory: true,
      },
      {
        name: 'storj-secret',
        shortDescription: $localize`Secret`,
        isMandatory: true,
      },
      {
        name: 'storj-bucket',
        type: 'Bucketname',
        shortDescription: $localize`Bucket`,
        isMandatory: true,
      },
      {
        name: 'storj-folder',
        type: 'Path',
        shortDescription: $localize`Path on server`,
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const obj = { 'storj-auth-method': 'API key' };
        const urlParams = toSearchParams([
          ...Object.entries(fields.advanced),
          ...Object.entries(fields.dynamic),
          ...Object.entries(obj),
        ]);

        return `storj://storj.io/config${urlParams}`;
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const fields = fromSearchParams('storjApiKey', urlObj);
        delete fields.advanced['storj-auth-method'];
        return <ValueOfDestinationFormGroup>{
          destinationType,
          ...fields,
        };
      },

      intercept: (urlObj: UrlLike): boolean => {
        if (urlObj.protocol !== 'storj:') return false;

        if (urlObj.searchParams.get('storj-api-key')) return true;
        if (urlObj.searchParams.get('storj-secret')) return true;
        if (urlObj.searchParams.get('storj-auth-method') === 'API key') return true;

        return false;
      },

      default: () => 'storj://?storj-api-key=&storj-secret=&storj-auth-method=API+key',
    },
  },
  {
    key: 'aliyunoss',
    displayName: $localize`Aliyun OSS`,
    description: $localize`Store backups in Aliyun OSS`,
    sourceDescription: $localize`Use files from Aliyun OSS as a remote source.`,
    icon: 'assets/dest-icons/aliyun.png',
    customFields: {
      bucket: {
        type: 'Bucketname',
        name: 'bucket',
        shortDescription: $localize`Bucket name`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path in bucket`,
        longDescription: $localize`Path in bucket`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'oss-endpoint',
        isMandatory: true,
      },
      {
        name: 'oss-access-key-id',
        isMandatory: true,
      },
      {
        name: 'oss-access-key-secret',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket, path } = fields.custom;
        const patched = {
          ...fields,
          advanced: {
            ...fields.advanced,
            'oss-bucket-name': bucket,
          },
        };

        return buildUrlFromFields(patched, null, null, path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const searchParams = fromSearchParams(destinationType, urlObj);
        const bucket = searchParams.advanced['oss-bucket-name'];
        delete searchParams.advanced['oss-bucket-name'];

        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
            bucket: bucket,
          },
          ...searchParams,
        };
      },
    },
  },
  {
    key: 'office365',
    displayName: $localize`Microsoft 365`,
    description: $localize`Create backups of Microsoft 365 data.`,
    sourceDescription: $localize`Use Microsoft 365 data as a remote source.`,
    searchTerms: 'office o365 office365 m365 ms365',
    icon: 'assets/dest-icons/office365.png',
    isNonFree: true,
    dynamicFields: [
      {
        name: 'auth-username',
        shortDescription: $localize`Client ID`,
        longDescription: $localize`Application (client) ID from your Azure AD app registration.`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Client Secret`,
        longDescription: $localize`Client Secret from your Azure AD app registration.`,
        isMandatory: true,
      },
      {
        name: 'office365-tenant-id',
        shortDescription: $localize`Tenant ID`,
        isMandatory: true,
      },
    ],
    advancedFields: [
      {
        name: 'office365-certificate-path',
        type: 'FileTree',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const urlParams = toSearchParams([...Object.entries(fields.advanced), ...Object.entries(fields.dynamic)]);
        return `office365://${urlParams}`;
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { advanced, dynamic } = fromSearchParams(destinationType, urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          advanced: {
            ...advanced,
          },
          dynamic: {
            ...dynamic,
          },
        };
      },
    },
  },
  {
    key: 'imap',
    displayName: $localize`IMAP mailbox`,
    description: $localize`Create backups of an IMAP mailbox.`,
    sourceDescription: $localize`Use the messages of an IMAP mailbox as a remote source.`,
    searchTerms: 'imap mail email e-mail mailbox inbox',
    icon: 'assets/dest-icons/imap.svg',
    customFields: {
      server: {
        type: 'Hostname',
        name: 'server',
        shortDescription: $localize`Server`,
        longDescription: $localize`The name of the IMAP server, such as imap.example.com.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        isMandatory: true,
      },
      port: {
        type: 'Integer',
        name: 'port',
        shortDescription: $localize`Port`,
        longDescription: $localize`Leave empty to use port 993 with SSL and port 143 without it.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
      path: {
        // Not a Path field, as the folder browser lists the escaped names of the backup
        type: 'String',
        name: 'path',
        shortDescription: $localize`Mail folder`,
        longDescription: $localize`The mail folder to back up, with the folders below it. Separate the levels with a slash, as in Archive/2025. Leave empty for the whole mailbox.`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'use-ssl',
        shortDescription: $localize`Use SSL`,
        longDescription: $localize`Encrypt the connection from the start. Without this, the connection is only encrypted if the server offers it.`,
      },
      {
        name: 'auth-username',
        shortDescription: $localize`Username`,
        isMandatory: true,
      },
      {
        name: 'auth-password',
        shortDescription: $localize`Password`,
        longDescription: $localize`Some mail providers need an app password here instead of the password of the account.`,
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { server, port, path } = fields.custom;
        const folder = typeof path === 'string' ? path.replace(/^\/+/, '') : path;
        return buildUrlFromFields(fields, server, port, folder);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { server, port, path } = fromUrlObj(urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            server,
            port,
            path,
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
      default: () => 'imap://?use-ssl=true',
    },
  },
  {
    key: 'googleworkspace',
    displayName: $localize`Google Workspace`,
    description: $localize`Create backups of Google Workspace data.`,
    sourceDescription: $localize`Use Google Workspace data as a remote source.`,
    icon: 'assets/dest-icons/googleworkspace.png',
    isNonFree: true,
    dynamicFields: [
      {
        name: 'google-admin-email',
        type: 'Email',
        shortDescription: $localize`Admin Email`,
        longDescription: $localize`Email address of the Google Workspace admin user.`,
        isMandatory: true,
      },
      {
        name: 'google-service-account-json',
        type: 'FreeText',
        shortDescription: $localize`Service account JSON`,
        longDescription: $localize`Paste the service account JSON here.`,
        isMandatory: true,
      },
    ],
    advancedFields: [
      {
        name: 'google-service-account-file',
        type: 'FileTree',
        accepts: '.json,',
        shortDescription: $localize`Service account JSON file`,
        longDescription: $localize`Pick the path to a file with service account JSON.`,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const urlParams = toSearchParams([...Object.entries(fields.advanced), ...Object.entries(fields.dynamic)]);
        return `googleworkspace://${urlParams}`;
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        const { advanced, dynamic } = fromSearchParams(destinationType, urlObj);
        return <ValueOfDestinationFormGroup>{
          destinationType,
          advanced: {
            ...advanced,
          },
          dynamic: {
            ...dynamic,
          },
        };
      },
    },
  },
  {
    key: POSTGRESQL_SCHEME,
    displayName: $localize`PostgreSQL`,
    description: $localize`Create backups of a PostgreSQL database.`,
    sourceDescription: $localize`Use a PostgreSQL database as a remote source.`,
    searchTerms: 'postgres postgresql pg pgsql database sql supabase neon',
    icon: 'assets/dest-icons/postgresql.svg',
    dynamicFields: [
      {
        name: POSTGRESQL_HOST_OPTION,
        type: 'Hostname',
        order: 1,
        shortDescription: $localize`Host`,
        longDescription: $localize`The host name of the database server.`,
        isMandatory: true,
      },
      {
        name: POSTGRESQL_PORT_OPTION,
        order: 2,
        shortDescription: $localize`Port`,
      },
      {
        name: POSTGRESQL_DATABASE_OPTION,
        order: 3,
        shortDescription: $localize`Database`,
        longDescription: $localize`The name of the database to back up. A backup covers one database.`,
        isMandatory: true,
      },
      {
        name: POSTGRESQL_USERNAME_OPTION,
        order: 4,
        shortDescription: $localize`Username`,
        longDescription: $localize`The role the backup connects as. A read-only role is enough.`,
        isMandatory: true,
      },
      {
        name: POSTGRESQL_PASSWORD_OPTION,
        order: 5,
        shortDescription: $localize`Password`,
      },
      {
        name: POSTGRESQL_SSLMODE_OPTION,
        order: 6,
        shortDescription: $localize`TLS mode`,
      },
    ],
    advancedFields: [
      {
        name: POSTGRESQL_SSLROOTCERT_OPTION,
        type: 'FileTree',
        accepts: '.crt,.pem,.cer,',
      },
      {
        // The certificate itself, pasted or dropped as a file, for where there is no file to point to
        name: POSTGRESQL_SSLROOTCERT_CONTENT_OPTION,
        type: 'FreeText',
        shortDescription: $localize`Root certificate`,
        longDescription: $localize`The root certificate the server certificate is verified against, as PEM text. Use this or the path to a certificate file, not both.`,
      },
      {
        name: POSTGRESQL_CLIENT_PATH_OPTION,
        type: 'FolderTree',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const urlParams = toSearchParams(
          postgresqlOptionsInUrlOrder({ ...(fields.advanced ?? {}), ...(fields.dynamic ?? {}) })
        );
        return `${POSTGRESQL_SCHEME}://${urlParams}`;
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        // A pasted connection string has a host part; the source URL itself only has named options.
        // The scheme is not checked here, as a URL with a host part is parsed with a stand-in scheme.
        const { advanced, dynamic } = urlObj.hostname
          ? { advanced: {}, dynamic: postgresqlConnectionStringToOptions(urlObj) }
          : fromSearchParams(POSTGRESQL_SCHEME, urlObj);

        return <ValueOfDestinationFormGroup>{
          destinationType: POSTGRESQL_SCHEME,
          advanced: {
            ...advanced,
          },
          dynamic: {
            ...dynamic,
          },
        };
      },
      // Hosting platforms hand out connection strings with either scheme
      intercept: (urlObj: UrlLike) => isPostgresqlConnectionString(urlObj),
      default: (backupName: string): string => POSTGRESQL_DEFAULT_SOURCE_URL,
    },
  },
  {
    key: MYSQL_SCHEME,
    displayName: $localize`MySQL or MariaDB`,
    description: $localize`Create backups of a MySQL or MariaDB database.`,
    sourceDescription: $localize`Use a MySQL or MariaDB database as a remote source.`,
    searchTerms: 'mysql mariadb database sql',
    icon: 'assets/dest-icons/mysql.svg',
    dynamicFields: [
      {
        name: MYSQL_HOST_OPTION,
        type: 'Hostname',
        order: 1,
        shortDescription: $localize`Host`,
        longDescription: $localize`The host name of the database server.`,
        isMandatory: true,
      },
      {
        name: MYSQL_PORT_OPTION,
        order: 2,
        shortDescription: $localize`Port`,
      },
      {
        name: MYSQL_DATABASE_OPTION,
        order: 3,
        shortDescription: $localize`Database`,
        longDescription: $localize`The name of the database to back up. A backup covers one database.`,
        isMandatory: true,
      },
      {
        name: MYSQL_USERNAME_OPTION,
        order: 4,
        shortDescription: $localize`Username`,
        longDescription: $localize`The user the backup connects as. A user that can only read is enough.`,
        isMandatory: true,
      },
      {
        name: MYSQL_PASSWORD_OPTION,
        order: 5,
        shortDescription: $localize`Password`,
      },
      {
        name: MYSQL_SSLMODE_OPTION,
        order: 6,
        shortDescription: $localize`TLS mode`,
      },
    ],
    advancedFields: [
      {
        name: MYSQL_SSLCA_OPTION,
        type: 'FileTree',
        accepts: '.crt,.pem,.cer,',
      },
      {
        // The certificate itself, pasted or dropped as a file, for where there is no file to point to
        name: MYSQL_SSLCA_CONTENT_OPTION,
        type: 'FreeText',
        shortDescription: $localize`Certificate authority`,
        longDescription: $localize`The certificate the server certificate is verified against, as PEM text. Use this or the path to a certificate file, not both.`,
      },
      {
        name: MYSQL_CLIENT_PATH_OPTION,
        type: 'FolderTree',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const urlParams = toSearchParams(
          mysqlOptionsInUrlOrder({ ...(fields.advanced ?? {}), ...(fields.dynamic ?? {}) })
        );
        return `${MYSQL_SCHEME}://${urlParams}`;
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        // A pasted connection string has a host part; the source URL itself only has named options.
        // The scheme is not checked here, as a URL with a host part is parsed with a stand-in scheme.
        const { advanced, dynamic } = urlObj.hostname
          ? { advanced: {}, dynamic: mysqlConnectionStringToOptions(urlObj) }
          : fromSearchParams(MYSQL_SCHEME, urlObj);

        return <ValueOfDestinationFormGroup>{
          destinationType: MYSQL_SCHEME,
          advanced: {
            ...advanced,
          },
          dynamic: {
            ...dynamic,
          },
        };
      },
      // Hosting platforms hand out connection strings with either scheme
      intercept: (urlObj: UrlLike) => isMysqlConnectionString(urlObj),
      default: (backupName: string): string => MYSQL_DEFAULT_SOURCE_URL,
    },
  },
  {
    key: 'drimecloud',
    displayName: $localize`Drime Cloud`,
    description: $localize`Store backups in Drime Cloud.`,
    sourceDescription: $localize`Use files from Drime Cloud as a remote source.`,
    icon: 'assets/dest-icons/drime.png',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path in Drime Cloud`,
        longDescription: $localize`Path in Drime Cloud`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'api-token',
        isMandatory: true,
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup) => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'internxt',
    displayName: $localize`Internxt Drive`,
    description: $localize`Store backups in Internxt Drive. Requires a plan with CLI access.`,
    icon: 'assets/dest-icons/internxt.png',
    customFields: {
      path: {
        type: 'Path',
        name: 'path',
        doubleSlash: DEFAULT_DOUBLESLASH_CONFIG,
        shortDescription: $localize`Path in Internxt Drive`,
        longDescription: $localize`Path in Internxt Drive`,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
      },
    },
    dynamicFields: [
      {
        name: 'auth-username',
        isMandatory: true,
      },
      {
        name: 'auth-password',
        isMandatory: true,
      },
      {
        name: 'two-factor-secret',
      },
      {
        name: 'two-factor-code',
      },
    ],
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        return buildUrlFromFields(fields, null, null, fields.custom.path);
      },
      from: (destinationType: string, urlObj: UrlLike, plainPath: string) => {
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            path: getSimplePath(urlObj),
          },
          ...fromSearchParams(destinationType, urlObj),
        };
      },
    },
  },
  {
    key: 'raid0',
    displayName: $localize`RAID 0 (striping)`,
    description: $localize`Spread the backup over two or more destinations.`,
    icon: 'assets/dest-icons/nas.png',
    searchTerms: 'raid raid0 striping stripe multiple destinations',
    backupDestinationOnly: true,
    customFields: {
      destinations: {
        type: 'UrlList',
        name: 'destinations',
        shortDescription: $localize`Destinations`,
        longDescription: $localize`The full URL of each destination. The remote files are spread over them, so every destination is needed to restore.`,
        formElement: (defaultValue?: string[]) => fb.control<string[]>(defaultValue ?? ['', '']),
        isMandatory: true,
        minItems: RAID0_MIN_DESTINATIONS,
        maxItems: RAID0_MAX_DESTINATIONS,
        validateUrls: raid0DestinationsError,
      },
    },
    // The destinations are edited in their own fields
    ignoredAdvancedFields: RAID0_DESTINATION_OPTIONS,
    mapper: {
      to: (fields: ValueOfDestinationFormGroup): string => {
        const advanced = Object.entries(fields.advanced ?? {}).filter(([name]) => !isRaid0DestinationOption(name));
        return buildUrl('raid0', null, null, null, [
          ...advanced,
          ...Object.entries(fields.dynamic ?? {}),
          ...toRaid0DestinationOptions(fields.custom?.destinations),
        ]);
      },
      from: (destinationType: string, urlObj: UrlLike) => {
        const { advanced, dynamic } = fromSearchParams(destinationType, urlObj);
        for (const name of Object.keys(advanced)) {
          if (isRaid0DestinationOption(name)) delete advanced[name];
        }
        return <ValueOfDestinationFormGroup>{
          destinationType,
          custom: {
            destinations: fromRaid0DestinationOptions(urlObj.searchParams),
          },
          advanced,
          dynamic,
        };
      },
    },
  },
  CreateCustomS3ProviderEntry('rabata', 'Rabata.io', null, 'assets/dest-icons/rabata.png', ['.rabata.io']),
  CreateCustomS3ProviderEntry('wasabi', 'Wasabi Hot Storage', null, 'assets/dest-icons/wasabi.png', ['.wasabisys.com']),
  CreateCustomS3ProviderEntry('impossiblecloud', 'Impossible Cloud', null, 'assets/dest-icons/impossiblecloud.png', [
    '.impossibleapi.net',
  ]),
  CreateCustomS3ProviderEntry('scaleway', 'Scaleway', null, 'assets/dest-icons/scaleway.png', ['.scw.cloud']),
  CreateCustomS3ProviderEntry('hosteurope', 'Hosteurope', null, 'assets/dest-icons/hosteurope.png', ['.hosteurope.de']),
  CreateCustomS3ProviderEntry('dunkel', 'Dunkel', null, 'assets/dest-icons/dunkel.png', ['.dunkel.de']),
  CreateCustomS3ProviderEntry('dreamhost', 'DreamHost', null, 'assets/dest-icons/dreamhost.png', ['.dreamhost.com']),
  CreateCustomS3ProviderEntry('dincloud', 'dinCloud', null, 'assets/dest-icons/dincloud.png', ['.dincloud.com']),
  CreateCustomS3ProviderEntry('polisystems', 'Poli Systems', null, 'assets/dest-icons/polisystems.png', [
    '.polisystems.ch',
  ]),
  CreateCustomS3ProviderEntry('ibmcos', 'IBM COS', null, 'assets/dest-icons/ibmcos.png', [
    '.softlayer.net',
    '.cloud-object-storage.appdomain.cloud',
  ]),
  CreateCustomS3ProviderEntry('storadera', 'Storadera', null, 'assets/dest-icons/storadera.png', ['.storadera.com']),
  CreateCustomS3ProviderEntry('infomaniak', 'Infomaniak', null, 'assets/dest-icons/infomaniak.png', [
    '.infomaniak.com',
    '.infomaniak.cloud',
  ]),
  CreateCustomS3ProviderEntry('sakuracloud', 'さくらのクラウド', null, 'assets/dest-icons/sakuracloud.png', [
    '.sakurastorage.jp',
  ]),
  CreateCustomS3ProviderEntry('seagatelyve', 'Seagate Lyve', null, 'assets/dest-icons/seagatelyve.png', [
    '.lyvecloud.seagate.com',
  ]),
  CreateCustomS3ProviderEntry('internxt', 'Internxt', null, 'assets/dest-icons/internxt.png', ['.internxt.com']),
  CreateCustomS3ProviderEntry('selectel', 'Selectel', null, 'assets/dest-icons/selectel.png', [
    '.storage.selcloud.ru',
    '.srvstorage.uz',
    '.srvstorage.kz',
  ]),
  CreateCustomS3ProviderEntry(
    'cloudflarer2',
    'Cloudflare R2',
    null,
    'assets/dest-icons/cloudflare.png',
    ['.r2.cloudflarestorage.com'],
    {
      serverDescription: $localize`Your account's R2 endpoint, such as <account ID>.r2.cloudflarestorage.com. Paste the S3 API URL from the bucket settings in the Cloudflare dashboard, and the server and bucket are filled in from it.`,
      searchTerms: 'cloudflare r2',
    }
  ),
  CreateCustomS3ProviderEntry(
    'oracle',
    'Oracle Cloud',
    null,
    'assets/dest-icons/oracle.png',
    ['.customer-oci.com', '.oraclecloud.com'],
    {
      serverDescription: $localize`Your tenancy's endpoint, such as <namespace>.compat.objectstorage.<region>.oci.customer-oci.com, using the namespace shown on the bucket details page. Namespaces containing "-", "_" or "." must use the older <namespace>.compat.objectstorage.<region>.oraclecloud.com form. You can also paste the full bucket URL.`,
      searchTerms: 'oracle oci',
    }
  ),
  CreateCustomS3ProviderEntry(
    'digitalocean',
    'DigitalOcean Spaces',
    null,
    'assets/dest-icons/digitalocean.png',
    ['.digitaloceanspaces.com'],
    { servers: DIGITALOCEAN_SERVERS, disableChunkEncoding: true, searchTerms: 'digitalocean spaces do' }
  ),
  CreateCustomS3ProviderEntry(
    'hetzner',
    'Hetzner Object Storage',
    null,
    'assets/dest-icons/hetzner.png',
    ['.your-objectstorage.com'],
    { servers: HETZNER_SERVERS, disableChunkEncoding: true, searchTerms: 'hetzner' }
  ),
  CreateCustomS3ProviderEntry(
    'linode',
    'Akamai Cloud (Linode)',
    null,
    'assets/dest-icons/akamai.png',
    ['.linodeobjects.com'],
    { servers: LINODE_SERVERS, disableChunkEncoding: true, searchTerms: 'akamai linode' }
  ),
  CreateCustomS3ProviderEntry('ovhcloud', 'OVHcloud', null, 'assets/dest-icons/ovhcloud.png', ['.cloud.ovh.net'], {
    servers: OVHCLOUD_SERVERS,
    disableChunkEncoding: true,
    searchTerms: 'ovh ovhcloud',
  }),
  CreateCustomS3ProviderEntry('ionos', 'IONOS', null, 'assets/dest-icons/ionos.png', ['.ionoscloud.com'], {
    servers: IONOS_SERVERS,
    disableChunkEncoding: true,
    searchTerms: 'ionos 1&1',
  }),
  CreateCustomS3ProviderEntry('exoscale', 'Exoscale', null, 'assets/dest-icons/exoscale.png', ['.exo.io'], {
    servers: EXOSCALE_SERVERS,
    disableChunkEncoding: true,
    searchTerms: 'exoscale sos',
  }),
  CreateCustomS3ProviderEntry(
    'synologyc2',
    'Synology C2',
    null,
    'assets/dest-icons/synology.png',
    ['.synologyc2.net'],
    { servers: SYNOLOGY_C2_SERVERS, disableChunkEncoding: true, searchTerms: 'synology c2 nas' }
  ),
  CreateCustomS3ProviderEntry(
    'huawei',
    'Huawei Cloud OBS',
    null,
    'assets/dest-icons/huawei.png',
    ['.myhuaweicloud.com', '.myhuaweicloud.eu'],
    { servers: HUAWEI_OBS_SERVERS, disableChunkEncoding: true, searchTerms: 'huawei obs' }
  ),
  CreateCustomS3ProviderEntry(
    'neon',
    'Neon Object Storage',
    $localize`Store backups in Neon Object Storage.`,
    'assets/dest-icons/neon.png',
    ['.neon.tech']
  ),
  CreateCustomS3ProviderEntry('dosya', 'dosya', null, 'assets/dest-icons/dosya.png', ['.dosya.dev'], {
    servers: [{ key: 'dosya', value: 's3.dosya.dev' }],
    serverDescription: $localize`The dosya S3 endpoint, s3.dosya.dev. Use your workspace ID as the bucket name; it is shown under Integrations > S3 in the dosya web app.`,
    searchTerms: 'dosya dosya.dev',
  }),
  CreateCustomS3ProviderEntry('blomp', 'Blomp', null, 'assets/dest-icons/blomp.png', ['.blomp.com'], {
    servers: [{ key: 'Blomp', value: 'storage.blomp.com' }],
    serverDescription: $localize`The Blomp S3 endpoint, storage.blomp.com. Create an S3 key on the S3 keys page of the Blomp dashboard; the page also shows your bucket name, which is your email address with "@" written as "-at-".`,
    searchTerms: 'blomp blomp.com',
  }),
];

export const S3_HOST_SUFFIX_MAP: Record<string, string> = {
  '.amazonaws.com': 'Amazon S3',
  '.impossibleapi.net': 'Impossible Cloud S3',
  '.scw.cloud': 'Scaleway S3',
  '.hosteurope.de': 'Hosteurope S3',
  '.dunkel.de': 'Dunkel S3',
  '.dreamhost.com': 'DreamHost S3',
  '.dincloud.com': 'dinCloud S3',
  '.polisystems.ch': 'Poli Systems S3',
  '.softlayer.net': 'IBM COS (S3)',
  '.storadera.com': 'Storadera S3',
  '.wasabisys.com': 'Wasabi S3',
  '.infomaniak.com': 'Infomaniak S3',
  '.infomaniak.cloud': 'Infomaniak S3',
  '.sakurastorage.jp': 'さくらのクラウド S3',
  '.lyvecloud.seagate.com': 'Seagate Lyve S3',
  '.digitaloceanspaces.com': 'DigitalOcean S3',
  '.backblazeb2.com': 'Backblaze B2 S3',
  '.cloudian.com': 'Cloudian S3',
  '.min.io': 'MinIO S3',
  '.linodeobjects.com': 'Linode S3',
  '.bunnycdn.com': 'BunnyCDN S3',
  '.azure.com': 'Microsoft Azure S3',
  '.googleapis.com': 'Google Cloud Storage S3',
  '.ibm.com': 'IBM Cloud S3',
  '.oracle.com': 'Oracle Cloud S3',
  '.cloudflare.com': 'Cloudflare S3',
  '.alibaba.com': 'Alibaba Cloud S3',
  '.huawei.com': 'Huawei Cloud S3',
  '.tencent.com': 'Tencent Cloud S3',
  '.baidu.com': 'Baidu Cloud S3',
  '.jd.com': 'JD Cloud S3',
  '.ucloud.cn': 'UCloud S3',
  '.qiniu.com': 'Qiniu Cloud S3',
  '.aliyuncs.com': 'Aliyun S3',
  '.tcloud.com': 'TCloud S3',
  '.tencentcloudapi.com': 'Tencent Cloud S3',
  '.rabata.io': 'Rabata S3',
  '.internxt.com': 'Internxt S3',
  '.storage.selcloud.ru': 'Selectel S3',
  '.srvstorage.uz': 'Selectel S3',
  '.srvstorage.kz': 'Selectel S3',
  '.relaix.net': 'RelAix S3',
  '.neon.tech': 'Neon S3',
  '.cloudflarestorage.com': 'Cloudflare R2',
  '.oraclecloud.com': 'Oracle Cloud S3',
  '.customer-oci.com': 'Oracle Cloud S3',
  '.cloud-object-storage.appdomain.cloud': 'IBM COS (S3)',
  '.your-objectstorage.com': 'Hetzner S3',
  '.cloud.ovh.net': 'OVHcloud S3',
  '.ionoscloud.com': 'IONOS S3',
  '.exo.io': 'Exoscale S3',
  '.synologyc2.net': 'Synology C2 S3',
  '.myhuaweicloud.com': 'Huawei Cloud S3',
  '.myhuaweicloud.eu': 'Huawei Cloud S3',
  '.myqcloud.com': 'Tencent Cloud S3',
  '.dosya.dev': 'dosya S3',
  '.blomp.com': 'Blomp S3',
};
