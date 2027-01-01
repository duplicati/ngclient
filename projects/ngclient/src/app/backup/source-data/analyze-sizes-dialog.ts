import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ShipButton } from '@ship-ui/core/ship-button';
import { Subscription } from 'rxjs';
import { ENVIRONMENT_TOKEN } from '../../../environments/environment-token';
import { AnalyzeSizesResponseDto } from '../../core/openapi';
import { BytesPipe } from '../../core/pipes/byte.pipe';
import { getApiBase } from '../../core/utils/proxy-config.util';

export type AnalyzeSizesRequest = {
  sources: string[];
  filters: string[];
  options: Record<string, string>;
};

type SizeTotals = { fileCount: number; fileSize: number };
type ExtensionSize = SizeTotals & { extension: string };
type Analysis = SizeTotals & { extensions: ExtensionSize[] };
type ErrorDetails = { status?: number; error?: { Error?: unknown; error?: unknown } | null };
type Response = { success: boolean; error?: string; data?: Analysis } | AnalyzeSizesResponseDto;

export type AnalyzeSizesDialogData = {
  request: () => AnalyzeSizesRequest;
  exclude: (extension: string) => void;
};

@Component({
  selector: 'app-analyze-sizes-dialog',
  imports: [ShipButton, BytesPipe, DecimalPipe],
  templateUrl: './analyze-sizes-dialog.html',
  styleUrl: './analyze-sizes-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnalyzeSizesDialog {
  #http = inject(HttpClient);
  #environment = inject(ENVIRONMENT_TOKEN);
  #destroyRef = inject(DestroyRef);
  #request?: Subscription;

  data = input<AnalyzeSizesDialogData>();
  closed = output<void>();
  pending = signal(false);
  error = signal<string | null>(null);
  result = signal<Analysis | null>(null);
  excluded = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      const data = this.data();
      if (data) untracked(() => this.analyze());
    });
  }

  analyze() {
    const data = this.data();
    if (!data || this.pending()) return;

    this.pending.set(true);
    this.error.set(null);
    this.result.set(null);
    this.excluded.set(new Set());
    // The generated client converts HTTP to a promise. Keep the HTTP subscription cancellable.
    this.#request = this.#http
      .post<Response>(`${getApiBase()}${this.#environment.baseUrl}/v2/filesystem/analyze-sizes`, data.request())
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (response) => {
          this.pending.set(false);
          if ('Success' in response) {
            const data = response.Data;
            if (!response.Success || !data) {
              this.showError(response.Error ?? undefined);
              return;
            }
            this.showResult({
              fileCount: data.FileCount ?? 0,
              fileSize: data.FileSize ?? 0,
              extensions: (data.Extensions ?? []).map((row) => ({
                extension: row.Extension ?? '',
                fileCount: row.FileCount ?? 0,
                fileSize: row.FileSize ?? 0,
              })),
            });
          } else if (response.success && response.data) {
            this.showResult(response.data);
          } else {
            this.showError(response.error);
          }
        },
        // The HTTP interceptor rethrows failures as { error: failure, message }, and turns a
        // 200 response with Success: false into such a failure, so unwrap it first
        error: (error: HttpErrorResponse | { error?: ErrorDetails }) => {
          this.pending.set(false);
          const failure: ErrorDetails | undefined = error instanceof HttpErrorResponse ? error : error.error;
          const message = failure?.error?.Error ?? failure?.error?.error;
          this.showError(
            failure?.status === 404
              ? $localize`This server does not support source size analysis.`
              : typeof message === 'string'
                ? message
                : undefined
          );
        },
      });
  }

  protected showResult(data: Analysis) {
    this.result.set({ ...data, extensions: [...data.extensions].sort((a, b) => b.fileSize - a.fileSize) });
  }

  protected showError(message?: string) {
    this.error.set(message || $localize`Could not analyze source sizes.`);
  }

  exclude(extension: string) {
    if (!extension || this.excluded().has(extension)) return;
    this.data()?.exclude(extension);
    this.excluded.update((previous) => new Set([...previous, extension]));
  }

  excludeLabel(extension: string) {
    return $localize`Exclude ${extension}:extension: files`;
  }

  close() {
    this.#request?.unsubscribe();
    this.closed.emit();
  }
}
