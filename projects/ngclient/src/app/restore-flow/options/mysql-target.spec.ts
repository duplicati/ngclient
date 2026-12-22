import { describe, expect, it } from 'vitest';
import { databaseKindOf, isDatabaseSourceEntry, type DatabaseRestoreChoices } from './database-target';
import { buildMysqlRestorePath, mysqlDefinitionsPath, parseMysqlTarget } from './mysql-target';

const WHOLE: DatabaseRestoreChoices = {
  tablesOnly: false,
  createTables: false,
  allowMixedVersions: false,
  skipDefiners: false,
};

const URL =
  'mysql://?mysql-host=db.example.com&mysql-port=3307&mysql-database=app&mysql-username=restore&mysql-password=p%40ss';

describe('MySQL restore target', () => {
  it('finds the kind of database of a backup', () => {
    expect(databaseKindOf('mysql')?.type).toBe('mysql');
    expect(databaseKindOf('postgresql')?.type).toBe('postgresql');
    expect(databaseKindOf('o365')).toBeNull();
    expect(databaseKindOf(null)).toBeNull();
    expect(isDatabaseSourceEntry(`@/backup|${URL}`)).toBe(true);
    expect(isDatabaseSourceEntry('@/backup|postgresql://?postgresql-host=db')).toBe(true);
    expect(isDatabaseSourceEntry('@/source|office365://?office365-tenant-id=t')).toBe(false);
    expect(isDatabaseSourceEntry('/var/lib/mysql://')).toBe(false);
  });

  it('reads the database a URL points at', () => {
    expect(parseMysqlTarget(URL)).toEqual({
      host: 'db.example.com',
      port: '3307',
      database: 'app',
      username: 'restore',
    });
    expect(parseMysqlTarget('mysql://')).toEqual({ host: '', port: '', database: '', username: '' });
    expect(parseMysqlTarget('postgresql://?mysql-host=x')).toBeNull();
    expect(parseMysqlTarget(null)).toBeNull();
  });

  it.each([
    [{}, ''],
    [{ createTables: true }, ''],
    [
      { allowMixedVersions: true, skipDefiners: true },
      '&mysql-restore-allow-mixed-versions=true&mysql-restore-skip-definers=true',
    ],
    [{ tablesOnly: true, allowMixedVersions: true, skipDefiners: true }, '&mysql-restore-mode=tables'],
    [{ tablesOnly: true, createTables: true }, '&mysql-restore-mode=tables&mysql-restore-create-tables=true'],
  ])('says in the restore path how the restore is done: %o', (choices, suffix) => {
    expect(buildMysqlRestorePath(URL, { ...WHOLE, ...choices })).toEqual({ path: `@${URL}${suffix}` });
  });

  it('refuses a missing or incomplete database', () => {
    expect(buildMysqlRestorePath(null, WHOLE)).toEqual({ error: 'missing-target' });
    expect(buildMysqlRestorePath('googleworkspace://', WHOLE)).toEqual({ error: 'missing-target' });
    expect(buildMysqlRestorePath('mysql://?mysql-host=h&mysql-database=d', WHOLE)).toEqual({
      error: 'incomplete-target',
    });
  });

  it('finds the statements that create the tables next to them', () => {
    expect(mysqlDefinitionsPath(['/backup/tables/orders.sql'], '@/backup')).toBe('/backup/definitions');
    expect(mysqlDefinitionsPath(['\\backup\\tables\\orders.sql'], '@\\backup')).toBe('\\backup\\definitions');
  });
});
