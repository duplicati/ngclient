import { removeLegacyS3Client } from './legacy-s3-client';
import { computed, Injector, Signal } from '@angular/core';
import { FormBuilder, FormControl, FormGroup } from '@angular/forms';
import { ArgumentType, ICommandLineArgument, SettingInputDto } from '../../core/openapi';
import { WebModuleOption, WebModulesService } from '../../core/services/webmodules.service';
import { DestinationFormGroupValue } from './destination.component';
import {
  applyPastedS3Endpoint,
  applyS3ChunkEncodingDefault,
  DESTINATION_CONFIG,
  DESTINATION_CONFIG_DEFAULT,
  S3_BASE,
  S3_DISABLE_CHUNK_ENCODING_OPTION,
  S3_HOST_SUFFIX_MAP,
  s3HostRequiresDisabledChunkEncoding,
} from './destination.config';

const fb = new FormBuilder();

export type ValueOfDestinationFormGroup = DestinationFormGroup['value'];
export type WithRequired<T, K extends keyof T> = T & { [P in K]-?: T[P] };
export type DestinationFormGroup = FormGroup<{
  destinationType: FormControl<string | null>;
  custom: FormGroup<any>;
  dynamic: FormGroup<any>;
  advanced: FormGroup<any>;
}>;

export type DoubleSlashConfig = {
  type: 'warning' | 'error';
  message: string;
};

export type OAuthVersion = 1 | 2;

export class UrlLike {
  public host: string;
  public hostname: string;
  public exactHostname: string;
  public pathname: string;
  public port: string;
  public protocol: string;
  public search: string;
  public username: string;
  public password: string;
  public searchParams: URLSearchParams;
  public originalUrl: string;

  constructor(url: string) {
    const urlObj = new URL(url);
    this.originalUrl = url;
    this.host = urlObj.host;
    this.hostname = urlObj.hostname;
    this.exactHostname = this.extractExactHostname(url);
    this.pathname = urlObj.pathname;
    this.port = urlObj.port;
    this.protocol = urlObj.protocol;
    this.search = urlObj.search;
    this.username = urlObj.username;
    this.password = urlObj.password;
    this.searchParams = urlObj.searchParams;
  }

  // Helper to extract the exact hostname from the original URL string
  // This is required to avoid lowercasing issues with the built-in URL class
  // as well as punycode conversion for strings that are not valid hostnames
  private extractExactHostname(url: string): string {
    // Matches protocol://[userinfo@]hostname[:port][/...]
    const match = url.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^@\/?#]*@)?(\[[a-fA-F0-9:.]+\]|[^:\/?#]+)/);
    return match ? match[1] : '';
  }
}

export type FormView = {
  name: string;
  type:
    | ArgumentType
    | 'FileTree'
    | 'FolderTree'
    | 'NonValidatedSelectableString'
    | 'Email'
    | 'FreeText'
    | 'Hostname'
    | 'Bucketname'
    | 'DuplicatiBackupId'
    | 'Filen2FACode'
    | 'UrlList';
  accepts?: string;
  /** For a UrlList: the fewest and the most URLs the list can hold */
  minItems?: number;
  maxItems?: number;
  /**
   * For a UrlList: why the URLs cannot be saved, or null when they can. The server's password
   * placeholder stands for a saved URL it masked.
   */
  validateUrls?: (urls: string[], passwordPlaceholder: string | null) => string | null;
  shortDescription?: string;
  longDescription?: string;
  deprecatedDescription?: string;
  options?: ICommandLineArgument['ValidValues'];
  valueRange?: ICommandLineArgument['ValueRange'];
  loadOptions?: (injector: Injector) => Signal<WebModuleOption[] | undefined>;
  defaultValue?: ICommandLineArgument['DefaultValue'];
  doubleSlash?: DoubleSlashConfig;
  oauthVersion?: OAuthVersion;
  order?: number;
  isMandatory?: boolean;
  validate?: (value: string) => { type: 'error' | 'warning'; message: string } | null;
  /**
   * Invoked when the user changes the value of this field in the destination form.
   * Receives the new value and the mutable form values, so a field can adjust
   * other fields (e.g. set a required advanced option for a chosen provider).
   */
  onValueChange?: (value: any, form: DestinationFormValues) => void;
  /**
   * Invoked when the user pastes text into this field. Can rewrite any fields in the
   * mutable form values (e.g. split a pasted URL into several fields). Return true
   * when the paste was handled, which suppresses the default paste into the input.
   */
  onPaste?: (text: string, form: DestinationFormValues) => boolean;
  /**
   * Render this dynamic field above the custom fields (bucket, path, ...) instead of
   * after them, e.g. so an S3 provider's server field can take a pasted URL first.
   */
  showFirst?: boolean;
  /** Use a placeholder that suggests pasting a URL, for fields whose onPaste splits URLs. */
  acceptsPastedUrl?: boolean;
};

