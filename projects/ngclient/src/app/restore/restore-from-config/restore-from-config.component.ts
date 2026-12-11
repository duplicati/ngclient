import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { NullableTextControl } from '../../backup/general/nullable-text-control';
import { ImportTrustBannerComponent } from '../../backup/import/import-trust-banner.component';
import { ImportedConfigNoticesComponent } from '../../backup/import/imported-config-notices.component';
import { findImportedConfigNotices, ImportedConfigNotice } from '../../backup/import/imported-config-notices';
import { Router, RouterLink } from '@angular/router';
import { ShipFileUpload } from '@ship-ui/core/ship-file-upload';
import { ShipAlertService } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { defer, EMPTY, finalize, map, of, switchMap } from 'rxjs';
import { BackupAndScheduleInputDto, DuplicatiServer } from '../../core/openapi';
import { BackupDraft } from '../../core/states/backups.state';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { RestoreDraftsState } from '../restore-drafts.state';

type PendingRestore = { draft: BackupAndScheduleInputDto; notices: ImportedConfigNotice[] };

@Component({
  selector: 'app-restore-from-config',
  imports: [
    FormField,
    NullableTextControl,
    RouterLink,
    ShipFileUpload,
    ShipFormField,
    ShipIcon,
    ShipButton,
    ImportTrustBannerComponent,
    ImportedConfigNoticesComponent,
  ],
  templateUrl: './restore-from-config.component.html',
  styleUrl: './restore-from-config.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class RestoreFromConfigComponent {
  #shipAlertService = inject(ShipAlertService);
  #dupServer = inject(DuplicatiServer);
  #router = inject(Router);
  #restoreDrafts = inject(RestoreDraftsState);
  #hasSyncRestore = inject(SysinfoState).hasSyncRestore;

  isRestoring = signal(false);
  isSecureFile = signal(false);

  importForm = form(
    signal<{
      config: string | null;
      cmdline: boolean | null;
      importMetadata: boolean | null;
      direct: boolean | null;
      passphrase: string | null;
    }>({ config: '', cmdline: false, importMetadata: false, direct: false, passphrase: '' })
  );

  selectedFile = signal<File[]>([]);
  #reader: FileReader | null = null;
  #selection = 0;

  /** A configuration that has been read and is waiting for the user to continue, as it has something to show */
  pendingRestore = signal<PendingRestore | null>(null);

  onFileDropped(files: File[]) {
    const file = files[0];
    this.selectedFile.set(file ? [file] : []);
    // A file that is still being read must not replace the new selection when it finishes
    this.#reader = null;
    this.#selection++;
    this.pendingRestore.set(null);
    this.importForm.config().value.set('');

    if (!file) {
      this.isSecureFile.set(false);
      return;
    }

    const reader = new FileReader();
    this.#reader = reader;

    this.isSecureFile.set(file.type !== 'application/json');

    reader.onload = () => {
      if (this.#reader !== reader) return;
      this.#reader = null;
      this.importForm.config().value.set(this.#arrayBufferToBase64(reader.result as ArrayBuffer));
    };
    reader.readAsArrayBuffer(file);
  }

  #arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    let binary = '';

    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }

    return btoa(binary);
  }

  submit() {
    const selection = this.#selection;
    const pending = this.pendingRestore();
    this.isRestoring.set(true);

    // Reading the configuration runs nothing on the server. The restore pages do, as they list the
    // versions right away, so a configuration with something to show stops here first.
    const read$ = pending
      ? of(pending)
      : defer(() => this.#dupServer.postApiV1BackupsImport({ body: this.importForm().value() })).pipe(
          map((res): PendingRestore => {
            const data = res.data as BackupDraft;
            if (data.Backup?.OperationType === 'Sync' && !this.#hasSyncRestore()) {
              throw new Error($localize`Sync jobs cannot be restored.`);
            }
            return { draft: { Backup: data.Backup }, notices: findImportedConfigNotices(data.Backup) };
          })
        );

    read$
      .pipe(
        switchMap((restore) => {
          // Another file was chosen while this one was being read
          if (selection !== this.#selection) return EMPTY;
          if (!pending && restore.notices.length > 0) {
            this.pendingRestore.set(restore);
            return EMPTY;
          }

          return defer(() =>
            this.#dupServer.postApiV1Backups({ body: restore.draft, query: { temporary: true } })
          ).pipe(map((res) => ({ id: res.ID, notices: restore.notices })));
        }),
        finalize(() => this.isRestoring.set(false))
      )
      .subscribe({
        next: ({ id, notices }) => {
          this.#restoreDrafts.remember(id);
          this.#restoreDrafts.setImportNotices(id, notices);
          this.#router.navigate(['/restore-draft', id]);
        },
        error: (err) => {
          this.#shipAlertService.error(err.message);
        },
      });
  }
}
