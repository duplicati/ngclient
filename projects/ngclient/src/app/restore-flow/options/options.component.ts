import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { FormField } from '@angular/forms/signals';
import { compatForm } from '@angular/forms/signals/compat';
import { RouterLink } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipRadio } from '@ship-ui/core/ship-radio';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { OptionsListComponent } from '../../backup/options/options-list/options-list.component';
import { CustomRemotePermissionsDialog } from '../../backup/source-data/custom-remote-permissions-dialog/custom-remote-permissions-dialog';
import { DestinationListItemComponent } from '../../backup/destination/destination-list-item/destination-list-item.component';
import { getSimplePath } from '../../backup/destination/destination.config-utilities';
import { TargetUrlDialog } from '../../backup/source-data/target-url-dialog/target-url-dialog';
import { POSTGRESQL_DEFAULT_SOURCE_URL, POSTGRESQL_SCHEME } from '../../backup/destination/destination.postgresql';
import { ConfirmDialogComponent } from '../../core/components/confirm-dialog/confirm-dialog.component';
import FileTreeComponent from '../../core/components/file-tree/file-tree.component';
import ToggleCardComponent from '../../core/components/toggle-card/toggle-card.component';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { secondaryDestinationName } from '../../restore/secondary-destination-name';
import { RestoreFlowState } from '../restore-flow.state';
import {
  buildImageFileRestorePath,
  defaultImageFileName,
  IMAGE_FILE_MODULE_KEY,
  IMAGE_FORMAT_OPTION,
  IMAGE_PREALLOCATE_OPTION,
  ImageFileFormat,
  imageFormatFromName,
  setImageExtension,
} from './image-file-target';
import {
  buildPostgresqlRestorePath,
  isPostgresqlSourceEntry,
  isWholeDatabaseSelected,
  parsePostgresqlTarget,
  postgresqlTableOfContentsPath,
  POSTGRESQL_EXTENDED_DATA_TYPE,
  POSTGRESQL_RESTORE_MODULE_KEY,
  postgresqlTargetUrlFromSource,
} from './postgresql-target';
import { isOffice365DirectorySelected, office365DirectoryRestoreOptions } from './office365-directory';
import { buildOffice365PstRestorePath, DEFAULT_PST_FILE_NAME, OFFICE365_PST_MODULE_KEY } from './office365-pst-target';
import { RESTORE_OPTION_DEFAULTS, supportsSkipExistingFiles } from './restore-option-defaults';

const fb = new FormBuilder();

export const createRestoreOptionsForm = () => {
  return fb.group({
    restoreFrom: fb.nonNullable.control<
      | 'original'
      | 'pickLocation'
      | 'storage'
      | 'download'
      | 'same-custom'
      | 'other-custom'
      | 'diskimage'
      | 'diskimage-file'
      | 'office365-pst'
    >('original'),
    restoreFromPath: fb.nonNullable.control<string>(''),
    // The url key of the secondary destination to read from; empty reads the primary destination
    restoreSource: fb.nonNullable.control<string>(''),
    handleExisting: fb.nonNullable.control<'overwrite' | 'saveTimestamp' | 'skipExisting'>(
      RESTORE_OPTION_DEFAULTS.handleExisting
    ),
    permissions: fb.nonNullable.control<boolean>(RESTORE_OPTION_DEFAULTS.permissions),
    includeMetadata: fb.nonNullable.control<boolean>(RESTORE_OPTION_DEFAULTS.includeMetadata),
    customRemoteIgnoreExisting: fb.nonNullable.control<boolean>(false),
    directoryKeepConditionalAccessState: fb.nonNullable.control<boolean>(false),
    directoryRestoreRoleAssignments: fb.nonNullable.control<boolean>(false),
    registerRestoredItems: fb.nonNullable.control<boolean>(false),
    imageFolder: fb.nonNullable.control<string>(''),
    imageFileName: fb.nonNullable.control<string>(''),
    imageFormat: fb.nonNullable.control<ImageFileFormat>('raw'),
    imageOverwrite: fb.nonNullable.control<boolean>(false),
    imagePreallocate: fb.nonNullable.control<boolean>(false),
    pstFolder: fb.nonNullable.control<string>(''),
    pstFileName: fb.nonNullable.control<string>(''),
    pstOverwrite: fb.nonNullable.control<boolean>(false),
    databaseOverwrite: fb.nonNullable.control<boolean>(false),
    databaseCreateTables: fb.nonNullable.control<boolean>(false),
    databaseAllowMixedVersions: fb.nonNullable.control<boolean>(false),
  });
};

