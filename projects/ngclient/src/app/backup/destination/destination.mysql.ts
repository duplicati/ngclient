/**
 * The names that make up the source URL of a MySQL or MariaDB backup. The URL has no host part; everything
 * is a named query option, for example `mysql://?mysql-host=db.example.com&mysql-database=app`.
 * The Duplicati source provider reads the same names.
 */
export const MYSQL_SCHEME = 'mysql';

export const MYSQL_HOST_OPTION = 'mysql-host';
export const MYSQL_PORT_OPTION = 'mysql-port';
export const MYSQL_DATABASE_OPTION = 'mysql-database';
export const MYSQL_USERNAME_OPTION = 'mysql-username';
export const MYSQL_PASSWORD_OPTION = 'mysql-password';
export const MYSQL_SSLMODE_OPTION = 'mysql-sslmode';
export const MYSQL_SSLCA_OPTION = 'mysql-sslca';
export const MYSQL_SSLCA_CONTENT_OPTION = 'mysql-sslca-content';
export const MYSQL_CLIENT_PATH_OPTION = 'mysql-client-path';

export const MYSQL_DEFAULT_PORT = 3306;
export const MYSQL_DEFAULT_SSLMODE = 'required';
/** The TLS modes the source provider has */
const MYSQL_SSLMODES = ['disabled', 'required', 'verify-ca', 'verify-identity'];

/** The options shown as fields of their own, in the order they are shown and written to the URL. */
const MYSQL_CONNECTION_OPTIONS = [
  MYSQL_HOST_OPTION,
  MYSQL_PORT_OPTION,
  MYSQL_DATABASE_OPTION,
  MYSQL_USERNAME_OPTION,
  MYSQL_PASSWORD_OPTION,
  MYSQL_SSLMODE_OPTION,
];

/** The other scheme a connection string can have. */
export const MYSQL_CONNECTION_STRING_ALIAS_SCHEME = 'mariadb';

/** The names hosting platforms and the MySQL programs use for the TLS mode in a connection string. */
const CONNECTION_STRING_SSLMODES = ['ssl-mode', 'sslmode', 'ssl_mode'];

type ConnectionStringUrl = {
  hostname: string;
  exactHostname: string;
  port: string;
  pathname: string;
  username: string;
  password: string;
  searchParams: URLSearchParams;
};

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Whether the URL is a connection string such as `mysql://user:pass@host:3306/db?ssl-mode=REQUIRED`,
 * which has a host part or the other scheme. The source URL itself has only named options.
 */
export function isMysqlConnectionString(url: { protocol: string; hostname: string }): boolean {
  return (
    url.protocol === `${MYSQL_CONNECTION_STRING_ALIAS_SCHEME}:` ||
    (url.protocol === `${MYSQL_SCHEME}:` && url.hostname !== '')
  );
}

/**
 * The TLS mode of a connection string, as in `VERIFY_IDENTITY`. A mode the source does not have, such as
 * `PREFERRED`, which falls back to a connection without TLS, becomes the default.
 */
function connectionStringSslMode(params: URLSearchParams): string {
  const value = CONNECTION_STRING_SSLMODES.map((name) => params.get(name)).find((x) => !!x) ?? '';
  const mode = value.toLowerCase().replaceAll('_', '-');
  return MYSQL_SSLMODES.includes(mode) ? mode : MYSQL_DEFAULT_SSLMODE;
}

/**
 * Converts the parts of a pasted connection string to the named options of the source URL. Parameters
 * the source has no option for are left out.
 */
export function mysqlConnectionStringToOptions(url: ConnectionStringUrl): Record<string, string> {
  const options: Record<string, string> = {
    // An IPv6 address is bracketed in a URL, but not as a host name
    [MYSQL_HOST_OPTION]: decode(url.exactHostname || url.hostname).replace(/^\[(.*)\]$/, '$1'),
    [MYSQL_PORT_OPTION]: url.port || String(MYSQL_DEFAULT_PORT),
    [MYSQL_DATABASE_OPTION]: decode(url.pathname.replace(/^\//, '')),
    [MYSQL_USERNAME_OPTION]: decode(url.username),
    [MYSQL_PASSWORD_OPTION]: decode(url.password),
    [MYSQL_SSLMODE_OPTION]: connectionStringSslMode(url.searchParams),
  };

  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== ''));
}

/**
 * The options in the order they are written to the source URL: the connection options first, then the
 * rest by name, so the same options always give the same URL. Options without a value are left out.
 */
export function mysqlOptionsInUrlOrder(options: Record<string, unknown>): [string, unknown][] {
  const position = (name: string) => {
    const index = MYSQL_CONNECTION_OPTIONS.indexOf(name);
    return index < 0 ? MYSQL_CONNECTION_OPTIONS.length : index;
  };

  return Object.entries(options)
    .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
    .sort(([a], [b]) => position(a) - position(b) || a.localeCompare(b));
}

/** The source URL a new source starts with. */
export const MYSQL_DEFAULT_SOURCE_URL = `${MYSQL_SCHEME}://?${MYSQL_PORT_OPTION}=${MYSQL_DEFAULT_PORT}&${MYSQL_SSLMODE_OPTION}=${MYSQL_DEFAULT_SSLMODE}`;