/** The plain values of the destination form, grouped like the form itself. */
export type DestinationFormValues = {
  custom: Record<string, any>;
  dynamic: Record<string, any>;
  advanced: Record<string, any>;
};

export type CustomFormView = FormView & {
  formElement: any;
};

export type Mapping = {
  to: (fields: ValueOfDestinationFormGroup) => string;
  from: (destinationType: string, urlObj: UrlLike, plainPath: string) => ValueOfDestinationFormGroup;
  intercept?: (urlObj: UrlLike) => boolean | null;
  default?: (backupName: string) => string;
};

export type DestinationConfigEntry = {
  key: string;
  displayName: string;
  description: string;
  sourceDescription?: string | null;
  icon: string;
  isNonFree?: boolean;
  customKey?: string;
  backupDestinationOnly?: boolean;
  oauthField?: string;
  searchTerms?: string;
  sortOrder?: number;
  customFields?: {
    [key: string]: CustomFormView;
  };
  mapper: Mapping;
  dynamicFields?: (string | WithRequired<Partial<CustomFormView>, 'name'>)[];
  advancedFields?: (string | WithRequired<Partial<CustomFormView>, 'name'>)[];
  ignoredAdvancedFields?: string[];
};
export type DestinationConfig = DestinationConfigEntry[];

export function buildUrlFromFields(
  fields: ValueOfDestinationFormGroup,
  server: string | null | undefined,
  port: string | number | null | undefined,
  path: string | null | undefined
) {
  return buildUrl(fields.destinationType ?? 'file', server, port, path, [
    ...Object.entries(fields.advanced),
    ...Object.entries(fields.dynamic),
  ]);
}

export function buildUrl(
  protocol: string,
  server: string | null | undefined,
  port: string | number | null | undefined,
  path: string | null | undefined,
  args: [string, string | number | unknown][]
) {
  const urlParams = toSearchParams(args);
  const serverPart = encodeServer(addServer(server));
  const serverAndPortPart = serverPart == '' ? '' : serverPart + addPort(port);
  const pathPart = path ?? '';
  const isWindows = pathPart.slice(1).startsWith(':\\');
  const protocolPrefix = isWindows && protocol == 'file' ? 'file:///' : `${protocol}://`;

  const serverAndPath = concatPaths(serverAndPortPart, encodePathPreservingSlashes(pathPart));
  return `${protocolPrefix}${serverAndPath}${urlParams}`;
}

export function removeLeadingSlash(path: string | null | undefined) {
  if (path === null || path === undefined || path === '') return '';
  return path.startsWith('/') ? path.substring(1) : path;
}

export function concatPaths(...paths: (string | null | undefined)[]) {
  if (paths.length === 0) return '';
  if (paths.length === 1) return paths[0] ?? '';

  let result = '';
  for (const path of paths) {
    if (path === null || path === undefined || path === '') continue;
    result += result.endsWith('/') || result == '' ? path : '/' + path;
  }
  return result;
}

