import { describe, expect, it } from 'vitest';
import { isOffice365DirectorySelected, office365DirectoryRestoreOptions } from './office365-directory';

describe('Microsoft 365 directory restore choices', () => {
  it.each([
    { name: 'nothing, which restores everything', paths: [], expected: true },
    { name: 'the source itself', paths: ['/source/'], expected: true },
    { name: 'the source without a separator', paths: ['/source'], expected: true },
    { name: 'the directory folder', paths: ['/source/directory/'], expected: true },
    { name: 'the directory folder without a separator', paths: ['/source/directory'], expected: true },
    { name: 'an item in the directory', paths: ['/source/users/u/', '/source/directory/groups/g/'], expected: true },
    { name: 'only content', paths: ['/source/users/u/', '/source/groups/g/file'], expected: false },
    { name: 'a folder that only starts with the name', paths: ['/source/directory-notes/'], expected: false },
    { name: 'a folder of that name further down', paths: ['/source/users/u/directory/'], expected: false },
  ])('detects the directory when the selection is $name', ({ paths, expected }) => {
    expect(isOffice365DirectorySelected(paths, '@/source')).toBe(expected);
  });

  it('follows the separator of the paths in the backup', () => {
    expect(isOffice365DirectorySelected(['C:\\source\\directory\\users\\'], '@C:\\source')).toBe(true);
    expect(isOffice365DirectorySelected(['C:\\source\\users\\'], '@C:\\source')).toBe(false);
  });

  it('does not report the directory for a selection without a known source', () => {
    expect(isOffice365DirectorySelected(['/source/directory/'], null)).toBe(false);
  });

  it.each([
    { keepConditionalAccessState: false, restoreRoleAssignments: false, expected: '' },
    {
      keepConditionalAccessState: true,
      restoreRoleAssignments: false,
      expected: '&office365-directory-keep-conditional-access-state=true',
    },
    {
      keepConditionalAccessState: true,
      restoreRoleAssignments: true,
      expected:
        '&office365-directory-keep-conditional-access-state=true&office365-directory-restore-role-assignments=true',
    },
  ])('builds the options $expected', ({ expected, ...choices }) => {
    expect(office365DirectoryRestoreOptions(choices)).toBe(expected);
  });
});
