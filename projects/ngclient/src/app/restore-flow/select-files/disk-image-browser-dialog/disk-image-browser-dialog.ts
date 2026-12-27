import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { Subscription } from 'rxjs';
import { ENVIRONMENT_TOKEN } from '../../../../environments/environment-token';
import { BytesPipe } from '../../../core/pipes/byte.pipe';
import { UiDatePipe } from '../../../core/pipes/ui-date.pipe';
import { getApiBase } from '../../../core/utils/proxy-config.util';

/** The backup version to browse */
export type DiskImageBrowserDialogData = {
  backupId: string;
  /** The time of the version, which identifies it even after newer backups */
  time: string;
};

export type DiskImagePartition = { Id: string; Label: string };

export type DiskImageEntry = {
  Record: number;
  ParentRecord: number;
  Name: string;
  IsDirectory: boolean;
  Size: number;
  LastModified: string;
};

/** A folder on the way from the root of the partition to the shown folder */
type FolderStep = { record: number | null; name: string };

type Envelope<T> = {
  Success: boolean;
  Error?: string | null;
  Data?: T | null;
  PageInfo?: { Page: number; PageSize: number; Total: number; Pages: number } | null;
};
/** Servers before this was added do not send WasInUse */
type FolderEnvelope = Envelope<DiskImageEntry[]> & { WasInUse?: boolean };
type ErrorDetails = { status?: number; error?: { Error?: unknown } | null };

/** The number of entries loaded at a time */
export const DISK_IMAGE_PAGE_SIZE = 200;

/**
 * Browses the files in a partition of a disk image backup and downloads single files,
 * without restoring the disk. The server reads the file system from the backup.
 */
