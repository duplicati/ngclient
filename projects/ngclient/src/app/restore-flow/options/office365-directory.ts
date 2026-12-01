/** The folder a Microsoft 365 backup holds the Microsoft Entra ID directory in, below the source's mount point */
export const OFFICE365_DIRECTORY_FOLDER = 'directory';

/** Restores Conditional Access policies with the state they had in the backup, instead of report-only */
export const OFFICE365_KEEP_CONDITIONAL_ACCESS_STATE_OPTION = 'office365-directory-keep-conditional-access-state';

/** Restores directory role assignments, which are left out unless asked for */
export const OFFICE365_RESTORE_ROLE_ASSIGNMENTS_OPTION = 'office365-directory-restore-role-assignments';

/** The choices that only apply to a restore of the Entra ID directory */
export type Office365DirectoryRestoreChoices = {
  keepConditionalAccessState: boolean;
  restoreRoleAssignments: boolean;
};

/**
 * Whether the restore may write to the Entra ID directory. Restoring without a selection restores
 * everything the backup holds, which may include the directory, and so does selecting the source itself.
 */
export function isOffice365DirectorySelected(
  selectedPaths: string[],
  sourcePrefix: string | null | undefined
): boolean {
  if (selectedPaths.length === 0) return true;
  if (!sourcePrefix) return false;

  // The entry is `@/mount|office365://…`, and the paths in the backup start with the mount
  const mount = sourcePrefix.startsWith('@') ? sourcePrefix.substring(1) : sourcePrefix;
  const sample = selectedPaths.find((x) => x.includes('/') || x.includes('\\')) ?? mount;
  const separator = sample.includes('/') ? '/' : '\\';
  const root = mount.endsWith(separator) ? mount : mount + separator;
  const directory = root + OFFICE365_DIRECTORY_FOLDER;

  return selectedPaths.some(
    (x) =>
      x === root || x === root.substring(0, root.length - 1) || x === directory || x.startsWith(directory + separator)
  );
}

/** The options to add to the restore URL for the choices that were made; an option that is off is left out */
export function office365DirectoryRestoreOptions(choices: Office365DirectoryRestoreChoices): string {
  return [
    choices.keepConditionalAccessState ? `&${OFFICE365_KEEP_CONDITIONAL_ACCESS_STATE_OPTION}=true` : '',
    choices.restoreRoleAssignments ? `&${OFFICE365_RESTORE_ROLE_ASSIGNMENTS_OPTION}=true` : '',
  ].join('');
}
