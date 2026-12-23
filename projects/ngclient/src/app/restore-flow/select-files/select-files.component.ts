import { UiDatePipe } from '../../core/pipes/ui-date.pipe';
import { form, FormField } from '@angular/forms/signals';
import { compatForm } from '@angular/forms/signals/compat';
import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipChip } from '@ship-ui/core/ship-chip';
import { ShipDialog, ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { defer, EMPTY, expand, finalize, map, Observable, Subject, Subscription, take, takeUntil, toArray } from 'rxjs';
import { NullableTextControl } from '../../backup/general/nullable-text-control';
import FileTreeComponent, { BackupSettings } from '../../core/components/file-tree/file-tree.component';
import { BackupRootPages } from '../../core/components/file-tree/backup-root-pages';
import { ConfirmDialogComponent } from '../../core/components/confirm-dialog/confirm-dialog.component';
import {
  DuplicatiServer,
  ListFileVersionsItemDto,
  ListFolderContentItemDto,
  SearchEntriesItemDto,
  TreeNodeDto,
} from '../../core/openapi';
import { BytesPipe } from '../../core/pipes/byte.pipe';
import { ServerStateService } from '../../core/services/server-state.service';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { RestoreFlowState } from '../restore-flow.state';
import { DiskImageBrowserDialog } from './disk-image-browser-dialog/disk-image-browser-dialog';
import {
  fileVersionsFromList,
  fileVersionsFromResponse,
  fileVersionsHaveHashes,
  type FileVersion,
} from './file-versions';

type PathCounts = { SkippedPaths?: number | null; IncompletePaths?: number | null };

const fb = new FormBuilder();

export const createRestoreSelectFilesForm = () => {
  return fb.group({
    filesToRestore: fb.control<string>(''),
    passphrase: fb.control<string | null>(null),
  });
};

@Component({
  selector: 'app-select-files',
  imports: [
    FormField,
    NullableTextControl,
    ReactiveFormsModule,
    UiDatePipe,
    DecimalPipe,
    BytesPipe,
    FileTreeComponent,
    ShipButton,
    ShipChip,
    ShipDialog,
    ShipFormField,
    ShipIcon,
    ShipSelect,
    ShipProgressBar,
    ShipTooltip,
  ],
  templateUrl: './select-files.component.html',
  styleUrl: './select-files.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [UiDatePipe],
})
export default class SelectFilesComponent {
  #dupServer = inject(DuplicatiServer);
  #restoreFlowState = inject(RestoreFlowState);
  #serverState = inject(ServerStateService);
  #sysinfo = inject(SysinfoState);
  #router = inject(Router);
  #route = inject(ActivatedRoute);
  #datePipe = inject(UiDatePipe);
  #dialog = inject(ShipDialogService);
  #destroyRef = inject(DestroyRef);

  // Prevent effects from hammering the API
  #requestedRootPathLoadId: string | null = null;
  #requestedRepairVersion: string | null = null;

  #activeRepairIds = signal<string[]>([]);

  selectFilesForm = this.#restoreFlowState.selectFilesForm;
  selectedFilesField = compatForm(signal({ path: this.selectFilesForm.controls.filesToRestore })).path;
  selectFilesFormSignal = this.#restoreFlowState.selectFilesFormSignal;
  selectOption = this.#restoreFlowState.selectOption;
  versionField = form(this.selectOption);
  backupId = this.#restoreFlowState.backupId;
  versionOptionsLoading = this.#restoreFlowState.versionOptionsLoading;
  waitingForBackup = this.#restoreFlowState.waitingForBackup;
  recreatingDatabase = this.#restoreFlowState.recreatingDatabase;
  versionOptions = this.#restoreFlowState.versionOptions;
  isFileRestore = this.#restoreFlowState.isFileRestore;
  extendedDataType = this.#restoreFlowState.extendedDataType;

  isSync = computed(() => this.#restoreFlowState.backup()?.Backup?.OperationType === 'Sync');
  // A Sync job is browsed on its destination, so there is no database to rebuild first
  needsDatabaseRepair = computed(
    () => !this.isSync() && (this.#restoreFlowState.backup()?.Backup?.IsTemporary ?? true)
  );
  showFileTree = signal<boolean>(false);
  backupSettings = signal<BackupSettings | null>(null);
  rootPages = new BackupRootPages();
  rootPaths = signal<string[]>([]);
  initialNodes = signal<TreeNodeDto[]>([]);
  rootMetadata = signal<{ [path: string]: { [key: string]: string | null } | null | undefined }>({});
  // Hyper-V and MSSQL sources are restored as files, but have display names in the metadata
  hasVirtualSources = signal(false);
  loadingRootPath = signal(false);
  isRepairing = computed(() => this.#activeRepairIds().length > 0);
  loadedVersions = signal<{ [key: string]: boolean }>({});
  // Kept apart from the version options, as replacing those selects the newest version again
  #repairedPathCounts = signal<{ backupId: string; byTime: Map<number, PathCounts> } | null>(null);
  selectedPathCounts = computed(() => {
    const selected = this.versionOptions().find((option) => option.Version.toString() === this.selectOption());
    return selected ? this.pathCounts(selected) : null;
  });

  // Either endpoint can list the versions: the v2 one is preferred, and the v1 one is the fallback
  canShowFileVersions = computed(
    () => !this.isSync() && (this.#sysinfo.hasV2ListVersions() || this.#sysinfo.hasFileVersions())
  );
  fileVersionsPath = signal<string | null>(null);
  fileVersions = signal<FileVersion[]>([]);
  fileVersionsLoading = signal(false);
  fileVersionsError = signal(false);
  fileVersionsDialogOpen = computed(() => this.fileVersionsPath() !== null);
  fileVersionsDialogOptions = { maxWidth: '900px', width: '100%' };
  fileVersionsChangedOnly = signal(false);
  fileVersionsModifiedCount = computed(() => this.fileVersions().filter((x) => x.Change === 'modified').length);
  // Without hashes from the server, a change is only detected from the file size
  fileVersionsBySize = computed(() => !fileVersionsHaveHashes(this.fileVersions()));
  fileVersionsHaveLastModified = computed(() => this.fileVersions().some((x) => !!x.LastModified));
  visibleFileVersions = computed(() =>
    this.fileVersionsChangedOnly()
      ? this.fileVersions().filter((x) => x.Change !== 'unchanged' || this.isCurrentFileVersion(x))
      : this.fileVersions()
  );
  fileVersionsName = computed(() => {
    const path = this.fileVersionsPath() ?? '';
    return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  });
  #fileVersionsRequest?: Subscription;
  #destroyFileVersions = inject(DestroyRef).onDestroy(() => this.#fileVersionsRequest?.unsubscribe());

  #searchSubscription?: Subscription;
  #searchContext: string | null = null;
  #destroySearch = inject(DestroyRef).onDestroy(() => this.#searchSubscription?.unsubscribe());

  inputForm = form(signal({ searchQuery: '', searchAllVersions: false, missingOnly: false }));
  searchAllVersions = this.inputForm.searchAllVersions().value;
  canListMissingFiles = computed(
    () =>
      !this.isSync() &&
      (this.#sysinfo.systemInfo()?.Options?.some((x) => x.Name === 'list-missing-from-source') ?? false)
  );
  #selectedTime = computed(
    () => this.versionOptions().find((option) => option.Version.toString() === this.selectOption())?.Time ?? null
  );
  // The files in the partitions of a disk image backup can be browsed without restoring the disk
  canBrowseDiskImage = computed(
    () => this.extendedDataType() === 'diskimage' && !!this.backupId() && !!this.#selectedTime()
  );

  browseDiskImage() {
    const backupId = this.backupId();
    const time = this.#selectedTime();
    if (!this.canBrowseDiskImage() || !backupId || !time) return;

    this.#dialog.open(DiskImageBrowserDialog, {
      maxWidth: '900px',
      maxHeight: '85vh',
      width: '100%',
      closeOnOutsideClick: false,
      data: { backupId, time },
    });
  }

  missingOnly = computed(() => this.inputForm.missingOnly().value() && this.canListMissingFiles());
  #missingRequest = computed(() => {
    if (!this.missingOnly()) return null;
    const id = this.backupId();
    const time = this.versionOptions().find((option) => option.Version.toString() === this.selectOption())?.Time;
    if (!id || !time || (this.needsDatabaseRepair() && !this.loadedVersions()[`${id}+${time}`])) return null;
    return { id, time };
  });
  #missingResult = signal<{ request: { id: string; time: string }; paths: string[] | null } | null>(null);
  #currentMissingResult = computed(() => {
    const result = this.#missingResult();
    return result?.request === this.#missingRequest() ? result : null;
  });
  missingPaths = computed(() => this.#currentMissingResult()?.paths ?? []);
  missingLoading = computed(() => !this.#currentMissingResult());
  missingError = computed(() => this.#currentMissingResult()?.paths === null);
  selectedMissingPaths = computed(() => (this.selectedFilesField().value() ?? '').split('\0').filter(Boolean));
  canContinue = computed(
    () =>
      !this.versionOptionsLoading() &&
      this.versionOptions().length > 0 &&
      !this.allVersionResults() &&
      (!this.missingOnly() || this.selectedMissingPaths().some((path) => this.missingPaths().includes(path)))
  );

  #loadMissingFiles = effect((onCleanup) => {
    const request = this.#missingRequest();
    if (!request) return;

    untracked(() => {
      this.clearSearch();
      this.selectedFilesField().value.set('');
    });
    const subscription = defer(() =>
      this.#dupServer.getApiV1BackupByIdFiles({
        path: { id: request.id },
        query: { time: request.time, filter: '*', 'prefix-only': false, 'missing-only': true },
      })
    ).subscribe({
      next: (response) => {
        const files = response['Files'] as { Path?: string | null }[] | null | undefined;
        const paths = (files ?? []).flatMap((file) => (file.Path ? [file.Path] : []));
        this.#missingResult.set({ request, paths });
      },
      error: () => this.#missingResult.set({ request, paths: null }),
    });
    onCleanup(() => subscription.unsubscribe());
  });

  toggleMissingPath(path: string, checked: boolean) {
    const selected = this.selectedMissingPaths();
    this.selectedFilesField().value.set(
      (checked ? [...selected, path] : selected.filter((entry) => entry !== path)).join('\0')
    );
  }

  searchPage = signal(0);
  searchPages = signal(0);
  searchError = signal(false);
  unavailableVersion = signal(false);
  allVersionResults = computed(() => this.searchAllVersions() && this.isSearchMode());
  #currentSearchContext = computed(() =>
    JSON.stringify([this.backupId(), this.selectOption(), this.searchQuery().trim(), this.searchAllVersions()])
  );
  #invalidateSearch = effect(() => {
    const context = this.#currentSearchContext();
    untracked(() => {
      if (this.#searchContext !== null && this.#searchContext !== context) this.#resetSearch();
    });
  });

  // Search functionality
  canSearch = computed(() => this.#sysinfo.hasV2ListOperations() && !this.isSync());
  searchQuery = this.inputForm.searchQuery().value;
  isSearching = signal(false);
  searchResults = signal<SearchEntriesItemDto[]>([]);
  searchParentMetadata = signal<{ [path: string]: { [key: string]: string | null } }>({});
  hasSearched = signal(false);
  isSearchMode = computed(() => !this.missingOnly() && this.searchQuery().length > 0 && this.hasSearched());

  #closeFileVersionsOnContextChange = effect(() => {
    this.backupId();
    this.selectOption();
    this.showFileTree();
    this.isSearchMode();
    this.canShowFileVersions();
    untracked(() => this.closeFileVersions());
  });

  loadingEffect = effect(() => {
    const versionOptionsLoading = this.versionOptionsLoading();

    if (versionOptionsLoading) return;

    const versionOptions = this.versionOptions();

    if (versionOptions && versionOptions?.length > 0) {
      const firstOption = versionOptions[0].Version;

      this.selectOption.set(firstOption.toString());
    }
  });

  backupSettingsEffect = effect(() => {
    const id = this.backupId();
    const newOption = this.selectOption();
    const isRepairing = this.isRepairing();
    const loadedVersions = this.loadedVersions();

    if (!newOption || !id) return;

    const option = this.versionOptions()?.find((x) => x.Version === parseInt(newOption));
    const time = option?.Time ?? null;

    if (!time) return;
    const versionId = `${id}+${time}`;
    const isVersionLoaded = loadedVersions[versionId];

    if (this.needsDatabaseRepair() && (!isVersionLoaded || isRepairing)) return;

    const settings = {
      id: id + '',
      time,
    } as BackupSettings;

    this.backupSettings.set(settings);
    this.getRootPath(settings);
  });

  repairEffect = effect(() => {
    if (!this.needsDatabaseRepair()) return;

    const newSelectedOption = this.selectOption();
    const versionOptions = this.versionOptions();

    if (newSelectedOption) {
      const option = versionOptions.find((x) => x.Version === parseInt(newSelectedOption as any));

      if (option === undefined) return;

      const backupId = this.backupId();
      if (!backupId) return;
      untracked(() => this.#repairVersion(backupId, option.Time));
    }
  });

  #repairVersion(backupId: string, time: string) {
    const versionId = `${backupId}+${time}`;
    if (
      this.loadedVersions()[versionId] ||
      this.#requestedRepairVersion === versionId ||
      this.#activeRepairIds().includes(versionId)
    )
      return;
    this.#requestedRepairVersion = versionId;
    this.#activeRepairIds.update((ids) => {
      return [...ids, versionId];
    });

    defer(() =>
      this.#dupServer.postApiV1BackupByIdRepairupdate({
        path: { id: backupId! },
        body: {
          only_paths: true,
          time,
        },
      })
    )
      .pipe(
        takeUntil(this.abortLoading$),
        finalize(() => {
          if (this.#requestedRepairVersion === versionId) this.#requestedRepairVersion = null;
        })
      )
      .subscribe((res) => {
        const taskId = res.ID!;
        this.#serverState
          .waitForTaskToComplete(taskId)
          .pipe(take(1))
          .subscribe((task) => {
            this.#activeRepairIds.update((ids) => {
              return ids.filter((x) => x !== versionId);
            });
            if (this.#requestedRepairVersion === versionId) this.#requestedRepairVersion = null;
            if (task.Status === 'Completed' && task.ErrorMessage == null) {
              this.loadedVersions.update((versions) => ({ ...versions, [versionId]: true }));
              this.#loadRepairedPathCounts(backupId);
            } else if (task.Status === 'Failed' || (task.Status === 'Completed' && task.ErrorMessage != null)) {
              this.#dialog.open(ConfirmDialogComponent, {
                data: {
                  title: $localize`Restore database repair failed`,
                  message: task.ErrorMessage || task.Exception || $localize`The restore database repair failed.`,
                  confirmText: $localize`Retry`,
                  cancelText: $localize`Cancel`,
                },
                closed: (retry: boolean) => {
                  if (!retry || this.backupId() !== backupId) return;
                  const selected = this.versionOptions().find(
                    (option) => option.Version.toString() === this.selectOption()
                  );
                  if (selected?.Time === time) this.#repairVersion(backupId, time);
                },
              });
            }
          });
      });
  }

  /** The number of source paths the backup could not read, or had a problem reading, for a version */
  pathCounts(option: PathCounts & { Time: string }): PathCounts {
    const repaired = this.#repairedPathCounts();
    // The versions are matched by time, as a new backup changes their numbers
    return (repaired?.backupId === this.backupId() && repaired?.byTime.get(Date.parse(option.Time))) || option;
  }

  // The backup files do not show the counts, so they are read when the temporary database has the version.
  // The version can be restored without them, so an error is not reported.
  #loadRepairedPathCounts(backupId: string) {
    if (!this.#sysinfo.hasV2ListOperations()) return;
    defer(() =>
      this.#dupServer.postApiV2BackupListFilesets({ body: { BackupId: backupId, ForceRemoteListing: false } })
    )
      .pipe(takeUntil(this.abortLoading$), takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (res) =>
          this.#repairedPathCounts.update((previous) => ({
            backupId,
            byTime: new Map([
              ...(previous?.backupId === backupId ? previous.byTime : []),
              ...(res.Data ?? []).map((x) => [Date.parse(x.Time), x] as const),
            ]),
          })),
        error: () => {},
      });
  }

  getRootPath(backupSettings: BackupSettings) {
    const params = {
      path: { id: backupSettings.id + '' },
      query: {
        time: backupSettings.time,
        'prefix-only': true,
        'folder-contents': false,
      },
    };

    const requestId = JSON.stringify([backupSettings.id, backupSettings.time]);
    if (this.isRepairing() || this.#requestedRootPathLoadId === requestId) return;

    this.#rootLoadAbort.next();
    this.#requestedRootPathLoadId = requestId;
    this.loadingRootPath.set(true);
    this.showFileTree.set(false);

    if (this.#sysinfo.hasV2ListOperations()) {
      this.rootPages
        .first(backupSettings, !this.isSync() && this.#sysinfo.hasV2ListFolderRootPaging())
        .pipe(
          takeUntil(this.abortLoading$),
          takeUntil(this.#rootLoadAbort),
          takeUntilDestroyed(this.#destroyRef),
          finalize(() => {
            this.showFileTree.set(true);
            this.loadingRootPath.set(false);
            this.#requestedRootPathLoadId = null;
          })
        )
        .subscribe({
          next: (res) => this.#applyRootPage(res.Data ?? [], false),
        });
    } else {
      this.rootPages.reset();
      defer(() => this.#dupServer.getApiV1BackupByIdFiles(params))
        .pipe(
          takeUntil(this.abortLoading$),
          takeUntil(this.#rootLoadAbort),
          takeUntilDestroyed(this.#destroyRef),
          finalize(() => {
            this.showFileTree.set(true);
            this.loadingRootPath.set(false);
            this.#requestedRootPathLoadId = null;
          })
        )
        .subscribe({
          next: (res) => {
            const paths = ((res as any)['Files'] as any[]).map((x) => x.Path ?? '');

            if (paths.length > 0) {
              this.initialNodes.set([]);
              this.rootPaths.set(paths);
            } else {
              this.initialNodes.set([]);
              this.rootPaths.set(['/']);
            }
          },
        });
    }
  }

  #rootLoadAbort = new Subject<void>();

  loadMoreRoots() {
    this.rootPages.loadMore((items) => this.#applyRootPage(items, true));
  }

  #applyRootPage(items: ListFolderContentItemDto[], append: boolean) {
    const extType = items.find((item) => item.Metadata?.['ExtType'])?.Metadata?.['ExtType'];
    if (extType) this.extendedDataType.set(extType);

    const metadata = Object.fromEntries(items.map((item) => [item.Path ?? '', item.Metadata]));
    this.rootMetadata.update((current) => (append ? { ...current, ...metadata } : metadata));
    const hasVirtualSources = items.some((item) => item.Metadata?.['hyperv:v'] || item.Metadata?.['mssql:v']);
    this.hasVirtualSources.update((current) => hasVirtualSources || (append && current));

    const paths = items.map((item) => item.Path ?? '');
    if (append) {
      this.rootPaths.update((current) => [...current, ...paths]);
    } else {
      this.initialNodes.set([]);
      this.rootPaths.set(paths.length > 0 ? paths : ['/']);
    }
  }

  abortLoading$ = new Subject();
  abortLoading() {
    this.rootPages.reset();
    this.showFileTree.set(false);
    this.loadingRootPath.set(false);
    this.abortLoading$.next(true);
  }

  displayFn() {
    const options = this.versionOptions();

    return (val: string) => {
      if (!val) return '';

      const item = options?.find((x) => {
        return typeof x.Version === 'number' && x.Version.toString() === val;
      });

      if (!item) {
        return '';
      }

      return `${item.Version}: ${this.#datePipe.transform(item.Time, 'medium')}`;
    };
  }

  next() {
    if (!this.canContinue()) return;
    this.#router.navigate(['options'], { relativeTo: this.#route.parent });
  }

  back() {
    if (this.#restoreFlowState.isFileRestore()) {
      this.#router.navigate(['encryption'], { relativeTo: this.#route.parent });
    } else {
      this.#restoreFlowState.exit();
    }
  }

  performSearch(page = 0) {
    const query = this.searchQuery().trim();
    const backupSettings = this.backupSettings();
    // Unloaded roots can still contain virtual sources with searchable names.
    const needsMetadata =
      this.rootPages.nextPage() !== null ||
      (this.#restoreFlowState.extendedDataType() ?? '').length > 0 ||
      this.hasVirtualSources();

    if (!query || !backupSettings) return;

    const option = this.versionOptions()?.find((x) => x.Version === parseInt(this.selectOption() ?? ''));
    const version = option?.Version;

    if (version === null || version === undefined) return;

    this.#searchSubscription?.unsubscribe();
    this.#searchContext = this.#currentSearchContext();
    const context = this.#searchContext;
    this.searchError.set(false);
    this.unavailableVersion.set(false);
    this.searchPage.set(page);
    if (page === 0) this.searchPages.set(0);
    this.isSearching.set(true);
    this.searchResults.set([]);
    this.searchParentMetadata.set({});
    this.hasSearched.set(true);

    this.#searchSubscription = defer(() =>
      this.#dupServer.postApiV2BackupSearch({
        body: {
          BackupId: backupSettings.id,
          Time: null,
          Version: this.searchAllVersions() ? null : [version],
          Filters: [query],
          Paths: null,
          PageSize: this.searchAllVersions() ? 100 : 1000,
          Page: page,
          ReturnExtended: needsMetadata,
          SearchMetadata: needsMetadata,
        },
      })
    )
      .pipe(
        takeUntil(this.abortLoading$),
        finalize(() => this.isSearching.set(false))
      )
      .subscribe({
        next: (res) => {
          if (context !== this.#currentSearchContext()) return;
          if (!res.Success) {
            this.searchError.set(true);
            return;
          }
          if (page === 0 || (res.PageInfo?.Pages ?? 0) > 0) this.searchPages.set(res.PageInfo?.Pages ?? 0);
          // Older servers do not return the metadata for the parent folders
          this.searchParentMetadata.set(res.ParentMetadata ?? {});
          this.searchResults.set(res.Data ?? []);
        },
        error: () => {
          if (context !== this.#currentSearchContext()) return;
          this.searchError.set(true);
          this.searchResults.set([]);
        },
      });
  }

  fileVersionsTooltip = $localize`Show versions`;
  fileVersionsMetadataTooltip = $localize`The contents are the same, but details such as the timestamps or permissions changed`;

  fileVersionsLabel(path: string) {
    return $localize`Versions for ${path}:filePath:`;
  }

  fileVersionSelectLabel(version: FileVersion) {
    return `${version.Version}: ${this.#datePipe.transform(version.Time, 'medium')}`;
  }

  openFileVersions(path: string) {
    const id = this.backupId();
    if (!id || !this.canShowFileVersions()) return;
    this.closeFileVersions();

    this.fileVersionsPath.set(path);
    this.fileVersionsLoading.set(true);
    const caseSensitive = this.#caseSensitivePaths();
    const versions$ = this.#sysinfo.hasV2ListVersions()
      ? this.#listFileVersions(String(id), path).pipe(map((items) => fileVersionsFromList(items, path, caseSensitive)))
      : defer(() =>
          this.#dupServer.getApiV1BackupByIdFiles({
            path: { id: String(id) },
            query: {
              'all-versions': true,
              'prefix-only': false,
              'folder-contents': false,
              filter: '@' + path,
            },
          })
        ).pipe(
          take(1),
          map((response) => fileVersionsFromResponse(response, path, caseSensitive))
        );

    this.#fileVersionsRequest = versions$.pipe(finalize(() => this.fileVersionsLoading.set(false))).subscribe({
      next: (versions) => this.fileVersions.set(versions),
      error: () => this.fileVersionsError.set(true),
    });
  }

  // Reports the content hashes on a server that has them, and the last modified time of each version
  #listFileVersions(backupId: string, path: string): Observable<ListFileVersionsItemDto[]> {
    const pageSize = 1000;
    const fetchPage = (page: number) =>
      defer(() =>
        this.#dupServer.postApiV2BackupListVersions({
          body: { BackupId: backupId, Paths: [path], PageSize: pageSize, Page: page },
        })
      ).pipe(
        take(1),
        map((response) => {
          if (!response.Success) throw new Error(response.Error ?? 'Failed to list the file versions');
          return { page, items: response.Data ?? [] };
        })
      );

    return fetchPage(0).pipe(
      // A full page may have more versions after it
      expand(({ page, items }) => (items.length < pageSize ? EMPTY : fetchPage(page + 1))),
      map(({ items }) => items),
      toArray(),
      map((pages) => pages.flat())
    );
  }

  closeFileVersions() {
    this.#fileVersionsRequest?.unsubscribe();
    this.fileVersionsPath.set(null);
    this.fileVersions.set([]);
    this.fileVersionsError.set(false);
    this.fileVersionsChangedOnly.set(false);
  }

  #caseSensitivePaths() {
    return this.#sysinfo.systemInfo()?.CaseSensitiveFilesystem !== false;
  }

  isCurrentFileVersion(version: FileVersion) {
    const current = this.versionOptions().find((option) => String(option.Version) === this.selectOption());
    return current !== undefined && Date.parse(current.Time) === Date.parse(version.Time);
  }

  selectFileVersion(version: FileVersion) {
    const path = this.fileVersionsPath();
    if (!path || !this.fileVersions().includes(version)) return;

    // A backup may have been added since the version picker was loaded.
    const timestamp = Date.parse(version.Time);
    const option = this.versionOptions().find((entry) => Date.parse(entry.Time) === timestamp);
    if (!option) {
      this.fileVersionsError.set(true);
      return;
    }

    const selected = (this.selectedFilesField().value() ?? '').split('\0').filter(Boolean);
    const caseSensitive = this.#caseSensitivePaths();
    if (!selected.some((value) => (caseSensitive ? value === path : value.toLowerCase() === path.toLowerCase()))) {
      this.selectedFilesField().value.set([...selected, path].join('\0'));
    }
    if (!this.isCurrentFileVersion(version)) this.abortLoading$.next(true);
    this.selectOption.set(String(option.Version));
    this.clearSearch();
    this.closeFileVersions();
  }

  selectSearchResult(result: SearchEntriesItemDto) {
    if (!this.allVersionResults() || this.isSearching() || this.#searchContext !== this.#currentSearchContext()) return;
    if (!this.searchResults().includes(result) || !result.Path) return;
    // Version numbers are relative to the newest backup and can shift while searching.
    // Match the immutable backup timestamp instead of trusting the result's version number.
    const timestamp = Date.parse(result.Time);
    const option = this.versionOptions().find((x) => Number.isFinite(timestamp) && Date.parse(x.Time) === timestamp);
    if (!option) {
      this.unavailableVersion.set(true);
      return;
    }
    this.abortLoading$.next(true);
    this.selectOption.set(option.Version.toString());
    const path = result.IsDirectory && !/[\\/]$/.test(result.Path) ? result.Path + '/' : result.Path;
    this.selectedFilesField().value.set(path);
    this.clearSearch();
  }

  #resetSearch() {
    this.#searchSubscription?.unsubscribe();
    this.#searchContext = null;
    this.searchPages.set(0);
    this.searchPage.set(0);
    this.searchError.set(false);
    this.unavailableVersion.set(false);
    this.searchResults.set([]);
    this.searchParentMetadata.set({});
    this.hasSearched.set(false);
  }

  clearSearch() {
    this.#resetSearch();
    this.searchQuery.set('');
  }
}
