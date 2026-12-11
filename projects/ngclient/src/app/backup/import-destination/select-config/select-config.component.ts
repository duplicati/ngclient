import { KeyboardActionDirective } from '../../../core/directives/keyboard-action.directive';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ShipAlertService } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCard } from '@ship-ui/core/ship-card';
import { ShipCheckbox } from '@ship-ui/core/ship-checkbox';
import { ShipChip } from '@ship-ui/core/ship-chip';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { defer, forkJoin, map } from 'rxjs';
import { DuplicatiServer, RestoreTaskConfigElementDto } from '../../../core/openapi';
import { AsyncOperation } from '../../../core/signals/async-operation';
import { BytesPipe } from '../../../core/pipes/byte.pipe';
import { LastRunPipe } from '../../../core/pipes/last-run.pipe';
import { RelativeTimePipe } from '../../../core/pipes/relative-time.pipe';
import { BackupDraft, BackupsState } from '../../../core/states/backups.state';
import { getBackendIcon, getBackendType } from '../../destination/destination.config-utilities';
import { ImportTrustBannerComponent } from '../../import/import-trust-banner.component';
import { findImportedConfigNotices, ImportedConfigNotice } from '../../import/imported-config-notices';
import { ImportedConfigNoticesComponent } from '../../import/imported-config-notices.component';
import { ImportDestinationState } from '../import-destination.state';

type ConfigOption = RestoreTaskConfigElementDto & {
  Selected: boolean;
};

