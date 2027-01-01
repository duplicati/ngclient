import { describe, expect, it } from 'vitest';
import { describeRestoreTarget } from './restore-target';

describe('describeRestoreTarget', () => {
  it.each([null, undefined, ''])('treats %j as the original location', (path) => {
    expect(describeRestoreTarget(path)).toEqual({ kind: 'original' });
  });

  it.each(['/home/user/restored', 'C:\\Restore\\Files'])('shows the folder %s', (path) => {
    expect(describeRestoreTarget(path)).toEqual({ kind: 'folder', path });
  });

  it.each(['@mssql://server?password=secret', 's3://bucket/folder?auth-password=secret'])(
    'does not show the url %s',
    (path) => {
      expect(describeRestoreTarget(path)).toEqual({ kind: 'other' });
    }
  );
});
