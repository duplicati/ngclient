import {
  MYSQL_DATABASE_OPTION,
  MYSQL_HOST_OPTION,
  MYSQL_PORT_OPTION,
  MYSQL_SCHEME,
  MYSQL_USERNAME_OPTION,
} from '../../backup/destination/destination.mysql';
import type { DatabaseRestoreChoices, DatabaseTarget } from './database-target';
import { databaseRoot } from './postgresql-target';

const MYSQL_URL_PREFIX = `${MYSQL_SCHEME}://`;

/** The option that selects what a restore does to the database, and its value for loading rows only */
export const MYSQL_RESTORE_MODE_OPTION = 'mysql-restore-mode';
export const MYSQL_RESTORE_MODE_TABLES = 'tables';
/** The option that creates a restored table that is missing, when only rows are loaded */
export const MYSQL_RESTORE_CREATE_TABLES_OPTION = 'mysql-restore-create-tables';
/** The option that allows a whole database restore of a version where tables come from different dumps */
export const MYSQL_RESTORE_ALLOW_MIXED_VERSIONS_OPTION = 'mysql-restore-allow-mixed-versions';
/** The option that creates triggers, functions, views and the like with the user that restores */
export const MYSQL_RESTORE_SKIP_DEFINERS_OPTION = 'mysql-restore-skip-definers';

/** The entry of a backup that holds the statements that create the tables */
const MYSQL_DEFINITIONS_ENTRY = 'definitions';

/** Whether the entry of a backup's sources is a MySQL or MariaDB database, as in `@/mount|mysql://?…` */
export function isMysqlSourceEntry(source: string): boolean {
  return source.startsWith('@') && source.includes(`|${MYSQL_URL_PREFIX}`);
}

/** Reads the database a MySQL URL points at, or null if the text is not such a URL */
export function parseMysqlTarget(url: string | null | undefined): DatabaseTarget | null {
  if (!url || !url.startsWith(MYSQL_URL_PREFIX)) return null;

  const queryStart = url.indexOf('?');
  const options = new URLSearchParams(queryStart < 0 ? '' : url.substring(queryStart + 1));
  const option = (name: string) => options.get(name)?.trim() ?? '';

  return {
    host: option(MYSQL_HOST_OPTION),
    port: option(MYSQL_PORT_OPTION),
    database: option(MYSQL_DATABASE_OPTION),
    username: option(MYSQL_USERNAME_OPTION),
  };
}

/**
 * The path of the statements that create the tables. A restore of single tables creates missing tables
 * from them, so they are restored along with the tables.
 */
export function mysqlDefinitionsPath(selectedPaths: string[], sourcePrefix: string): string {
  return databaseRoot(sourcePrefix, selectedPaths) + MYSQL_DEFINITIONS_ENTRY;
}

/**
 * Builds the restore path that makes the server restore to a MySQL or MariaDB database. A database has no
 * folders to pick, so the path is the URL of the database itself, with how the restore is done.
 */
export function buildMysqlRestorePath(
  url: string | null | undefined,
  choices: DatabaseRestoreChoices
): { path: string } | { error: 'missing-target' | 'incomplete-target' } {
  const target = parseMysqlTarget(url);
  if (!target) return { error: 'missing-target' };
  if (!target.host || !target.database || !target.username) return { error: 'incomplete-target' };

  // A value in the URL wins over the same option given to the restore
  const options: [string, string][] = [];
  if (choices.tablesOnly) {
    options.push([MYSQL_RESTORE_MODE_OPTION, MYSQL_RESTORE_MODE_TABLES]);
    if (choices.createTables) options.push([MYSQL_RESTORE_CREATE_TABLES_OPTION, 'true']);
  } else {
    if (choices.allowMixedVersions) options.push([MYSQL_RESTORE_ALLOW_MIXED_VERSIONS_OPTION, 'true']);
    if (choices.skipDefiners) options.push([MYSQL_RESTORE_SKIP_DEFINERS_OPTION, 'true']);
  }

  // A complete target always has options, so there is a question mark in the URL
  return { path: `@${url}${options.map(([name, value]) => `&${name}=${value}`).join('')}` };
}