@Component({
  selector: 'app-disk-image-browser-dialog',
  imports: [ShipAlert, ShipButton, ShipIcon, ShipProgressBar, BytesPipe, UiDatePipe],
  providers: [DecimalPipe],
  templateUrl: './disk-image-browser-dialog.html',
  styleUrl: './disk-image-browser-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiskImageBrowserDialog {
  #http = inject(HttpClient);
  #environment = inject(ENVIRONMENT_TOKEN);
  #destroyRef = inject(DestroyRef);
  #request?: Subscription;

  data = input<DiskImageBrowserDialogData>();
  closed = output<void>();

  pending = signal(false);
  error = signal<string | null>(null);
  partitions = signal<DiskImagePartition[] | null>(null);
  partition = signal<DiskImagePartition | null>(null);
  path = signal<FolderStep[]>([]);
  entries = signal<DiskImageEntry[]>([]);
  total = signal(0);
  downloading = signal<number | null>(null);
  /** True when the file system of the partition was in use during the backup */
  wasInUse = signal(false);

  #page = 0;

  hasMore = computed(() => this.entries().length < this.total());

  constructor() {
    effect(() => {
      const data = this.data();
      if (data) untracked(() => this.loadPartitions());
    });
    this.#destroyRef.onDestroy(() => this.#request?.unsubscribe());
  }

  #url(path: string) {
    return `${getApiBase()}${this.#environment.baseUrl}/v2/backup/disk-image/${path}`;
  }

  #snapshot() {
    const data = this.data()!;
    return { BackupId: data.backupId, SnapshotTime: data.time };
  }

  loadPartitions() {
    if (!this.data()) return;
    this.#start();
    this.#request = this.#http
      .post<Envelope<DiskImagePartition[]>>(this.#url('partitions'), this.#snapshot())
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (response) => {
          this.pending.set(false);
          if (!response.Success) return this.showError(response.Error);
          const partitions = response.Data ?? [];
          this.partitions.set(partitions);
          // With a single partition there is nothing to choose
          if (partitions.length === 1) this.openPartition(partitions[0]);
        },
        error: (error) => this.#fail(error),
      });
  }

  openPartition(partition: DiskImagePartition) {
    this.partition.set(partition);
    this.wasInUse.set(false);
    this.path.set([{ record: null, name: partition.Label }]);
    this.#loadFolder(false);
  }

  /** Goes back to the list of partitions */
  closePartition() {
    this.#request?.unsubscribe();
    this.pending.set(false);
    this.partition.set(null);
    this.wasInUse.set(false);
    this.path.set([]);
    this.entries.set([]);
    this.total.set(0);
    this.error.set(null);
  }

  openFolder(entry: DiskImageEntry) {
    if (!entry.IsDirectory || this.pending()) return;
    this.path.update((path) => [...path, { record: entry.Record, name: entry.Name }]);
    this.#loadFolder(false);
  }

  /** Goes to a folder on the current path */
  goTo(index: number) {
    if (this.pending() || index >= this.path().length - 1) return;
    this.path.update((path) => path.slice(0, index + 1));
    this.#loadFolder(false);
  }

  loadMore() {
    if (!this.pending() && this.hasMore()) this.#loadFolder(true);
  }

  #loadFolder(append: boolean) {
    const partition = this.partition();
    if (!partition) return;

    const page = append ? this.#page + 1 : 0;
    const folder = this.path().at(-1)?.record ?? null;
    this.#start();
    if (!append) {
      this.entries.set([]);
      this.total.set(0);
    }

    this.#request = this.#http
      .post<FolderEnvelope>(this.#url('folders'), {
        ...this.#snapshot(),
        PartitionId: partition.Id,
        FolderRecord: folder,
        Page: page,
        PageSize: DISK_IMAGE_PAGE_SIZE,
      })
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (response) => {
          this.pending.set(false);
          if (!response.Success) return this.showError(response.Error);
          this.#page = page;
          this.wasInUse.set(response.WasInUse ?? false);
          const items = response.Data ?? [];
          this.entries.update((current) => (append ? [...current, ...items] : items));
          this.total.set(response.PageInfo?.Total ?? items.length);
        },
        error: (error) => this.#fail(error),
      });
  }

  download(entry: DiskImageEntry) {
    const partition = this.partition();
    if (!partition || entry.IsDirectory || this.downloading() !== null) return;

    this.downloading.set(entry.Record);
    this.error.set(null);
    this.#http
      .post(
        this.#url('files/download'),
        {
          ...this.#snapshot(),
          PartitionId: partition.Id,
          ParentRecord: entry.ParentRecord,
          FileRecord: entry.Record,
          Name: entry.Name,
        },
        { observe: 'response', responseType: 'blob' }
      )
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (response) => void this.#save(response, entry.Name),
        error: (error) => {
          this.downloading.set(null);
          this.#fail(error, false);
        },
      });
  }

  async #save(response: HttpResponse<Blob>, name: string) {
    try {
      const blob = response.body;
      // A failure is sent as a JSON envelope with status 200, also for a download
      if (!blob || response.headers.get('Content-Type')?.includes('application/json')) {
        const envelope = blob ? (JSON.parse(await blob.text()) as Envelope<unknown>) : null;
        this.showError(envelope?.Error);
        return;
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      this.showError();
    } finally {
      this.downloading.set(null);
    }
  }

  #start() {
    this.#request?.unsubscribe();
    this.pending.set(true);
    this.error.set(null);
  }

  // The HTTP interceptor rethrows failures as { error: failure, message }, and turns a
  // 200 response with Success: false into such a failure, so unwrap it first
  #fail(error: HttpErrorResponse | { error?: ErrorDetails }, stopPending = true) {
    if (stopPending) this.pending.set(false);
    const failure: ErrorDetails | undefined = error instanceof HttpErrorResponse ? error : error.error;
    const message = failure?.error?.Error;
    this.showError(
      failure?.status === 404
        ? $localize`This server cannot browse the files in disk image backups.`
        : typeof message === 'string'
          ? message
          : undefined
    );
  }

  showError(message?: string | null) {
    this.error.set(message || $localize`Could not read the disk image.`);
  }

  downloadLabel(entry: DiskImageEntry) {
    return $localize`Download ${entry.Name}:name:`;
  }

  close() {
    this.#request?.unsubscribe();
    this.closed.emit();
  }
}