export function encodePathPreservingSlashes(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function getSimplePath(url: UrlLike | string | null | undefined) {
  if (url === null || url === undefined || url === '') return '';
  if (typeof url === 'string') {
    try {
      url = new UrlLike(url);
    } catch (e) {
      return '';
    }
  }
  return (
    decodeURIComponent(url.exactHostname ?? '') + decodeURIComponent(url.pathname == '/' ? '' : (url.pathname ?? ''))
  );
}

export function addServer(server: string | null | undefined) {
  if (server === null || server === undefined || server === '') return '';
  return server.endsWith('/') ? server.substring(0, server.length - 1) : server;
}

// An IPv6 address goes in brackets, as encoding its colons makes the host unparseable
function encodeServer(server: string) {
  const address = server.startsWith('[') && server.endsWith(']') ? server.slice(1, -1) : server;
  if (address.includes(':') && /^[0-9a-fA-F:.]+$/.test(address)) return `[${address}]`;

  return encodeURIComponent(server);
}

export function addPort(port: string | number | null | undefined) {
  if (port === null || port === undefined || port === '') return '';

  return ':' + port.toString();
}

export function getBackendIcon(url: string | null | undefined) {
  if (!url) return '';
  if (url.startsWith('diskimage:')) return 'assets/dest-icons/external-harddrive.png';
  const match = getConfigurationByUrl(url);
  return match.icon;
}

export function getRemotePathDisplayName(url: string | null | undefined) {
  if (!url) return '';
  if (url.startsWith('diskimage:')) return $localize`Local disk`;

  const match = getConfigurationByUrl(url);
  return match ? match.displayName : 'Unknown';
}

export function getConfigurationByUrl(targetUrl: string): DestinationConfigEntry {
  try {
    const urlObj = new UrlLike(targetUrl);
    const config = DESTINATION_CONFIG.find((x) => x.mapper.intercept?.(urlObj));
    if (config) return config;
  } catch {}

  const key = targetUrl.split('://')[0];
  return getConfigurationByKey(key);
}

const DestinationOverrides: Record<string, { Display: string | null; Icon: string | null }> = {
  file: { Display: $localize`Local`, Icon: null },
};

export function getBackendType(targetUrl: string | null | undefined) {
  if (!targetUrl) return '';
  const match = getConfigurationByUrl(targetUrl);
  if (!match) return '';

  const override = DestinationOverrides[match.key];
  if (override?.Display) return override.Display;

  if (match.key === 's3') {
    const fakeHttpUrl = 'http://null?' + targetUrl.split('?')[1]; // simulate query string
    const url = new URL(fakeHttpUrl);
    const serverName = url.searchParams.get('s3-server-name')?.toLowerCase() ?? '';

    for (const [suffix, name] of Object.entries(S3_HOST_SUFFIX_MAP)) {
      if (serverName.endsWith(suffix)) {
        return name;
      }
    }
  }

  return match.displayName;
}

export function getConfigurationByKey(key: string): DestinationConfigEntry {
  const config =
    DESTINATION_CONFIG.find((x) => x.key === key || x.customKey === key) ??
    // Previous versions used 's' postfix as shorthand for enabling SSL (e.g. ftps, webdavs, etc.)
    DESTINATION_CONFIG.find((x) => `${x.key}s` === key) ??
    null;

  return (
    config ?? {
      key: key,
      displayName: key,
      ...DESTINATION_CONFIG_DEFAULT,
    }
  );
}

export function getAllConfigurationsByKey(key: string): DestinationConfigEntry[] {
  return DESTINATION_CONFIG.filter((x) => x.key === key || x.customKey === key);
}

export function fromUrlObj(urlObj: UrlLike) {
  return {
    bucket: decodeURIComponent(urlObj.exactHostname),
    server: decodeURIComponent(urlObj.exactHostname || urlObj.hostname),
    port: urlObj.port,
    path: removeLeadingSlash(decodeURIComponent(urlObj.pathname)),
  };
}

export function fromSearchParams(destinationType: string, urlObj: UrlLike) {
  const advanced: { [key: string]: any } = {};
  const dynamic: { [key: string]: any } = {};
  const config = getConfigurationByKey(destinationType);

  // URLSearchParams already percent-decodes the values, so they must not be decoded again:
  // a second decode corrupts values containing "%25" and throws on values with a bare "%".
  urlObj.searchParams.forEach((value, key) => {
    const isDynamic = config?.dynamicFields?.some((x) => x === key || (<any>x)?.name === key);
    if (isDynamic) {
      dynamic[key] = value;
    } else {
      advanced[key] = value;
    }
  });

  return {
    advanced,
    dynamic,
  };
}

export function toSearchParams(arr: [string, string | number | unknown][], withoutQuestionMark = false) {
  const searchParamString = arr
    .map(([key, value]) => {
      return `${key}=${value ? encodeURIComponent((value as string | number).toString()) : ''}`;
    })
    .join('&');

  const questionMark = withoutQuestionMark ? '' : '?';

  return searchParamString ? questionMark + searchParamString : '';
}

export function toTargetPath(fields: DestinationFormGroupValue): string {
  const destinationType = fields.destinationType ?? '';
  const destinationConfig = getConfigurationByKey(destinationType);
  return removeLegacyS3Client(destinationConfig?.mapper.to(fields) ?? '');
}

export function fromTargetPath(targetPath: string) {
  targetPath = removeLegacyS3Client(targetPath);
  const destinationType = targetPath.split('://')[0];
  const path = targetPath.split('://')[1];
  // Handle Windows paths that are not real URLs, e.g. file://C:/path/to/file
  // Also handle the case where new URL('http://') fails to parse,
  // but something like new URL('s3://') works fine.
  const fakeProtocolPrefixed =
    destinationType === 'file'
      ? 'http://dummy'
      : path == '' || path.startsWith('?')
        ? `${destinationType}://` + path
        : 'http://' + path;

  if (!path) return null;

  const config = getConfigurationByUrl(targetPath);

  // Previous versions used 's' postfix as shorthand for enabling SSL (e.g. ftps, webdavs, etc.)
  // If this is the case, we fix the url to use the correct protocol, and add the use-ssl query parameter
  let extraQuery = '';
  if (`${config.key}s` === destinationType) {
    extraQuery += fakeProtocolPrefixed.indexOf('?') === -1 ? '?' : '&';
    extraQuery += 'use-ssl=true';
    targetPath = config.key + targetPath.substring(destinationType.length);
  }

  // Since we use a dummy protocol for the file destination, we need to handle the query part
  if (destinationType === 'file' && path.indexOf('?') !== -1) {
    extraQuery += extraQuery.indexOf('?') === -1 ? '?' : '&';
    extraQuery += path.split('?')[1] ?? '';
  }

  // Only local files allow the shortcut file paths like file://%MUSIC%/music.mp3 to music folder
  // Avoid hitting UNC paths that encode \\ as %5C%5C
  if (destinationType === 'file' && path.startsWith('%') && !path.startsWith('%5C')) {
    return getConfigurationByKey(destinationType).mapper.from(
      destinationType,
      new UrlLike('http://localhost' + extraQuery),
      targetPath
    );
  }

  try {
    const urlObj = new UrlLike(fakeProtocolPrefixed + extraQuery);

    if (urlObj.host === 'undefined') return null;

    const pathWithoutParams = path.split('?')[0].split('/')[0];
    const hostAsNumber = urlObj.host != '' && !isNaN(Number(urlObj.host.replaceAll('.', '')));
    const pathSplit = pathWithoutParams.split('.');
    const hostAsIpAddress =
      pathSplit.length === 4 &&
      pathSplit.every((x) => x.length && x.length <= 3 && !isNaN(Number(x)) && parseInt(x) <= 255);

    if (hostAsNumber && !hostAsIpAddress) return null;

    return config.mapper.from(config.key, urlObj, targetPath);
  } catch (error) {
    console.error('Error while parsing target path', targetPath, fakeProtocolPrefixed + extraQuery, error);
    return null;
  }
}

export function parseKeyValueText(text: string): [string, string][] {
  if (typeof text !== 'string' || !text.trim()) return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line)
    .map((line) => {
      const [key, ...valueParts] = line.split('=');
      const value = valueParts.join('=').trim();
      return key.trim() ? [key.trim(), value] : null;
    })
    .filter((pair): pair is [string, string] => pair !== null);
}

