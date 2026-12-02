import { UiDatePipe } from '../../../core/pipes/ui-date.pipe';
import { JsonPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { defer, map } from 'rxjs';
import { downloadJson, logFileName } from '../../../core/functions/download-json';
import { DuplicatiServer } from '../../../core/openapi';

type RemoteLogEntry = {
  ID: number;
  OperationID: number;
  Timestamp: number;
  Operation: string;
  Path: string;
  Data: string | null;
};

type RemoteLogEntryEvaluated = {
  id: number;
  operationId: number;
  timestamp: number;
  operation: string;
  path: string;
  data: unknown;
  rawData?: string;
  // The row exactly as the server returned it, written to the downloaded file
  raw: RemoteLogEntry;
};

@Component({
  selector: 'app-remote-log',
  imports: [JsonPipe, ShipProgressBar, ShipIcon, UiDatePipe, ShipButton],
  templateUrl: './remote-log.component.html',
  styleUrl: './remote-log.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RemoteLogComponent {
  #dupServer = inject(DuplicatiServer);

  backupId = input.required<string>();

  openEntry = signal<number | null>(null);
  pagination = signal({
    offset: 0,
    pagesize: 100,
  });

  copiedFromIndex = signal<number | null>(null);

  resource = rxResource({
    params: () => ({ id: this.backupId()!, ...this.pagination() }),
    stream: ({ params }) =>
      defer(() =>
        this.#dupServer.getApiV1BackupByIdRemotelog({ path: { id: params.id }, query: { pagesize: 100 } })
      ).pipe(
        map((x) => {
          return (x as RemoteLogEntry[]).map((y): RemoteLogEntryEvaluated => {
            let data: unknown = null;
            let rawData: string | undefined;
            if (typeof y.Data === 'string') {
              try {
                data = JSON.parse(y.Data);
              } catch {
                // Failed remote operations can record an exception instead of JSON.
                rawData = y.Data;
              }
            }
            return {
              id: y.ID,
              operationId: y.OperationID,
              timestamp: y.Timestamp * 1000,
              operation: y.Operation,
              path: y.Path,
              data,
              rawData,
              raw: y,
            };
          });
        })
      ),
  });

  /** Saves the loaded entries, as the server returned them, to a JSON file */
  downloadLog() {
    if (!this.resource.hasValue()) return;
    downloadJson(
      this.resource.value().map((x) => x.raw),
      logFileName('remote-log', this.backupId())
    );
  }

  toggleOpenEntry(id: number) {
    if (this.openEntry() === id) {
      this.openEntry.set(null);
      return;
    }

    this.openEntry.set(id);
  }

  copyToClipboard(data: unknown, index: number, rawData?: string) {
    const text = rawData ?? JSON.stringify(data, null, 2) ?? '';
    navigator.clipboard.writeText(text);

    this.copiedFromIndex.set(index);

    setTimeout(() => {
      this.copiedFromIndex.set(null);
    }, 3000);
  }
}
