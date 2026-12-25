import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { form, min } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import {
  catchError,
  defer,
  EMPTY,
  finalize,
  forkJoin,
  map,
  Observable,
  of,
  switchMap,
  takeWhile,
  tap,
  throwError,
} from 'rxjs';
import { ConfirmDialogComponent } from '../core/components/confirm-dialog/confirm-dialog.component';
import { randomUUID } from '../core/functions/crypto';
import {
  ArgumentType,
  BackupDto,
  CreateConnectionStringDto,
  DuplicatiServer,
  ICommandLineArgument,
  OperationType,
  ScheduleDto,
  SettingDto,
  SettingInputDto,
  TargetUrlDto,
} from '../core/openapi';
import { TimespanLiteralsService } from '../core/services/timespan-literals.service';
import { AsyncOperation } from '../core/signals/async-operation';
import { ConnectionStringsState } from '../core/states/connection-strings.state';
import { findOutOfRangeOption } from './options/options-list/option-value-range';
import { SysinfoState } from '../core/states/sysinfo.state';
import { ServerSettingsService } from '../settings/server-settings.service';
import { FormView, getConfigurationByUrl } from './destination/destination.config-utilities';
import { raid0TargetUrlError } from './destination/destination.raid0';
import { removeLegacyS3Client } from './destination/legacy-s3-client';
import {
  BackupTargetUrl,
  mapBackupFormToDto,
  mapBackupFormToSettings,
  mapBackupToGeneralForm,
  mapBackupToOptionsForm,
  mapBackupToSourceDataForm,
  secondaryDestinationCount,
  secondaryDestinationError,
} from './models/backup-form-mappers';
import { BackupOptionsFormValue, KEEP_SIZE_UNITS } from './models/backup-options';
import { DEFAULT_ENCRYPTION_MODULE, isBackupPassphraseMissing } from './backup-encryption-settings';
import { createGeneralForm, NONE_OPTION } from './models/general-form';
import {
  evaluateTimeString,
  getNextRunDate,
  SCHEDULE_DEFAULT_OPTIONS,
  SCHEDULE_FIELD_DEFAULTS,
  scheduleOptionToSchedule,
} from './models/schedule-form';
import { createSourceDataForm } from './models/source-data-form';
import type { TestState } from './source-data/target-url-dialog/test-url/test-url';

export type { BackupTargetUrl } from './models/backup-form-mappers';

const DEFAULT_SAVE_CONNECTIONSTRING = false;

type BackupSaveContext = {
  backupId: string | null;
  isDraft: boolean;
  targets: BackupTargetUrl[];
};

const createBackupTargetUrl = (
  url: string,
  connectionStringId: number | null,
  urlKey: string | null,
  save: boolean
): BackupTargetUrl => ({
  uiKey: randomUUID(),
  url,
  connectionStringId,
  urlKey,
  save,
});

@Injectable({
  providedIn: 'root',
})
export class BackupState {
  #router = inject(Router);
  #sysinfo = inject(SysinfoState);
  #dialog = inject(ShipDialogService);
  #dupServer = inject(DuplicatiServer);
  #serverSettings = inject(ServerSettingsService);
  #timespanLiteralService = inject(TimespanLiteralsService);
  #connectionStringsState = inject(ConnectionStringsState);

  generalForm = createGeneralForm();
  operationTypeField = form(signal<OperationType>('Backup'));
  operationType = this.operationTypeField().value;
  sourceDataForm = createSourceDataForm();
  sourcePathField = form(signal<string | null>(''));
  sourcePath = this.sourcePathField().value;
  readonly scheduleForm = form(signal(SCHEDULE_FIELD_DEFAULTS()));
  scheduleType = signal<string>('daily');
  runAfterBackupId = signal<string | null>(null);
  runAfterAlways = signal(false);
  settings = signal<SettingInputDto[]>([]);
  readonly optionsModel = signal<BackupOptionsFormValue>({
    backupRetention: 'all',
    backupRetentionTime: '',
    backupRetentionVersions: 0,
    backupRetentionCustom: '',
    keepSize: null,
    syncSnapshotFolders: false,
    syncKeepSnapshots: 0,
    syncSnapshotDisableHardlinks: false,
  });
  readonly optionsForm = form(this.optionsModel, (path) => {
    min(path.syncKeepSnapshots, 0);
  });

