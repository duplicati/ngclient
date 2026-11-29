import { ChangeDetectionStrategy, Component, computed, effect, inject, Signal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { form, FormField } from '@angular/forms/signals';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { debounceTime, defer, distinctUntilChanged, finalize, map, take } from 'rxjs';
import { ConfirmDialogComponent } from '../../core/components/confirm-dialog/confirm-dialog.component';
import StatusBarComponent from '../../core/components/status-bar/status-bar.component';
import { getAppName } from '../../core/functions/app-name';
import { DuplicatiServer } from '../../core/openapi';
import { BackupsState } from '../../core/states/backups.state';
import { ServerSettingsService } from '../../settings/server-settings.service';

function debouncedSignal<T>(source: Signal<T>, wait: number) {
  const observable = toObservable(source).pipe(debounceTime(wait), distinctUntilChanged());

  return toSignal(observable, { initialValue: source() });
}

@Component({
  selector: 'app-database',
  imports: [FormField, StatusBarComponent, ShipButton, ShipFormField, ShipIcon, ShipTooltip, RouterLink],
  templateUrl: './database.component.html',
  styleUrl: './database.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class DatabaseComponent {
  /** The name of the application, shown in the texts of the page */
  appName = getAppName();

  #route = inject(ActivatedRoute);
  #backups = inject(BackupsState);
  #dupServer = inject(DuplicatiServer);
  #dialog = inject(ShipDialogService);
  #firstDBPath = signal('');

  backupId = toSignal<string>(this.#route.params.pipe(map((x) => x['id'])));
  activeBackup = computed(() => this.#backups.backups().find((x) => x.Backup?.ID === this.backupId()));
  // The maintenance operations work on a backup database, which a Sync job does not have
  isSync = computed(() => this.activeBackup()?.Backup?.OperationType === 'Sync');

  placementForm = form(signal({ path: '' }));
  backupFilePath = this.placementForm.path().value;
  lastValidatedPath = signal<string>('');
  isValidatedPath = computed(() => this.backupFilePath() !== '' && this.lastValidatedPath() === this.backupFilePath());
  pathHasChanged = computed(() => this.backupFilePath() !== this.#firstDBPath());
  isValidatingPath = signal(false);
  #debouncedBackupFilePath = debouncedSignal(this.backupFilePath, 500);
  #movedDbPath = signal<boolean>(false);
  isWaitingForValidation = computed(
    () => this.#debouncedBackupFilePath() != this.backupFilePath() || this.isValidatingPath()
  );

  backupFilePathEffect = effect((onCleanup) => {
    const backupFilePath = this.#debouncedBackupFilePath();
    const _1 = this.activeBackup(); // Also trigger if the backup changes
    const _2 = this.#movedDbPath(); // Also trigger if the movedDbPath changes

    this.lastValidatedPath.set('');
    if (backupFilePath === '') return;

    this.isValidatingPath.set(true);
    const subscription = defer(() => this.#dupServer.postApiV1FilesystemValidate({ body: { path: backupFilePath } }))
      .pipe(
        take(1),
        finalize(() => this.isValidatingPath.set(false))
      )
      .subscribe({
        next: () => this.lastValidatedPath.set(backupFilePath),
        // A missing or inaccessible path stays invalid; allow validation of the next edit.
        error: () => {},
      });
    onCleanup(() => subscription.unsubscribe());
  });

  isRestoring = signal(false);
  isRepairing = signal(false);
  isDeleting = signal(false);
  isSavingDbPath = signal(false);
  isSavingAndRepairing = signal(false);
  isMovingDb = signal(false);
  isCreatingBugReport = signal(false);
  createdReport = signal(false);
  isCompacting = signal(false);

  activeBackupEffect = effect(() => {
    const activeBackup = this.activeBackup();

    if (!activeBackup) return;

    const dbPath = activeBackup.Backup?.DBPath ?? '';
    this.backupFilePath.set(dbPath);
    this.#firstDBPath.set(dbPath);
  });

  repairDatabase() {
    this.isRepairing.set(true);
    defer(() => this.#dupServer.postApiV1BackupByIdRepair({ path: { id: this.backupId()! } }))
      .pipe(
        take(1),
        finalize(() => this.isRepairing.set(false))
      )
      .subscribe();
  }

  deleteDatabase(callback: (() => void) | null = null) {
    if (this.isValidatedPath()) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Confirm delete?`,
          message: $localize`Do you really want to delete the database for ${this.activeBackup()?.Backup?.Name}?`,
          confirmText: $localize`Delete database`,
          cancelText: $localize`Cancel`,
        },
        closed: (res) => {
          if (!res) return;
          this.doDeleteDatabase(callback);
        },
      });
    } else {
      this.doDeleteDatabase(callback);
    }
  }

  private doDeleteDatabase(callback: (() => void) | null = null) {
    this.isDeleting.set(true);
    defer(() => this.#dupServer.postApiV1BackupByIdDeletedb({ path: { id: this.backupId()! } }))
      .pipe(
        take(1),
        finalize(() => this.isDeleting.set(false))
      )
      .subscribe(() => {
        this.lastValidatedPath.set('');
        callback?.();
      });
  }

  restoreDatabase() {
    if (this.isValidatedPath()) {
      this.deleteDatabase(() => {
        this.doRepairDatabase();
      });
    } else {
      this.doRepairDatabase();
    }
  }

  private doRepairDatabase() {
    this.isRestoring.set(true);
    defer(() => this.#dupServer.postApiV1BackupByIdRepair({ path: { id: this.backupId()! }, body: {} }))
      .pipe(
        take(1),
        finalize(() => this.isRestoring.set(false))
      )
      .subscribe();
  }

  resetDatabasePath() {
    this.backupFilePath.set(this.#firstDBPath());
  }

  saveDatabasePath(callback: (() => void) | null = null) {
    if (this.isValidatedPath()) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Confirm reassign?`,
          message: $localize`The target database path already exists and may belong to another backup. Are you sure you want to assign this backup to an existing database?`,
          confirmText: $localize`Assign existing database`,
          cancelText: $localize`Cancel`,
        },
        closed: (res) => {
          if (!res) return;
          this.doSaveDatabasePath(callback);
        },
      });
    } else {
      this.doSaveDatabasePath(callback);
    }
  }

  private doSaveDatabasePath(callback: (() => void) | null = null) {
    this.isSavingDbPath.set(true);
    const currentPath = this.backupFilePath();
    defer(() =>
      this.#dupServer.postApiV1BackupByIdUpdatedb({
        path: { id: this.backupId()! },
        body: {
          path: currentPath,
        },
      })
    )
      .pipe(finalize(() => this.isSavingDbPath.set(false)))
      .subscribe(() => {
        this.#firstDBPath.set(currentPath);
        callback?.();
      });
  }

  saveAndRepairDatabasePath() {
    this.saveDatabasePath(() => {
      this.isSavingAndRepairing.set(true);
      return defer(() => this.#dupServer.postApiV1BackupByIdRepair({ path: { id: this.backupId()! } }))
        .pipe(
          take(1),
          finalize(() => this.isSavingAndRepairing.set(false))
        )
        .subscribe();
    });
  }

  moveDatabasePath() {
    this.isMovingDb.set(true);
    const currentPath = this.backupFilePath();

    defer(() =>
      this.#dupServer.postApiV1BackupByIdMovedb({
        path: { id: this.backupId()! },
        body: {
          path: currentPath,
        },
      })
    )
      .pipe(finalize(() => this.isMovingDb.set(false)))
      .subscribe(() => {
        this.#movedDbPath.update((x) => !x);
        this.#firstDBPath.set(currentPath);
      });
  }

  #serverSettingsService = inject(ServerSettingsService);
  // Bug report archives carry data the scrubbing does not cover, so the server refuses them under reduced reporting
  reducedReportingActive = computed(() => this.#serverSettingsService.reducedReporting().active);

  createErrorReport() {
    this.isCreatingBugReport.set(true);
    defer(() => this.#dupServer.postApiV1BackupByIdCreatereport({ path: { id: this.backupId()! } }))
      .pipe(finalize(() => this.isCreatingBugReport.set(false)))
      .subscribe({
        next: () => {
          this.createdReport.set(true);
          window.setTimeout(() => this.createdReport.set(false), 3000);
        },
      });
  }

  compactDatabase() {
    this.isCompacting.set(true);
    defer(() => this.#dupServer.postApiV1BackupByIdCompact({ path: { id: this.backupId()! } }))
      .pipe(finalize(() => this.isCompacting.set(false)))
      .subscribe();
  }
}
