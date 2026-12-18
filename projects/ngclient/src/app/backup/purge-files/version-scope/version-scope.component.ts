import { UiDatePipe } from '../../../core/pipes/ui-date.pipe';
import { ChangeDetectionStrategy, Component, inject, linkedSignal, signal } from '@angular/core';
import { disabled, form, FormField } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCheckbox } from '@ship-ui/core/ship-checkbox';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipRadio } from '@ship-ui/core/ship-radio';
import { defer, finalize } from 'rxjs';
import { ConfirmDialogComponent } from '../../../core/components/confirm-dialog/confirm-dialog.component';
import { getAppName } from '../../../core/functions/app-name';
import { toRequestSelection } from '../../../core/functions/selection-filters';
import { DuplicatiServer } from '../../../core/openapi';
import { BytesPipe } from '../../../core/pipes/byte.pipe';
import { SysinfoState } from '../../../core/states/sysinfo.state';
import { PurgeFilesState } from '../purge-files.state';

@Component({
  selector: 'app-purge-version-scope',
  imports: [UiDatePipe, ShipAlert, ShipButton, ShipCheckbox, ShipIcon, ShipRadio, BytesPipe, FormField],
  templateUrl: './version-scope.component.html',
  styleUrl: './version-scope.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class PurgeVersionScopeComponent {
  /** The name of the application, shown in the texts of the page */
  appName = getAppName();

  #state = inject(PurgeFilesState);
  #dupServer = inject(DuplicatiServer);
  #sysinfo = inject(SysinfoState);
  #dialog = inject(ShipDialogService);
  #router = inject(Router);
  #route = inject(ActivatedRoute);

  versions = this.#state.versions;
  versionScope = this.#state.versionScope;
  versionScopeField = form(this.versionScope);
  specificVersions = this.#state.specificVersions;
  specificVersionsForm = form(
    linkedSignal(() =>
      Object.fromEntries(this.versions().map(({ Version }) => [String(Version), this.isVersionSelected(Version)]))
    )
  );
  selectedVersion = this.#state.selectedVersion;
  selectedVersionItem = this.#state.selectedVersionItem;
  selectedPathsArray = this.#state.selectedPathsArray;
  selectedCount = this.#state.selectedCount;
  performCompact = this.#state.performCompact;
  canSuppressCompact = this.#sysinfo.hasV2PurgeFilesSuppressCompact;
  isPurging = signal(false);
  compactField = form(this.performCompact, (field) => disabled(field, () => this.isPurging()));

  isVersionSelected(version: number) {
    return this.specificVersions().includes(version);
  }

  toggleVersion(version: number, checked: boolean) {
    this.specificVersions.update((versions) =>
      checked ? [...versions, version] : versions.filter((x) => x !== version)
    );
  }

  /** Without Paths the server reads Filters as the paths to purge, as older servers do */
  #purgeSelection(entries: string[]) {
    const { paths, filters } = toRequestSelection(entries, this.#sysinfo.hasSelectionFilters());
    return filters.length > 0 ? { Paths: paths, Filters: filters } : { Filters: paths };
  }

  goBack() {
    this.#router.navigate(['../select-files'], { relativeTo: this.#route });
  }

  purgeFiles() {
    const paths = this.selectedPathsArray();
    if (paths.length === 0) return;

    const scope = this.versionScope();
    const versions =
      scope === 'all' ? null : scope === 'current' ? [parseInt(this.selectedVersion()!)] : this.specificVersions();

    if (versions !== null && versions.length === 0) return;

    // Servers without the extension always compact, so the field is left out for them
    const suppressCompact = this.canSuppressCompact() ? { SuppressCompact: !this.performCompact() } : {};
    const count = this.selectedCount();
    const versionText =
      scope === 'all'
        ? $localize`all versions`
        : scope === 'current'
          ? $localize`version ${this.selectedVersion()}`
          : $localize`version(s) ${versions!.join(', ')}`;

    this.#dialog.open(ConfirmDialogComponent, {
      data: {
        title: $localize`Confirm removal`,
        message: $localize`Are you sure you want to remove ${count} file(s) from ${versionText}? This cannot be undone.`,
        confirmText: $localize`Remove files`,
        cancelText: $localize`Cancel`,
      },
      closed: (res) => {
        if (!res) return;
        this.isPurging.set(true);
        defer(() =>
          this.#dupServer.postApiV2BackupPurgeFiles({
            body: {
              BackupId: this.#state.backupId()!,
              ...this.#purgeSelection(paths),
              Versions: versions,
              ...suppressCompact,
            },
          })
        )
          .pipe(finalize(() => this.isPurging.set(false)))
          .subscribe({
            next: () => {
              this.#router.navigate(['/']);
            },
            error: (err) => {
              this.#dialog.open(ConfirmDialogComponent, {
                data: {
                  title: $localize`Failed to remove files`,
                  message: err.message ?? $localize`Unknown error`,
                  confirmText: $localize`OK`,
                  cancelText: undefined,
                },
              });
            },
          });
      },
    });
  }
}