@Component({
  selector: 'app-import-destination-select-config',
  imports: [
    KeyboardActionDirective,
    ShipButton,
    ShipCard,
    ShipToggle,
    ShipCheckbox,
    FormField,
    ShipProgressBar,
    ShipTooltip,
    ShipIcon,
    BytesPipe,
    LastRunPipe,
    RelativeTimePipe,
    ShipChip,
    ShipFormField,
    ImportTrustBannerComponent,
    ImportedConfigNoticesComponent,
  ],
  templateUrl: './select-config.component.html',
  styleUrl: './select-config.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class SelectConfigComponent implements OnInit {
  #importState = inject(ImportDestinationState);
  #dupServer = inject(DuplicatiServer);
  #router = inject(Router);
  #alertService = inject(ShipAlertService);
  #backupsState = inject(BackupsState);

  getBackendType = getBackendType;
  getBackendIcon = getBackendIcon;

  #load = new AsyncOperation<ConfigOption[]>();
  loadState = this.#load.state;
  isLoading = this.#load.pending;
  isImporting = signal(false);
  /** A direct import that has been read and waits for the user to continue, as it has something to show */
  pendingImport = signal<{
    selected: ConfigOption[];
    configs: { id: string | null; name: string | null; notices: ImportedConfigNotice[] }[];
  } | null>(null);
  configs = signal<ConfigOption[]>([]);
  configsForm = form(this.configs);
  selectionForm = form(signal({ saveNow: false, importMetadata: false, searchTerm: '' }));
  saveNow = this.selectionForm.saveNow().value;
  importMetadata = this.selectionForm.importMetadata().value;
  searchTerm = this.selectionForm.searchTerm().value;

  allSelected = computed(() => this.selectedItems().length === this.configs().length);
  noneSelected = computed(() => this.selectedItems().length === 0);
  configsSorted = computed(() => {
    const searchTerm = this.searchTerm().toLowerCase();
    return this.configs()
      .map((c, sourceIndex) => ({
        ...c,
        sourceIndex,
        Match: searchTerm ? c.Name?.toLowerCase().includes(searchTerm) : null,
      }))
      .sort((a, b) => (a.Name ?? '').localeCompare(b.Name ?? ''))
      .sort((a, b) => (a.Match === b.Match ? 0 : a.Match ? -1 : 1));
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.#load.destroy());
  }

  ngOnInit() {
    this.loadConfigurations();
  }

  loadConfigurations() {
    if (this.isLoading()) return;
    const id = this.#importState.temporaryBackupId();
    if (!id) {
      this.#router.navigate(['/backup/import-destination/destination']);
      return;
    }

    this.#load.run(
      () =>
        defer(() => this.#dupServer.postApiV1BackupByIdRestoreTaskConfig({ path: { id } })).pipe(
          map((result) =>
            result
              .map((item) => ({ ...item, Selected: result.length === 1 }))
              .sort((a, b) => (a.Name ?? '').localeCompare(b.Name ?? ''))
          )
        ),
      (options) => this.configs.set(options)
    );
  }

  toggleSelected(id: string | null) {
    this.configs.update((configs) => {
      return configs.map((c) => (c.BackupId === id ? { ...c, Selected: !c.Selected } : c));
    });
  }

  selectAll() {
    this.configs.update((configs) => {
      return configs.map((c) => ({ ...c, Selected: true }));
    });
  }

  selectNone() {
    this.configs.update((configs) => {
      return configs.map((c) => ({ ...c, Selected: false }));
    });
  }

  selectedItems = computed(() => {
    return this.configs().filter((c) => c.Selected);
  });

  import() {
    const selected = this.selectedItems();
    if (selected.length === 0 || this.isImporting() || this.pendingImport()) return;

    const isDirect = this.saveNow() || selected.length !== 1;
    if (!isDirect) {
      this.#import(selected, false);
      return;
    }

    // A direct import stores the backups without opening the editor, so the configurations are
    // read first. Reading the temporary copies runs and saves nothing on the server.
    this.isImporting.set(true);
    forkJoin(
      selected.map((item) =>
        defer(() => this.#dupServer.getApiV1BackupById({ path: { id: item.BackupId ?? '' } })).pipe(
          map((res) => ({ id: item.BackupId, name: item.Name, notices: findImportedConfigNotices(res.Backup) }))
        )
      )
    ).subscribe({
      next: (read) => {
        const withNotices = read.filter((x) => x.notices.length > 0);
        if (withNotices.length > 0) {
          this.isImporting.set(false);
          this.pendingImport.set({ selected, configs: withNotices });
          return;
        }
        this.#import(selected, true);
      },
      error: (err) => {
        this.isImporting.set(false);
        this.#importState.showErrorDialog($localize`Failed to read the configurations: ${err.message}`);
      },
    });
  }

  continueImport() {
    const pending = this.pendingImport();
    if (!pending || this.isImporting()) return;
    this.pendingImport.set(null);
    this.#import(pending.selected, true);
  }

  cancelPendingImport() {
    this.pendingImport.set(null);
  }

  #import(selected: ConfigOption[], isDirect: boolean) {
    const importMetadata = this.importMetadata();

    this.isImporting.set(true);

    const importNext = (index: number) => {
      if (index >= selected.length) {
        this.isImporting.set(false);
        this.#alertService.success($localize`Successfully imported ${selected.length} backup(s)`);
        this.#router.navigate(['/']);
        return;
      }

      const item = selected[index];

      defer(() =>
        this.#dupServer.postApiV1BackupByIdImportfromtemp({
          body: {
            BackupId: item.BackupId,
            ImportMetadata: importMetadata,
            Direct: isDirect,
          },
        })
      ).subscribe({
        next: (res) => {
          if (!isDirect) {
            this.isImporting.set(false);
            const draftId = this.#backupsState.addDraftBackup(res.data as BackupDraft);
            this.#router.navigate(['/backup-draft', draftId]);
          } else {
            this.configs.update((configs) => {
              return configs.filter((c) => c.BackupId !== item.BackupId);
            });
            importNext(index + 1);
          }
        },
        error: (err) => {
          this.isImporting.set(false);
          this.#importState.showErrorDialog(`Failed to import ${item.Name}: ${err.message}`);
        },
      });
    };

    importNext(0);
  }

  back() {
    this.#load.cancel();
    this.#router.navigate(['/backup/import-destination/encryption']);
  }
}
