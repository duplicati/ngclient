import { describe, expect, it } from 'vitest';
import { buildOffice365PstRestorePath, ensurePstExtension } from './office365-pst-target';

describe('Outlook data file restore target', () => {
  it('gives the file name the .pst extension', () => {
    expect(ensurePstExtension('anna')).toBe('anna.pst');
    expect(ensurePstExtension(' Anna.PST ')).toBe('Anna.PST');
    expect(ensurePstExtension('')).toBe('mailbox.pst');
  });

  it('builds the path from the folder and the file name', () => {
    expect(buildOffice365PstRestorePath('/exports', 'anna')).toEqual({ path: '@office365-pst:///exports/anna.pst' });
    expect(buildOffice365PstRestorePath('/exports/', 'anna.pst')).toEqual({
      path: '@office365-pst:///exports/anna.pst',
    });
    expect(buildOffice365PstRestorePath('C:\\Exports', 'anna.pst')).toEqual({
      path: '@office365-pst://C:\\Exports\\anna.pst',
    });
  });

  it('refuses a path that is incomplete or cannot go into the URL', () => {
    expect(buildOffice365PstRestorePath('', 'anna.pst')).toEqual({ error: 'missing-folder' });
    expect(buildOffice365PstRestorePath('/exports', ' ')).toEqual({ error: 'missing-name' });
    expect(buildOffice365PstRestorePath('/exports', 'sub/anna.pst')).toEqual({ error: 'invalid-name' });
    expect(buildOffice365PstRestorePath('/exports', 'who?.pst')).toEqual({ error: 'invalid-path' });
  });
});