export function parseKeyValueTextToSettings(text: string): SettingInputDto[] {
  return parseKeyValueText(text).map(([Name, Value]) => ({ Name, Value }));
}

export function parseKeyValueTextToObject(text: string): Record<string, string> {
  return Object.fromEntries(parseKeyValueText(text));
}

export function isValidBucketname(name: string): boolean {
  if (!name) return false;

  const length = name.length;

  // Length between 3 and 63 characters
  if (length < 3 || length > 63) return false;

  // Must be lowercase letters, numbers, dots, or hyphens
  if (!/^[a-z0-9.-]+$/.test(name)) return false;

  // Must start and end with a letter or number
  if (!/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)) return false;

  // Cannot be formatted like an IP address
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return false;

  // Cannot contain adjacent periods or dashes next to periods
  if (/(\.\.)|(\.-)|(-\.)/.test(name)) return false;

  return true;
}

export function isValidHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;

  const labels = hostname.split('.');

  for (const label of labels) {
    // Each label must be 1–63 characters
    if (!label || label.length > 63) return false;

    // Must start and end with alphanumeric characters
    if (!/^[a-zA-Z0-9]([-a-zA-Z0-9]*[a-zA-Z0-9])?$/.test(label)) {
      return false;
    }
  }

  return true;
}