@Component({
  selector: 'app-advanced-options-settings',
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    FormField,
    ToggleCardComponent,
    DestinationListItemComponent,
    FileTreeComponent,
    OptionsListComponent,
    ShipToggle,
    ShipRadio,
    ShipButton,
    ShipIcon,
    ShipFormField,
    RouterLink,
  ],
  templateUrl: './options.component.html',
  styleUrl: './options.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class OptionsComponent {
  #restoreFlowState = inject(RestoreFlowState);
  #sysinfoState = inject(SysinfoState);
  #dialog = inject(ShipDialogService);

  optionsForm = this.#restoreFlowState.optionsForm;
  handleExistingField = compatForm(signal({ handleExisting: this.optionsForm.controls.handleExisting })).handleExisting;
  restoreFromField = compatForm(signal({ restoreFrom: this.optionsForm.controls.restoreFrom })).restoreFrom;
  optionsFormSignal = this.#restoreFlowState.optionsFormSignal;
  metadataFields = compatForm(
    signal({
      includeMetadata: this.optionsForm.controls.includeMetadata,
      permissions: this.optionsForm.controls.permissions,
      registerRestoredItems: this.optionsForm.controls.registerRestoredItems,
    })
  );
  pstFields = compatForm(
    signal({
      pstFolder: this.optionsForm.controls.pstFolder,
      pstFileName: this.optionsForm.controls.pstFileName,
      pstOverwrite: this.optionsForm.controls.pstOverwrite,
    })
  );
  targetFields = compatForm(
    signal({
      restoreFromPath: this.optionsForm.controls.restoreFromPath,
      restoreSource: this.optionsForm.controls.restoreSource,
      customRemoteIgnoreExisting: this.optionsForm.controls.customRemoteIgnoreExisting,
      imageFolder: this.optionsForm.controls.imageFolder,
      imageFileName: this.optionsForm.controls.imageFileName,
      imageFormat: this.optionsForm.controls.imageFormat,
      imageOverwrite: this.optionsForm.controls.imageOverwrite,
      imagePreallocate: this.optionsForm.controls.imagePreallocate,
      databaseOverwrite: this.optionsForm.controls.databaseOverwrite,
      databaseCreateTables: this.optionsForm.controls.databaseCreateTables,
      databaseAllowMixedVersions: this.optionsForm.controls.databaseAllowMixedVersions,
    })
  );
  directoryFields = compatForm(
    signal({
      keepConditionalAccessState: this.optionsForm.controls.directoryKeepConditionalAccessState,
      restoreRoleAssignments: this.optionsForm.controls.directoryRestoreRoleAssignments,
    })
  );
  isSubmitting = this.#restoreFlowState.isSubmitting;
  extendedData = this.#restoreFlowState.extendedDataType;
  advancedOptions = this.#restoreFlowState.advancedOptions;
  hasRestoreOptions = this.#sysinfoState.hasRestoreOptions;
  canSkipExistingFiles = computed(
    () =>
      !this.isSync() &&
      this.optionsFormSignal()?.restoreFrom !== 'download' &&
      this.hasRestoreOptions() &&
      supportsSkipExistingFiles(this.#sysinfoState.systemInfo())
  );
  canRestoreToDownload = this.#sysinfoState.hasRestoreDownload;
  /** Whether the server can restore files directly to a storage destination */
  canRestoreToStorage = computed(() => !this.isSync() && this.#sysinfoState.storageRestoreModules().length > 0);
  isStorageTarget = computed(() => this.optionsFormSignal()?.restoreFrom === 'storage');
  storageTargetUrl = signal<string | null>(null);
  /** Where the files go, without the credentials */
  storageTargetPath = computed(() => getSimplePath(this.storageTargetUrl()));
  canRegisterRestoredItems = this.#restoreFlowState.canRegisterRestoredItems;
  /** A Sync job copies files back as they are on the destination, without backup metadata or engine options */
  isSync = computed(() => this.#restoreFlowState.backup()?.Backup?.OperationType === 'Sync');

  remoteCustomTargetUrl = signal<string | null>(null);

  /** The secondary destinations the restore can read from instead of the primary destination */
  secondaryDestinations = this.#restoreFlowState.secondaryDestinations;

  destinationLabel(target: string | null) {
    const name = secondaryDestinationName(target);
    return name ? $localize`Secondary destination: ${name}` : $localize`Secondary destination`;
  }

  /** Whether the server can restore a disk image to an image file */
  canRestoreToImageFile = computed(() =>
    this.#sysinfoState.restoreDestinationProviderModules().some((x) => x.Key === IMAGE_FILE_MODULE_KEY)
  );

  /** Whether the server can restore Microsoft 365 mailboxes to an Outlook data file */
  canRestoreToPst = computed(() =>
    this.#sysinfoState.restoreDestinationProviderModules().some((x) => x.Key === OFFICE365_PST_MODULE_KEY)
  );

  /** Whether the restore writes an Outlook data file */
  isPstTarget = computed(() => this.optionsFormSignal()?.restoreFrom === 'office365-pst');

  /** Whether the server can restore to a PostgreSQL database */
  canRestoreToDatabase = computed(() =>
    this.#sysinfoState.restoreDestinationProviderModules().some((x) => x.Key === POSTGRESQL_RESTORE_MODULE_KEY)
  );

  /** Whether the backup holds a PostgreSQL database */
  isDatabaseBackup = computed(() => this.extendedDataType() === POSTGRESQL_EXTENDED_DATA_TYPE);

  /** Whether the restore writes to a PostgreSQL database */
  isDatabaseTarget = computed(() => this.isDatabaseBackup() && this.isCustomRemoteRestore());

  /** The entries that were selected for restore; none means everything */
  #selectedPaths = computed(() =>
    (this.#restoreFlowState.selectFilesFormSignal()?.filesToRestore ?? '').split('\0').filter((x) => x !== '')
  );

  /** Whether a restore to a Microsoft 365 tenant may write to its Entra ID directory, which has choices of its own */
  showDirectoryRestoreOptions = computed(
    () =>
      this.extendedDataType() === 'o365' &&
      isOffice365DirectorySelected(this.#selectedPaths(), this.remoteCustomSourcePrefix())
  );

  /**
   * Whether only the rows of the selected tables are loaded. A whole database is restored with its
   * objects, indexes and constraints, which needs every table, so a selection of tables is loaded into
   * tables that exist.
   */
  isDatabaseTablesOnly = computed(
    () => !isWholeDatabaseSelected(this.#selectedPaths(), this.remoteCustomSourcePrefix())
  );

  /** The database the restore writes to, once one is chosen */
  databaseTarget = computed(() =>
    this.isDatabaseTarget() ? parsePostgresqlTarget(this.customDestinationUrl()) : null
  );

  /** Whether the restore writes a disk, either a physical disk or an image file */
  isDiskTarget = computed(() => {
    const mode = this.optionsFormSignal()?.restoreFrom;
    return mode === 'diskimage' || mode === 'diskimage-file';
  });

  hiddenAdvancedOptions = [
    'restore-path',
    'overwrite',
    'restore-permissions',
    'skip-metadata',
    'register-restored-items',
    'passphrase',
    'time',
    'version',
    IMAGE_FORMAT_OPTION,
    IMAGE_PREALLOCATE_OPTION,
  ];
  backupId = computed(() => this.#restoreFlowState.backup()?.Backup?.ID ?? null);
  extendedDataType = computed(() => {
    const type = this.#restoreFlowState.extendedDataType();
    if (type === 'o365') {
      return 'o365';
    } else if (type === 'gsuite') {
      return 'gsuite';
    } else if (type === 'diskimage') {
      return 'diskimage';
    } else if (type === POSTGRESQL_EXTENDED_DATA_TYPE) {
      return POSTGRESQL_EXTENDED_DATA_TYPE;
    }
    return null;
  });

  remoteCustomSourceEntry = computed(
    () =>
      this.#restoreFlowState
        .backup()
        ?.Backup?.Sources?.filter(
          (x) =>
            (x.startsWith('@') && (x.includes('|office365://') || x.includes('|googleworkspace://'))) ||
            isPostgresqlSourceEntry(x)
        )[0] ?? null
  );

  // What is restored to is the source without the options only a backup uses
  remoteCustomSourceUrl = computed(() =>
    postgresqlTargetUrlFromSource(this.remoteCustomSourceEntry()?.split('|')[1] ?? null)
  );
  remoteCustomSourcePrefix = computed(() => this.remoteCustomSourceEntry()?.split('|')[0] ?? null);

  customDestinationUrl = computed(() => {
    const mode = this.optionsFormSignal()?.restoreFrom;
    const hasExtendedData = this.extendedDataType() !== null;

    if (mode === 'same-custom' && hasExtendedData) {
      return this.remoteCustomSourceUrl();
    } else if (mode === 'other-custom' && hasExtendedData) {
      return this.remoteCustomTargetUrl();
    } else if (mode === 'diskimage') {
      return 'diskimage://';
    }

    return null;
  });

  /** The mode of the tree that picks a path in the restore target; a database has no paths to pick */
  customRemoteTreeMode = computed(() => {
    const type = this.extendedDataType();
    return type === POSTGRESQL_EXTENDED_DATA_TYPE ? null : type;
  });

  showCustomRemoteRestoreTree = computed(() => {
    if (this.isDatabaseBackup()) return false;
    if (this.optionsFormSignal()?.restoreFrom === 'same-custom' && this.customDestinationUrl() && this.backupId()) {
      return true;
    }
    if (this.optionsFormSignal()?.restoreFrom === 'other-custom' && this.customDestinationUrl()) {
      return true;
    }
    if (this.optionsFormSignal()?.restoreFrom === 'diskimage') {
      return true;
    }
    return false;
  });

  isCustomRemoteRestore = computed(() => {
    const mode = this.optionsFormSignal()?.restoreFrom;
    return mode === 'same-custom' || mode === 'other-custom';
  });

  canCheckPermissions = computed(() => {
    const type = this.extendedDataType();
    return (
      (type === 'o365' || type === 'gsuite' || type === POSTGRESQL_EXTENDED_DATA_TYPE) &&
      this.isCustomRemoteRestore() &&
      this.customDestinationUrl() !== null
    );
  });

  checkPermissions() {
    const url = this.customDestinationUrl();
    const type = this.extendedDataType();
    if (!url || (type !== 'o365' && type !== 'gsuite' && type !== POSTGRESQL_EXTENDED_DATA_TYPE)) return;

    this.#dialog.open(CustomRemotePermissionsDialog, {
      maxWidth: '700px',
      width: '100%',
      closeOnOutsideClick: true,
      data: {
        url,
        sourcePrefix: this.remoteCustomSourcePrefix() ?? '',
        backupId: this.backupId(),
        module: type === 'o365' ? 'office365' : type === 'gsuite' ? 'googleworkspace' : POSTGRESQL_SCHEME,
        mode: 'restore',
      },
    });
  }

  chooseCustomRemoteDestination() {
    const type = this.extendedDataType();
    const defaultUrlPrefix =
      type === POSTGRESQL_EXTENDED_DATA_TYPE
        ? POSTGRESQL_DEFAULT_SOURCE_URL
        : type === 'o365'
          ? 'office365://'
          : 'googleworkspace://';

    const dialogRef = this.#dialog.open(TargetUrlDialog, {
      maxWidth: '700px',
      maxHeight: '80vh',
      width: '100%',
      closeOnOutsideClick: false,
      data: {
        targetUrlModel: this.remoteCustomTargetUrl() || this.remoteCustomSourceUrl() || defaultUrlPrefix,
        moduleType: 'RestoreDestinationProvider',
        askToCreate: true,
        expectedResult: 'any',
        suppressErrorDialogs: true,
        backupId: this.backupId(),
        sourcePrefix: this.remoteCustomSourcePrefix(),
      },
    });

    dialogRef.closed.subscribe((targetUrl) => {
      if (!targetUrl) return;

      this.remoteCustomTargetUrl.set(targetUrl);
      this.optionsForm.controls.restoreFrom.setValue('other-custom');
    });
    return false;
  }

  /** Asks for the storage destination, unless one is chosen already */
  selectStorageDestination() {
    if (!this.storageTargetUrl()) this.chooseStorageDestination();
  }

  chooseStorageDestination() {
    const dialogRef = this.#dialog.open(TargetUrlDialog, {
      maxWidth: '700px',
      maxHeight: '80vh',
      width: '100%',
      closeOnOutsideClick: false,
      data: {
        targetUrlModel: this.storageTargetUrl(),
        moduleType: 'RestoreDestinationProvider',
        askToCreate: true,
        expectedResult: 'any',
        suppressErrorDialogs: true,
        backupId: null,
        sourcePrefix: null,
        storageOnly: true,
      },
    });

    dialogRef.closed.subscribe((targetUrl) => {
      if (targetUrl) this.storageTargetUrl.set(targetUrl);
    });
  }

  chooseDiskDestination() {
    return true;
  }

  /** Selects the image file target, suggesting a file name from the backed-up disk */
  chooseImageFileDestination() {
    const controls = this.optionsForm.controls;
    if (!controls.imageFileName.value?.trim()) {
      const name = defaultImageFileName(this.#restoreFlowState.backup()?.Backup?.Sources);
      controls.imageFileName.setValue(setImageExtension(name, controls.imageFormat.value ?? 'raw'));
    }
  }

  /** Selects the Outlook data file target, suggesting a file name */
  choosePstDestination() {
    const controls = this.optionsForm.controls;
    if (!controls.pstFileName.value.trim()) controls.pstFileName.setValue(DEFAULT_PST_FILE_NAME);
  }

  /** Gives the file name the extension of the chosen format, as the server picks the format by extension */
  setImageFormat(format: ImageFileFormat) {
    const controls = this.optionsForm.controls;
    controls.imageFormat.setValue(format);
    controls.imageFileName.setValue(setImageExtension(controls.imageFileName.value ?? '', format));
  }

  // Keep the format choice in line with an extension typed in the file name
  #syncImageFormatEffect = effect(() => {
    const name = this.optionsFormSignal()?.imageFileName ?? '';
    const format = imageFormatFromName(name);
    if (name.trim() !== '' && this.optionsForm.controls.imageFormat.value !== format) {
      this.optionsForm.controls.imageFormat.setValue(format);
    }
  });

  // Handle default selection changes based on data type
  #selectDefaultRestoreModeEffect = effect(() => {
    const mode = this.optionsFormSignal()?.restoreFrom;
    if (this.extendedDataType() != null && (mode === 'original' || mode === 'storage' || mode === undefined)) {
      this.optionsForm.controls.restoreFrom.setValue('pickLocation');
      this.optionsForm.controls.handleExisting.setValue('overwrite');
    }

    if (
      this.extendedDataType() == null &&
      (mode === 'same-custom' || mode === 'other-custom' || mode === 'office365-pst')
    ) {
      this.optionsForm.controls.restoreFrom.setValue('original');
      this.optionsForm.controls.handleExisting.setValue('saveTimestamp');
    }
  });

  submit() {
    const files = (this.#restoreFlowState.selectFilesFormSignal()?.filesToRestore ?? '')
      .split('\0')
      .filter((x) => x !== '');
    if (files.length > 0 && this.optionsFormSignal()?.restoreFrom == 'original') {
      const sourceDirSep = files[0].includes('/') ? '/' : '\\';
      if (sourceDirSep !== this.#sysinfoState.systemInfo()?.DirectorySeparator) {
        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`Confirm target folder`,
            message: $localize`This backup was created on another operating system. Restoring files without specifying a destination folder can cause files to be restored in unexpected places. Are you sure you want to continue without choosing a destination folder?`,
            confirmText: $localize`Yes`,
            cancelText: $localize`Cancel`,
          },
          closed: (res) => {
            if (!res) return;
            this.#restoreFlowState.submit();
          },
        });
        return;
      }
    }

    const restoreToCustomRemote =
      this.optionsFormSignal()?.restoreFrom === 'same-custom' ||
      this.optionsFormSignal()?.restoreFrom === 'other-custom';

    const restoreToTargetDisk = this.optionsFormSignal()?.restoreFrom === 'diskimage';
    const restoreToImageFile = this.optionsFormSignal()?.restoreFrom === 'diskimage-file';
    const restoreToPst = this.optionsFormSignal()?.restoreFrom === 'office365-pst';

    if (restoreToCustomRemote && this.isDatabaseBackup()) {
      const value = this.optionsFormSignal();
      const tablesOnly = this.isDatabaseTablesOnly();
      const result = buildPostgresqlRestorePath(this.customDestinationUrl(), {
        tablesOnly,
        createTables: !!value?.databaseCreateTables,
        allowMixedVersions: !!value?.databaseAllowMixedVersions,
      });

      if ('error' in result) {
        const messages = {
          'missing-target': $localize`Please choose the database to restore to.`,
          'incomplete-target': $localize`The database to restore to needs a host, a database name and a username.`,
        };

        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`No database specified`,
            message: messages[result.error],
            confirmText: $localize`OK`,
            cancelText: undefined,
          },
        });
        return;
      }

      // Tables in the target database are only replaced when allowed
      this.optionsForm.controls.handleExisting.setValue(
        this.optionsFormSignal()?.databaseOverwrite ? 'overwrite' : 'saveTimestamp'
      );
      this.#restoreFlowState.setAlternateRestorePath(result.path, this.remoteCustomSourcePrefix());
      // The rows of single tables are loaded with the columns and the encoding the table of contents records
      const prefix = this.remoteCustomSourcePrefix();
      if (tablesOnly && prefix)
        this.#restoreFlowState.setAdditionalRestorePaths([postgresqlTableOfContentsPath(files, prefix)]);
      this.optionsForm.controls.includeMetadata.setValue(true);
      this.optionsForm.controls.permissions.setValue(true);
    } else if (restoreToCustomRemote) {
      let path = this.optionsFormSignal()?.restoreFromPath;
      if (path && path.startsWith('/')) {
        path = path.substring(1);
      }

      if (!path || path.trim() === '') {
        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`No path specified`,
            message:
              this.extendedDataType() === 'gsuite'
                ? $localize`Please choose a path to restore to in the Google Workspace account.`
                : $localize`Please choose a path to restore to in the Microsoft 365 tenant.`,
            confirmText: $localize`OK`,
            cancelText: undefined,
          },
        });
        return;
      }

      const checkForExisting = this.optionsFormSignal()?.customRemoteIgnoreExisting;

      const queryParams = this.customDestinationUrl()?.substring(this.customDestinationUrl()!.indexOf('?'));
      // The choices for the directory are hidden when it is not restored, and are then not sent either
      const directoryOptions = this.showDirectoryRestoreOptions()
        ? office365DirectoryRestoreOptions({
            keepConditionalAccessState: this.optionsFormSignal()?.directoryKeepConditionalAccessState ?? false,
            restoreRoleAssignments: this.optionsFormSignal()?.directoryRestoreRoleAssignments ?? false,
          })
        : '';
      const restorePath =
        this.extendedDataType() === 'gsuite'
          ? `@googleworkspace://${encodeURIComponent(path)}${queryParams}&google-ignore-existing=${checkForExisting ? 'true' : 'false'}`
          : `@office365://${encodeURIComponent(path)}${queryParams}&office365-ignore-existing=${checkForExisting ? 'true' : 'false'}${directoryOptions}`;
      this.#restoreFlowState.setAlternateRestorePath(restorePath, this.remoteCustomSourcePrefix());
      // The cloud restore targets require overwrite; existing items are handled by the ignore-existing option instead
      this.optionsForm.controls.handleExisting.setValue('overwrite');
      this.optionsForm.controls.includeMetadata.setValue(true);
      this.optionsForm.controls.permissions.setValue(true);
    } else if (restoreToTargetDisk) {
      let path = this.optionsFormSignal()?.restoreFromPath;

      if (!path || path.trim() === '') {
        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`No path specified`,
            message: $localize`Please choose a target disk to restore to.`,

            confirmText: $localize`OK`,
            cancelText: undefined,
          },
        });
        return;
      }

      if (!path.startsWith('@diskimage://')) {
        path = `@diskimage://${path}`;
      }

      this.#restoreFlowState.setAlternateRestorePath(path, null);
      this.optionsForm.controls.includeMetadata.setValue(true);
      this.optionsForm.controls.permissions.setValue(true);
    } else if (restoreToImageFile) {
      const value = this.optionsFormSignal();
      const result = buildImageFileRestorePath(value?.imageFolder, value?.imageFileName, !!value?.imagePreallocate);

      if ('error' in result) {
        const messages = {
          'missing-folder': $localize`Please choose the folder to write the image file to.`,
          'missing-name': $localize`Please enter a name for the image file.`,
          'invalid-name': $localize`The image file name cannot contain a folder separator. Choose the folder in the folder list.`,
          'invalid-path': $localize`The image file path cannot contain the characters ? or #.`,
        };

        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`No image file specified`,
            message: messages[result.error],
            confirmText: $localize`OK`,
            cancelText: undefined,
          },
        });
        return;
      }

      // An existing image file is only replaced when allowed
      this.optionsForm.controls.handleExisting.setValue(value?.imageOverwrite ? 'overwrite' : 'saveTimestamp');
      this.#restoreFlowState.setAlternateRestorePath(result.path, null);
      this.optionsForm.controls.includeMetadata.setValue(true);
      this.optionsForm.controls.permissions.setValue(true);
    } else if (this.isStorageTarget()) {
      const url = this.storageTargetUrl();
      if (!url) {
        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`No storage destination specified`,
            message: $localize`Please choose the storage destination to restore to.`,
            confirmText: $localize`OK`,
            cancelText: undefined,
          },
        });
        return;
      }

      this.#restoreFlowState.setAlternateRestorePath(`@${url}`, null);
      // A storage destination cannot hold permissions, and the server warns if they are asked for
      this.optionsForm.controls.permissions.setValue(false);
    } else if (restoreToPst) {
      const value = this.optionsFormSignal();
      const result = buildOffice365PstRestorePath(value?.pstFolder, value?.pstFileName);

      if ('error' in result) {
        const messages = {
          'missing-folder': $localize`Please choose the folder to write the Outlook data file to.`,
          'missing-name': $localize`Please enter a name for the Outlook data file.`,
          'invalid-name': $localize`The Outlook data file name cannot contain a folder separator. Choose the folder in the folder list.`,
          'invalid-path': $localize`The Outlook data file path cannot contain the characters ? or #.`,
        };

        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`No Outlook data file specified`,
            message: messages[result.error],
            confirmText: $localize`OK`,
            cancelText: undefined,
          },
        });
        return;
      }

      // An existing Outlook data file is only replaced when allowed
      this.optionsForm.controls.handleExisting.setValue(value?.pstOverwrite ? 'overwrite' : 'saveTimestamp');
      this.#restoreFlowState.setAlternateRestorePath(result.path, null);
      // The mailbox state of each item, such as its folder and read state, is in the metadata
      this.optionsForm.controls.includeMetadata.setValue(true);
      this.optionsForm.controls.permissions.setValue(true);
    } else {
      this.#restoreFlowState.setAlternateRestorePath(null, null);
    }

    this.#restoreFlowState.submit();
  }
}