  targetUrls = signal<BackupTargetUrl[]>([]);
  targetUrlModel = computed(() => this.targetUrls()[0]?.url ?? null);
  connectionStringId = computed(() => this.targetUrls()[0]?.connectionStringId ?? null);

  targetUrlTestSignal = signal<TestState>(null);
  backupMetadata = signal<Record<string, string> | null>(null);
  /**
   * The existing local database a new backup uses. A database found for a destination has the URL of it, and is
   * not used after the destination changes. The database of an imported configuration has no URL: the destination
   * is often edited after the import, as an export can leave out the passwords.
   */
  reusedDatabase = signal<{ url: string; path: string } | { url: null; path: string; type: OperationType } | null>(
    null
  );

  isDraft = signal(false);
  backupId = signal<string | null>(null);
  descriptionField = form(signal<string | null>(''));
  tags = signal<string[]>([]);
  #originalTags: string[] = [];

  tagsForSave() {
    const tags = this.tags();
    return tags.length === this.#originalTags.length && tags.every((tag, index) => tag === this.#originalTags[index])
      ? undefined
      : tags;
  }
  backupName = computed(() => this.generalFormSignal()?.name ?? '');
  #saveOperation = new AsyncOperation<unknown>();
  #saveContext: BackupSaveContext | null = null;
  #encryptionConfirmation: { id: string | null; url: string } | null = null;
  saveState = this.#saveOperation.state;
  isSubmitting = this.#saveOperation.pending;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#encryptionConfirmation = null;
      this.#saveContext = null;
      this.#saveOperation.destroy();
    });
  }

  #cancelStaleSave = effect(() => {
    this.backupId();
    this.isDraft();
    this.targetUrls();
    untracked(() => {
      if (this.#saveContext && !this.#isCurrentSave(this.#saveContext)) this.cancelSubmit();
    });
  });
  finishedLoading = signal(false);
  backupDefaults = signal<Record<string, string> | null>(null);
  applicationOptions = signal<SettingDto[] | null>(null);
  isNew = computed(() => this.backupId() === 'new');
  shouldAutoSave = computed(() => !this.isDraft() && !this.isNew());
  // Set when the backup was loaded, so the passphrase fields stay while the passphrase is typed
  #loadedWithoutPassphrase = signal(false);
  // A saved, encrypted backup without a passphrase: the original passphrase has to be entered again
  passphraseMissing = computed(
    () => this.#loadedWithoutPassphrase() && !this.isNew() && !this.isDraft() && !this.isSyncMode()
  );
  osType = computed(() => this.#sysinfo.systemInfo()?.OSType);
  isSyncMode = computed(() => this.operationType() === 'Sync');

  isConnectionStringSaved = computed(() => {
    const targetUrl = this.targetUrlModel();
    if (!targetUrl) return false;
    return this.#connectionStringsState.destinations().some((d) => d.BaseUrl === targetUrl);
  });

  selectedOptions = signal<FormView[]>([]);

  generalFormSignal = toSignal(this.generalForm.valueChanges);
  encryptionFieldSignal = toSignal(this.generalForm.controls.encryption.valueChanges);

  advancedOptions = computed(() => {
    return this.#sysinfo.systemInfo()?.Options?.map(this.#mapCommandLineArgumentsToFormViews) ?? [];
  });

  #testSignal = signal<TestState>(null);
  #lastTargetUrl: string | null = null;

  testSignal = this.#testSignal.asReadonly();

  #clearTestSignalEffect = effect(() => {
    const newUrl = this.targetUrlModel();
    const testSignalValue = this.#testSignal();
    const lastTargetUrl = this.#lastTargetUrl;
    this.#lastTargetUrl = newUrl;

    if (testSignalValue === 'testing' || lastTargetUrl === null || lastTargetUrl === newUrl) return;
    this.#testSignal.set(null);
  });

  #clearConnectionStringIdEffect = effect(() => {
    const targetUrl = this.targetUrlModel();
    const existingId = this.connectionStringId();

    if (existingId) {
      const destinations = this.#connectionStringsState.destinations();
      if (destinations.length === 0) return;

      const match = destinations.find((d) => d.ID === existingId);
      if (!match || match.BaseUrl !== targetUrl) {
        // This effect might need rethinking or we just handle it via the update methods now
        // avoiding side-effects on the signal array for now to prevent infinite loops if not careful
      }
    }
  });

  setTestState(state: TestState) {
    this.#testSignal.set(state);
  }

  #mapCommandLineArgumentsToFormViews(x: ICommandLineArgument) {
    return {
      name: x.Name as string,
      type: x.Type as ArgumentType,
      shortDescription: x.ShortDescription ?? undefined,
      longDescription: x.LongDescription ?? undefined,
      options: x.ValidValues,
      valueRange: x.ValueRange,
    } as FormView;
  }
  encryptionOptions = computed(() => {
    const encryptionOptions = this.#sysinfo.systemInfo()?.EncryptionModules ?? [];
    return [NONE_OPTION, ...encryptionOptions];
  });

  nonSelectedOptions = computed(() => {
    return this.advancedOptions()
      .sort((a, b) => (a?.name && b?.name ? a?.name.localeCompare(b?.name) : 0))
      .filter((x) => this.selectedOptions()?.findIndex((y) => y.name === x.name) === -1);
  });

  #isCurrentSave(context: BackupSaveContext) {
    const targets = this.targetUrls();
    return (
      context === this.#saveContext &&
      context.backupId === this.backupId() &&
      context.isDraft === this.isDraft() &&
      targets.length === context.targets.length &&
      targets.every((target, index) => {
        const saved = context.targets[index];
        return (
          target.uiKey === saved.uiKey &&
          target.url === saved.url &&
          target.connectionStringId === saved.connectionStringId &&
          target.urlKey === saved.urlKey &&
          target.save === saved.save &&
          target.mode === saved.mode &&
          target.interval === saved.interval &&
          target.options === saved.options
        );
      })
    );
  }

  cancelSubmit() {
    this.#encryptionConfirmation = null;
    this.#saveContext = null;
    this.#saveOperation.cancel();
  }

  submit(withoutExit = false) {
    if (this.isSubmitting() || this.#encryptionConfirmation) return;
    if (this.#validateOptionRanges()) return;
    if (this.#needsEncryptionConfirmation()) {
      const context = { id: this.backupId(), url: this.targetUrls()[0]?.url ?? '' };
      this.#encryptionConfirmation = context;
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`No encryption`,
          message: $localize`This backup will be stored without encryption on remote storage. Anyone with access to the destination can read its contents.`,
          confirmText: $localize`Continue without encryption`,
          cancelText: $localize`Cancel`,
        },
        closed: (confirmed) => {
          if (this.#encryptionConfirmation !== context) return;
          this.#encryptionConfirmation = null;
          if (
            confirmed &&
            this.backupId() === context.id &&
            this.targetUrls()[0]?.url === context.url &&
            this.#needsEncryptionConfirmation()
          )
            this.#submitConfirmed(withoutExit);
        },
      });
      return;
    }
    this.#submitConfirmed(withoutExit);
  }

  #needsEncryptionConfirmation() {
    if ((!this.isNew() && !this.isDraft()) || this.isSyncMode()) return false;
    const backup = this.#mapFormsToBackup().Backup;
    const target = backup?.TargetURL ?? '';
    return (
      target !== '' &&
      !/^file:/i.test(target) &&
      backup?.Settings?.some(
        (setting) =>
          (setting.Name ?? '').replace(/^--/, '') === 'no-encryption' && /^(true|1|yes)$/i.test(setting.Value ?? '')
      )
    );
  }

  #submitConfirmed(withoutExit: boolean) {
    if (this.targetUrls().slice(1).some(secondaryDestinationError)) {
      this.validateBeforeSubmit();
      return;
    }
    this.#saveOperation.run(
      () => {
        // Capture what was submitted before any connection-string requests finish.
        const backup = this.#mapFormsToBackup();
        const context: BackupSaveContext = {
          backupId: this.backupId(),
          isDraft: this.isDraft(),
          targets: this.targetUrls().map((target) => ({ ...target })),
        };
        const { backupId, isDraft } = context;
        const createsBackup = backupId === 'new' || !backupId || isDraft;
        this.#saveContext = context;
        if (isDraft) backup.Backup.Metadata = this.backupMetadata() ? { ...this.backupMetadata() } : null;

        return this.#saveConnectionStringIfNeeded(context.targets, createsBackup ? null : backupId).pipe(
          switchMap((csIds) => {
            if (!this.#isCurrentSave(context)) return EMPTY;
            const targets = context.targets;
            if (backup.Backup.TargetURL) backup.Backup.TargetURL = removeLegacyS3Client(backup.Backup.TargetURL);
            if (csIds.length) backup.Backup.ConnectionStringID = csIds[0] ?? undefined;
            const additional = targets.slice(1).map((target, index) => ({
              TargetUrl: removeLegacyS3Client(target.url),
              ConnectionStringID: csIds[index + 1] ?? undefined,
              UrlKey: target.urlKey,
              ...(target.mode !== undefined ? { Mode: target.mode } : {}),
              ...(target.interval !== undefined ? { Interval: target.interval } : {}),
              ...(target.options !== undefined ? { Options: target.options } : {}),
            }));
            // An omitted list preserves existing secondary destinations on the server.
            if (additional.length || !createsBackup) backup.Backup.AdditionalTargetURLs = additional;

            // Retain IDs for retry if saving the backup fails, without applying an old
            // destination's result to a replacement or a different editor.
            context.targets = targets.map((target, index) => ({
              ...target,
              connectionStringId: csIds[index] ?? target.connectionStringId,
            }));
            if (
              context.targets.some((target, index) => target.connectionStringId !== targets[index].connectionStringId)
            ) {
              this.targetUrls.set(context.targets);
              this.#connectionStringsState.reload();
            }

            return defer(() =>
              createsBackup
                ? this.#dupServer.postApiV1Backups({
                    body: backup,
                    ...(backup.Backup.DBPath ? { query: { existingdb: true } } : {}),
                  })
                : this.#dupServer.putApiV1BackupById({ path: { id: backupId }, body: backup })
            );
          }),
          catchError((error) => (this.#isCurrentSave(context) ? throwError(() => error) : EMPTY)),
          takeWhile(() => this.#isCurrentSave(context)),
          tap(() => {
            if (backup.Backup.Tags) this.#originalTags = [...backup.Backup.Tags];
          }),
          finalize(() => {
            if (this.#saveContext === context) this.#saveContext = null;
          })
        );
      },
      () => {
        if (!withoutExit) this.exit(false);
      }
    );
  }

  #validateOptionRanges() {
    const keepSize = this.optionsModel().keepSize;
    if (!this.isSyncMode() && keepSize !== null) {
      const size = /^(\d+)([A-Z]+)$/.exec(keepSize);
      const unit = size ? KEEP_SIZE_UNITS.indexOf(size[2]) : -1;
      if (!size || unit < 0 || BigInt(size[1]) <= 0n || BigInt(size[1]) * 1024n ** BigInt(unit) >= 2n ** 63n) {
        this.#dialog.open(ConfirmDialogComponent, {
          data: {
            title: $localize`Validation Error`,
            message: $localize`Enter a positive backup size limit within the supported range.`,
            confirmText: $localize`OK`,
          },
        });
        return true;
      }
    }

    const info = this.#sysinfo.systemInfo();
    const modules = [
      ...(info?.GenericModules ?? []),
      ...(info?.CompressionModules ?? []),
      ...(info?.EncryptionModules ?? []),
    ];
    const definitions = [
      ...this.advancedOptions(),
      ...(info?.ServerOnlyOptions ?? []).map(this.#mapCommandLineArgumentsToFormViews),
      ...modules.flatMap((module) => module.Options?.map(this.#mapCommandLineArgumentsToFormViews) ?? []),
    ];
    const option = findOutOfRangeOption(this.settings(), definitions);
    if (!option) return false;

    this.#dialog.open(ConfirmDialogComponent, {
      data: {
        title: $localize`Validation Error`,
        message: $localize`Value is out of range for ${option}.`,
        confirmText: $localize`OK`,
      },
    });
    return true;
  }

  validateBeforeSubmit() {
    if (this.#validateOptionRanges()) return 'options';
    this.generalForm.markAllAsTouched();
    this.sourceDataForm.markAllAsTouched();
    this.descriptionField().markAsTouched();

    const backup = this.#mapFormsToBackup();

    const isNameValid = (backup.Backup.Name ?? '').trim() !== '';
    const isSyncMode = this.operationType() === 'Sync';
    const isUsingEncryption =
      !isSyncMode &&
      this.generalForm.controls.encryption.value !== '' &&
      this.generalForm.controls.encryption.value !== '-';
    const isPasswordValid =
      isUsingEncryption === false ||
      (this.generalForm.controls.password.value === this.generalForm.controls.repeatPassword.value &&
        this.generalForm.controls.password.value !== '');

    if (!isNameValid || !isPasswordValid /*|| this.generalForm.invalid*/) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Validation Error`,
          message: this.isNew()
            ? $localize`Please fix the errors indicated before creating the backup.`
            : $localize`Please fix the errors indicated before saving.`,
          confirmText: $localize`OK`,
        },
      });
      return 'general';
    }

    const targetUrls = this.targetUrls();
    // Validate that at least one target URL exists and is not empty
    const hasValidDestination = targetUrls.length > 0 && targetUrls.some((t) => t.url.trim() !== '');

    if (!hasValidDestination) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Destination required`,
          message: this.isNew()
            ? $localize`You must setup a destination before creating the backup.`
            : $localize`Please setup a destination before saving.`,
          confirmText: $localize`OK`,
        },
      });
      return 'destination';
    }

    const raid0Error = targetUrls
      .map((target) => raid0TargetUrlError(target.url, this.#sysinfo.systemInfo()?.PasswordPlaceholder ?? null))
      .find((error) => error !== null);
    if (raid0Error) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Invalid RAID 0 destinations`,
          message: raid0Error,
          confirmText: $localize`OK`,
        },
      });
      return 'destination';
    }

    if (targetUrls.slice(1).some(secondaryDestinationError)) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Invalid synchronization settings`,
          message: $localize`Enter a positive synchronization interval or a positive whole number of backups for each secondary destination.`,
          confirmText: $localize`OK`,
        },
      });
      return 'destination';
    }

    var isSourceValid = (backup.Backup.Sources ?? []).filter((x) => x.trim() !== '').length > 0;
    if (!isSourceValid || !this.sourceDataForm.valid) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Source data required`,
          message: this.isNew()
            ? $localize`You must setup source data before creating the backup.`
            : $localize`Please add at least one source path before saving.`,
          confirmText: $localize`OK`,
        },
      });
      return 'source';
    }

    return '';
  }

  exit(confirm: boolean) {
    if (!confirm) {
      this.cancelSubmit();
      this.#resetAllForms();
      this.#router.navigate(['/']);
      return;
    }

    this.#dialog.open(ConfirmDialogComponent, {
      data: {
        title: $localize`Confirm exit?`,
        message: $localize`Are you sure you want to exit?`,
        confirmText: $localize`Yes`,
        cancelText: $localize`Cancel`,
      },
      closed: (res) => {
        if (!res) return;

        this.cancelSubmit();
        this.#resetAllForms();
        this.#router.navigate(['/']);
      },
    });
  }

  mapSourceDataToForm(backup: BackupDto) {
    const { path, ...sourceData } = mapBackupToSourceDataForm(backup);
    this.sourceDataForm.patchValue(sourceData);
    this.sourcePath.set(path);
  }

  mapDestinationToForm(backup: BackupDto) {
    const anyBackup = backup;
    const url = backup.TargetURL ?? '';
    const csId = (backup.ConnectionStringID === -1 ? null : backup.ConnectionStringID) ?? null;

    const firstDestination = url ? [createBackupTargetUrl(url, csId, null, !!csId)] : [];

    const additionalDestinations =
      (anyBackup.AdditionalTargetURLs as TargetUrlDto[])?.map((t) => ({
        ...createBackupTargetUrl(t.TargetUrl!, t.ConnectionStringID ?? null, t.UrlKey ?? null, !!t.ConnectionStringID),
        mode: t.Mode,
        interval: t.Interval,
        options: t.Options ? { ...t.Options } : t.Options,
      })) ?? [];

    this.targetUrls.set([...firstDestination, ...additionalDestinations]);
  }

  mapGeneralToForm(backup: BackupDto) {
    const { operationType, ...general } = mapBackupToGeneralForm(backup);
    this.generalForm.patchValue(general);
    this.operationType.set(operationType ?? 'Backup');
    this.#loadedWithoutPassphrase.set(isBackupPassphraseMissing(backup.Settings));
    // With neither module nor passphrase the backup would be saved as not encrypted, so keep the
    // module the server used
    if (this.passphraseMissing() && !this.generalForm.controls.encryption.value)
      this.generalForm.controls.encryption.setValue(DEFAULT_ENCRYPTION_MODULE);
    this.runAfterBackupId.set(backup.RunAfterBackupID ?? null);
    this.runAfterAlways.set(backup.RunAfterCondition === 'Always');
    this.descriptionField().value.set(backup.Description ?? '');
    this.#originalTags = [...(backup.Tags ?? [])];
    this.tags.set([...this.#originalTags]);
  }

  mapScheduleToForm(schedule: ScheduleDto | null) {
    if (!schedule) {
      this.scheduleType.set('disabled');
      this.scheduleForm.autoRun().value.set(false);

      return;
    }

    const res = this.#timespanLiteralService.fromString(schedule.Repeat) ?? null;
    const nextTime = evaluateTimeString(schedule.Time);

    this.scheduleForm.autoRun().value.set(true);

    // A time without a date (the server's new backup default) starts at its next occurrence
    this.scheduleForm.nextTime.date().value.set(nextTime.date ?? getNextRunDate(nextTime.time));
    this.scheduleForm.nextTime.time().value.set(nextTime.time);
    this.scheduleForm.runAgain.repeatUnit().value.set(res?.unit ?? 'D');
    this.scheduleForm.runAgain.repeatValue().value.set(res?.value ?? 1);
    this.scheduleForm.runAgain.allowedDays.mon().value.set(schedule.AllowedDays?.includes('mon') ?? false);
    this.scheduleForm.runAgain.allowedDays.tue().value.set(schedule.AllowedDays?.includes('tue') ?? false);
    this.scheduleForm.runAgain.allowedDays.wed().value.set(schedule.AllowedDays?.includes('wed') ?? false);
    this.scheduleForm.runAgain.allowedDays.thu().value.set(schedule.AllowedDays?.includes('thu') ?? false);
    this.scheduleForm.runAgain.allowedDays.fri().value.set(schedule.AllowedDays?.includes('fri') ?? false);
    this.scheduleForm.runAgain.allowedDays.sat().value.set(schedule.AllowedDays?.includes('sat') ?? false);
    this.scheduleForm.runAgain.allowedDays.sun().value.set(schedule.AllowedDays?.includes('sun') ?? false);

    // The date is only the first run and depends on when the form was filled, so leave it out of the match
    const withoutDate = (x: { nextTime: object }) =>
      JSON.stringify({ ...x, nextTime: { ...x.nextTime, date: undefined } });
    const test = this.scheduleForm().value();
    const matchPredefined = SCHEDULE_DEFAULT_OPTIONS.find((x) => withoutDate(x.data) === withoutDate(test));

    if (matchPredefined) {
      this.scheduleType.set(matchPredefined.value);
    } else {
      this.scheduleType.set('custom');
    }
  }

  mapOptionsToForms(backup: BackupDto, includeGlobalOptions: boolean = false) {
    const result = mapBackupToOptionsForm(
      backup,
      includeGlobalOptions ? this.#serverSettings.serverSettings() : undefined,
      includeGlobalOptions,
      this.isNew()
    );
    this.settings.set(result.settings);
    result.encryptionValues.forEach((value) => this.generalForm.controls.encryption.setValue(value));
    const fields = result.fields;
    if (fields.backupRetentionTime !== undefined)
      this.optionsForm.backupRetentionTime().value.set(fields.backupRetentionTime);
    if (fields.backupRetentionVersions !== undefined)
      this.optionsForm.backupRetentionVersions().value.set(fields.backupRetentionVersions);
    if (fields.backupRetentionCustom !== undefined)
      this.optionsForm.backupRetentionCustom().value.set(fields.backupRetentionCustom);
    this.optionsForm.backupRetention().value.set(fields.backupRetention);
    this.optionsForm.keepSize().reset(fields.keepSize ?? null);
    this.optionsForm.syncSnapshotFolders().value.set(fields.syncSnapshotFolders ?? false);
    this.optionsForm.syncKeepSnapshots().value.set(fields.syncKeepSnapshots ?? 0);
    this.optionsForm.syncSnapshotDisableHardlinks().value.set(fields.syncSnapshotDisableHardlinks ?? false);
  }

  /** An imported configuration only has a database path if the user chose to keep using that database */
  storeImportedDatabase(backup: BackupDto) {
    this.reusedDatabase.set(
      backup.DBPath ? { url: null, path: backup.DBPath, type: backup.OperationType ?? 'Backup' } : null
    );
  }

  storeMetadata(backup: BackupDto, isDraft: boolean) {
    this.backupMetadata.set(isDraft ? (backup.Metadata ?? null) : null);
  }

  getScheduleFormValue() {
    const schedule = this.scheduleForm().value();
    const parsedSchedule = scheduleOptionToSchedule(schedule);

    return parsedSchedule;
  }

  #mapFormsToBackup() {
    const backup = mapBackupFormToDto({
      general: this.generalForm.value,
      sourceData: { ...this.sourceDataForm.value, path: this.sourcePath() },
      schedule: this.getScheduleFormValue(),
      runAfter: this.#sysinfo.hasBackupRunAfter()
        ? { backupId: this.runAfterBackupId(), always: this.runAfterAlways() }
        : null,
      targetUrls: this.targetUrls(),
      settings: this.mapFormsToSettings(),
    });
    backup.Backup!.OperationType = this.operationType();
    const reused = this.reusedDatabase();
    const usesDatabase =
      reused?.url === null
        ? this.isDraft() && reused.type === this.operationType()
        : this.isNew() && !this.isSyncMode() && reused?.url === this.targetUrls()[0]?.url;
    if (reused && usesDatabase) backup.Backup!.DBPath = reused.path;
    backup.Backup!.Description = this.descriptionField().value();
    const tags = this.tagsForSave();
    if (tags !== undefined || (this.isDraft() && this.tags().length)) backup.Backup!.Tags = tags ?? this.tags();
    return backup;
  }

  mapFormsToSettings(settingsIgnoreList: string[] = []) {
    return mapBackupFormToSettings(
      { ...this.generalForm.value, operationType: this.operationType() },
      this.optionsModel(),
      this.settings(),
      this.isSyncMode(),
      settingsIgnoreList
    );
  }

  #saveConnectionStringIfNeeded(targetUrls: BackupTargetUrl[], backupId: string | null): Observable<(number | null)[]> {
    if (targetUrls.length === 0) return of([]);

    const obs = targetUrls.map((t) => {
      if (t.connectionStringId) return of(t.connectionStringId);

      if (!t.save) return of(null);

      // Create new
      const targetUrl = t.url;
      const config = getConfigurationByUrl(targetUrl);
      const typeName = config?.displayName ?? 'Destination';

      const name = `${typeName} ${randomUUID()}`;

      const requestBody: CreateConnectionStringDto = {
        Name: name,
        Description: null,
        BaseUrl: targetUrl,
        // The server uses the saved destination to resolve masked credentials.
        ...(backupId ? { BackupId: backupId } : {}),
      };

      return defer(() => this.#connectionStringsState.save('new', requestBody)).pipe(
        map((res) => res.Data?.ID ?? null)
      );
    });

    return forkJoin(obs);
  }

  setTargetUrl(
    targetUrl: string | null,
    resetLastTargetUrl = false,
    connectionStringId: number | null = null,
    targetUrlKey: string | null = null
  ) {
    if (resetLastTargetUrl) this.#lastTargetUrl = null;

    if (targetUrl === null) {
      this.targetUrls.set([]);
      return;
    }

    this.targetUrls.update((urls) => {
      const newUrls = [...urls];
      if (newUrls.length === 0) {
        newUrls.push(
          createBackupTargetUrl(
            targetUrl,
            connectionStringId,
            targetUrlKey,
            connectionStringId ? true : DEFAULT_SAVE_CONNECTIONSTRING
          )
        );
      } else {
        newUrls[0] = {
          ...newUrls[0],
          url: targetUrl,
          urlKey: targetUrlKey,
          connectionStringId,
          save: connectionStringId ? true : DEFAULT_SAVE_CONNECTIONSTRING,
        };
      }
      return newUrls;
    });
  }

  // Helpers for array manipulation
  addTargetUrl(url: string, connectionStringId: number | null, urlKey: string | null) {
    this.targetUrls.update((urls) => [
      ...urls,
      createBackupTargetUrl(url, connectionStringId, urlKey, connectionStringId ? true : DEFAULT_SAVE_CONNECTIONSTRING),
    ]);
  }

  updateTargetUrl(index: number, url: string, connectionStringId: number | null, urlKey: string | null) {
    this.targetUrls.update((urls) => {
      if (index < 0 || index >= urls.length) return urls;
      const newUrls = [...urls];
      const existingSave = newUrls[index].save;
      // If connectionStringId is provided (meaning we probably saved it or loaded it), save should be true?
      // If it's null, we respect existing save flag?
      // Attempting to preserve user intent.
      newUrls[index] = {
        ...newUrls[index],
        url,
        connectionStringId,
        urlKey,
        save: connectionStringId ? true : existingSave,
      };
      return newUrls;
    });
  }

  toggleSaveConnectionString(index: number) {
    this.targetUrls.update((urls) => {
      if (index < 0 || index >= urls.length) return urls;
      const newUrls = [...urls];
      newUrls[index] = { ...newUrls[index], save: !newUrls[index].save };
      return newUrls;
    });
  }

  updateTargetSynchronization(index: number, changes: Pick<BackupTargetUrl, 'mode' | 'interval' | 'options'>) {
    if (index < 1 || index >= this.targetUrls().length) return;
    this.targetUrls.update((targets) => targets.map((target, i) => (i === index ? { ...target, ...changes } : target)));
  }

  /**
   * Whether the secondary destination at the index can be made the primary one. A new backup is swapped in
   * the form. A saved backup is swapped by the server, which holds the credentials of both destinations, so
   * the destination must be saved and the server must offer the swap.
   */
  canMakePrimary(index: number) {
    const target = this.targetUrls()[index];
    if (index < 1 || !target) return false;
    return this.isNew() || (!this.isDraft() && !!target.urlKey && this.#sysinfo.hasMakePrimaryDestination());
  }

  /**
   * Makes a secondary destination of a saved backup the primary one on the server, which takes effect at
   * once, and then makes the same swap in the form so the changes that are not saved yet are kept.
   */
  makePrimaryOnServer(index: number): Observable<unknown> {
    const target = this.targetUrls()[index];
    const id = this.backupId();
    if (!this.canMakePrimary(index) || this.isNew() || !id || !target?.urlKey) return EMPTY;

    return defer(() =>
      this.#dupServer.postApiV1BackupByIdMakePrimary({ path: { id }, query: { destination: target.urlKey! } })
    ).pipe(
      tap(() => {
        if (this.backupId() === id) this.makePrimary(this.targetUrls().findIndex((x) => x.uiKey === target.uiKey));
      })
    );
  }

  /**
   * Makes a secondary destination the primary one in the form. The old primary takes its place in the list,
   * with its key and its synchronization trigger; the other options of the secondary describe how to reach
   * it and are not moved. The server makes the same swap for a saved backup, see makePrimaryOnServer.
   */
  makePrimary(index: number) {
    this.targetUrls.update((targets) => {
      if (index < 1 || index >= targets.length) return targets;
      const promoted = targets[index];
      const count = secondaryDestinationCount(promoted);
      const result = [...targets];
      result[0] = {
        uiKey: promoted.uiKey,
        url: promoted.url,
        connectionStringId: promoted.connectionStringId,
        urlKey: null,
        save: promoted.save,
      };
      result[index] = {
        ...targets[0],
        urlKey: promoted.urlKey,
        mode: promoted.mode,
        interval: promoted.interval,
        options: count === undefined ? undefined : { count },
      };
      return result;
    });
  }

  removeTargetUrl(index: number) {
    this.targetUrls.update((urls) => urls.filter((_, i) => i !== index));
  }

  #resetAllForms() {
    this.reusedDatabase.set(null);
    this.#loadedWithoutPassphrase.set(false);
    this.generalForm.reset();
    this.operationTypeField().reset('Backup');
    this.sourceDataForm.reset();
    this.sourcePathField().reset(null);
    this.scheduleForm().reset(SCHEDULE_FIELD_DEFAULTS());
    this.runAfterBackupId.set(null);
    this.runAfterAlways.set(false);
    // this.optionsForm.remoteVolumeSize.set('50MB');
    this.optionsForm.backupRetention().value.set('all');
    this.optionsForm.keepSize().reset(null);
    this.optionsForm.syncSnapshotFolders().value.set(false);
    this.optionsForm.syncKeepSnapshots().value.set(0);
    this.optionsForm.syncSnapshotDisableHardlinks().value.set(false);
    this.settings.set([]);
    this.targetUrls.set([]);
    this.descriptionField().reset(null);
    this.#originalTags = [];
    this.tags.set([]);
  }
}