/** Optional settings for {@link CreateCustomS3ProviderEntry}. */
export type CustomS3ProviderOptions = {
  /**
   * Endpoints offered in the server dropdown, in addition to any the backend lists for
   * the provider. Leave out for providers with account-specific hostnames.
   */
  servers?: WebModuleOption[];
  /** Help text for the server field, e.g. where to find an account-specific endpoint. */
  serverDescription?: string;
  /** Extra words that find this provider in the destination search. */
  searchTerms?: string;
  /**
   * Turn off chunk encoding on new connections, as the generic S3 entry does, for providers
   * not known to support it. Hosts in S3_NO_CHUNK_ENCODING_HOST_SUFFIXES always get this.
   */
  disableChunkEncoding?: boolean;
};

export function CreateCustomS3ProviderEntry(
  customKey: string,
  displayName: string,
  description: string | null,
  icon: string | null,
  hostnameEndsWith: string[],
  options?: CustomS3ProviderOptions
): DestinationConfigEntry {
  const matchesProvider = (host: string) => hostnameEndsWith.some((suffix) => host.endsWith(suffix));

  return {
    ...S3_BASE,
    customKey: `s3-${customKey}`,
    icon: icon ?? S3_BASE.icon,
    displayName: $localize`${displayName} (S3)`,
    description: description ?? $localize`Store backups in ${displayName} storage.`,
    ...(options?.searchTerms ? { searchTerms: options.searchTerms } : {}),
    dynamicFields: [
      ...(S3_BASE.dynamicFields ?? []).filter((f) => (<CustomFormView>f)?.name !== 's3-server-name'),
      {
        name: 's3-server-name',
        order: 1,
        // Server first, so the user can start by pasting the provider's URL
        showFirst: true,
        shortDescription: $localize`Server`,
        longDescription:
          options?.serverDescription ??
          $localize`The hostname of the ${displayName} endpoint. You can also paste the endpoint or bucket URL from ${displayName}, and the server, bucket and folder are filled in from it.`,
        type: 'NonValidatedSelectableString', // Convert to string before submitting
        loadOptions: (injector) => {
          // Backend entries like ".r2.cloudflarestorage.com" are suffixes, not usable hosts
          const backendServers = injector
            .get(WebModulesService)
            .getS3ProvidersFiltered((option) => !option.value.startsWith('.') && matchesProvider(option.value));
          return computed(() => {
            const merged = [...(options?.servers ?? []), ...(backendServers() ?? [])];
            return Array.from(new Map(merged.map((x) => [x.value, x])).values());
          });
        },
        isMandatory: true,
        formElement: (defaultValue?: string) => fb.control<string>(defaultValue ?? ''),
        onValueChange: applyS3ChunkEncodingDefault,
        onPaste: (text: string, form: DestinationFormValues) => applyPastedS3Endpoint(text, form),
        acceptsPastedUrl: true,
      },
    ],
    mapper: {
      ...S3_BASE.mapper,
      to: (fields: ValueOfDestinationFormGroup): string => {
        const { bucket, path } = fields.custom;
        if (matchesProvider(fields.dynamic['s3-server-name'] ?? '')) fields.destinationType = `s3`;
        return buildUrlFromFields(fields, bucket, null, path);
      },
      default: (backupName: string): string => {
        // Providers that do not support AWS chunked (streaming SigV4) uploads
        // get the AWS client's chunk encoding disabled on new connections.
        const disableChunkEncoding =
          options?.disableChunkEncoding ||
          hostnameEndsWith.some((suffix) => s3HostRequiresDisabledChunkEncoding(suffix))
            ? `&${S3_DISABLE_CHUNK_ENCODING_OPTION}=true`
            : '';
        return `s3-${customKey}://?use-ssl=true${disableChunkEncoding}`;
      },
      intercept: (urlObj: UrlLike): boolean => {
        return hostnameEndsWith.some((suffix) => urlObj.searchParams.get('s3-server-name')?.endsWith(suffix)) ?? false;
      },
    },
  };
}
