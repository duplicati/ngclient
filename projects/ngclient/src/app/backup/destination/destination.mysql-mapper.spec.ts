import { describe, expect, it } from 'vitest';
import {
  fromTargetPath,
  getConfigurationByKey,
  getConfigurationByUrl,
  type ValueOfDestinationFormGroup,
} from './destination.config-utilities';
import { MYSQL_DEFAULT_SOURCE_URL, MYSQL_SCHEME } from './destination.mysql';

const mysql = getConfigurationByKey(MYSQL_SCHEME);

describe('MySQL source mapper', () => {
  it('writes the connection options first and leaves out empty ones', () => {
    const url = mysql.mapper.to({
      destinationType: MYSQL_SCHEME,
      custom: {},
      advanced: { 'mysql-sslca': '/certs/ca.pem', 'mysql-max-database-size': '10gb', 'mysql-client-path': '' },
      dynamic: {
        'mysql-sslmode': 'verify-ca',
        'mysql-password': 'p@ss%w&rd',
        'mysql-username': 'backup',
        'mysql-database': 'app',
        'mysql-port': 3306,
        'mysql-host': 'db.example.com',
      },
    } as ValueOfDestinationFormGroup);

    expect(url).toBe(
      'mysql://?mysql-host=db.example.com&mysql-port=3306&mysql-database=app' +
        '&mysql-username=backup&mysql-password=p%40ss%25w%26rd&mysql-sslmode=verify-ca' +
        '&mysql-max-database-size=10gb&mysql-sslca=%2Fcerts%2Fca.pem'
    );
  });

  it('round-trips a source URL, keeping the fields and the advanced options apart', () => {
    const pem = encodeURIComponent('-----BEGIN CERTIFICATE-----\nMIIBszCC+/=\n-----END CERTIFICATE-----\n');
    const url =
      'mysql://?mysql-host=db.example.com&mysql-port=3307&mysql-database=app&mysql-username=backup' +
      `&mysql-password=p%40ss%25w%26rd&mysql-sslmode=required&mysql-sslca-content=${pem}`;
    const fields = fromTargetPath(url);

    expect(fields!.destinationType).toBe(MYSQL_SCHEME);
    expect(fields!.dynamic).toEqual({
      'mysql-host': 'db.example.com',
      'mysql-port': '3307',
      'mysql-database': 'app',
      'mysql-username': 'backup',
      'mysql-password': 'p@ss%w&rd',
      'mysql-sslmode': 'required',
    });
    expect(fields!.advanced).toEqual({ 'mysql-sslca-content': decodeURIComponent(pem) });
    expect(mysql.mapper.to(fields!)).toBe(url);
  });

  it.each(['mysql', 'mariadb'])('reads a pasted %s:// connection string', (scheme) => {
    const pasted = `${scheme}://backup%40tenant:s%2Fcret@Db.Example.com:3307/app_db?ssl-mode=VERIFY_IDENTITY&charset=x`;

    expect(getConfigurationByUrl(pasted).key).toBe(MYSQL_SCHEME);
    const fields = fromTargetPath(pasted);
    expect(fields!.destinationType).toBe(MYSQL_SCHEME);
    expect(fields!.advanced).toEqual({});
    expect(fields!.dynamic).toEqual({
      'mysql-host': 'Db.Example.com',
      'mysql-port': '3307',
      'mysql-database': 'app_db',
      'mysql-username': 'backup@tenant',
      'mysql-password': 's/cret',
      'mysql-sslmode': 'verify-identity',
    });
  });

  it.each(['', '?ssl-mode=PREFERRED', '?sslmode=nonsense'])(
    'requires TLS for a connection string with "%s"',
    (query) => {
      expect(fromTargetPath(`mysql://backup@db.example.com/app${query}`)!.dynamic).toEqual({
        'mysql-host': 'db.example.com',
        'mysql-port': '3306',
        'mysql-database': 'app',
        'mysql-username': 'backup',
        'mysql-sslmode': 'required',
      });
    }
  );

  it('starts a new source with the default port and TLS mode', () => {
    expect(mysql.mapper.default!('')).toBe(MYSQL_DEFAULT_SOURCE_URL);
    expect(getConfigurationByUrl(MYSQL_DEFAULT_SOURCE_URL).key).toBe(MYSQL_SCHEME);
    expect(fromTargetPath(MYSQL_DEFAULT_SOURCE_URL)!.dynamic).toEqual({
      'mysql-port': '3306',
      'mysql-sslmode': 'required',
    });
  });
});
