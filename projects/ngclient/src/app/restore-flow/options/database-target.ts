import { MYSQL_DEFAULT_SOURCE_URL, MYSQL_SCHEME } from '../../backup/destination/destination.mysql';
import { POSTGRESQL_DEFAULT_SOURCE_URL, POSTGRESQL_SCHEME } from '../../backup/destination/destination.postgresql';
import type { DatabaseModule } from '../../core/services/webmodules.service';
import { buildMysqlRestorePath, isMysqlSourceEntry, mysqlDefinitionsPath, parseMysqlTarget } from './mysql-target';
import {
  buildPostgresqlRestorePath,
  isPostgresqlSourceEntry,
  parsePostgresqlTarget,
  postgresqlTableOfContentsPath,
  type PostgresqlRestoreChoices,
  type PostgresqlTarget,
} from './postgresql-target';

/** The database a restore writes to, as shown before the restore starts */
export type DatabaseTarget = PostgresqlTarget;

/** How a restore to a database is done */
export type DatabaseRestoreChoices = PostgresqlRestoreChoices & {
  /** Triggers, functions, views and the like are created with the user that restores; only used by MySQL */
  skipDefiners: boolean;
};

/** A kind of database that can be backed up and restored to */
export type DatabaseKind = {
  /** The type the server marks the root of a backup with, which is also the key of its modules */
  type: DatabaseModule;
  /** The URL a new restore target starts with */
  defaultUrl: string;
  /** Whether the entry of a backup's sources is such a database, as in `@/mount|mysql://?…` */
  isSourceEntry: (source: string) => boolean;
  /** Reads the database a URL points at, or null if the text is not such a URL */
  parseTarget: (url: string | null | undefined) => DatabaseTarget | null;
  /** The path of the entry a restore of single tables needs along with them */
  definitionsPath: (selectedPaths: string[], sourcePrefix: string) => string;
  /** Builds the restore path that makes the server restore to the database */
  buildRestorePath: (
    url: string | null | undefined,
    choices: DatabaseRestoreChoices
  ) => { path: string } | { error: 'missing-target' | 'incomplete-target' };
};

const DATABASE_KINDS: DatabaseKind[] = [
  {
    type: POSTGRESQL_SCHEME,
    defaultUrl: POSTGRESQL_DEFAULT_SOURCE_URL,
    isSourceEntry: isPostgresqlSourceEntry,
    parseTarget: parsePostgresqlTarget,
    definitionsPath: postgresqlTableOfContentsPath,
    buildRestorePath: buildPostgresqlRestorePath,
  },
  {
    type: MYSQL_SCHEME,
    defaultUrl: MYSQL_DEFAULT_SOURCE_URL,
    isSourceEntry: isMysqlSourceEntry,
    parseTarget: parseMysqlTarget,
    definitionsPath: mysqlDefinitionsPath,
    buildRestorePath: buildMysqlRestorePath,
  },
];

/** The kind of database a backup of the type holds, or null if it holds something else */
export function databaseKindOf(extendedDataType: string | null | undefined): DatabaseKind | null {
  return DATABASE_KINDS.find((x) => x.type === extendedDataType) ?? null;
}

/** Whether the entry of a backup's sources is a database */
export function isDatabaseSourceEntry(source: string): boolean {
  return DATABASE_KINDS.some((x) => x.isSourceEntry(source));
}
