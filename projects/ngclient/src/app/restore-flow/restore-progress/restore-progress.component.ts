import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCard } from '@ship-ui/core/ship-card';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipSpinner } from '@ship-ui/core/ship-spinner';
import { defer } from 'rxjs';
import LogsLiveComponent from '../../about/logs/logs-live/logs-live.component';
import { StatusBarState } from '../../core/components/status-bar/status-bar.state';
import { DuplicatiServer, GetTaskStateDto } from '../../core/openapi';
import { BytesPipe } from '../../core/pipes/byte.pipe';
import { ServerStateService } from '../../core/services/server-state.service';
import { ExtendedNotificationDto, NotificationsComponent } from '../../notifications/notifications.component';
import { RestoreFlowState } from '../restore-flow.state';

@Component({
  selector: 'app-restore-progress',
  imports: [
    LogsLiveComponent,
    ShipProgressBar,
    ShipSpinner,
    ShipIcon,
    ShipCard,
    ShipButton,
    RouterLink,
    NotificationsComponent,
    BytesPipe,
    DecimalPipe,
  ],
  templateUrl: './restore-progress.component.html',
  styleUrl: './restore-progress.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class RestoreProgressComponent implements OnInit {
  #dupServer = inject(DuplicatiServer);
  #serverState = inject(ServerStateService);
  #statusBarState = inject(StatusBarState);
  #restoreFlowState = inject(RestoreFlowState);
  #destroyRef = inject(DestroyRef);

  taskId = input.required<string>({ alias: 'taskid' });

  statusData = this.#statusBarState.statusData;
  backupId = this.#restoreFlowState.backupId;
  restoreResult = signal<'' | 'success' | 'error'>('');
  /** The restore this page shows, when it was started from the restore flow in this session */
  startedRestore = computed(() => {
    const started = this.#restoreFlowState.startedRestore();
    return started?.taskId === Number(this.taskId()) ? started : null;
  });
  #taskStarted: Date | null = null;
  lastRestoreStarted = computed(() => {
    if (this.#taskStarted) return this.#taskStarted;

    const lastRestoreStarted =
      this.#statusBarState.statusData()?.backup?.Backup?.Metadata?.['LastRestoreStarted'] ?? null;

    if (!lastRestoreStarted) return null;

    const lastRestoreStartedDate = this.fixDate(lastRestoreStarted);
    this.#taskStarted = lastRestoreStartedDate;
    return lastRestoreStartedDate;
  });

  notificationFilterPredicate = () => {
    const lastRestoreStarted = this.lastRestoreStarted();

    return {
      predicate: (x: ExtendedNotificationDto) => {
        return (
          (x.BackupID === this.#restoreFlowState.backupId() &&
            lastRestoreStarted &&
            lastRestoreStarted.getTime() <= new Date(x.Timestamp!).getTime()) ??
          false
        );
      },
    };
  };

  ngOnInit() {
    const taskid = Number(this.taskId());
    defer(() => this.#dupServer.getApiV1TaskByTaskid({ path: { taskid } }))
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (res) => {
          if (res.TaskStarted) this.#taskStarted = new Date(res.TaskStarted);
          if (!res.TaskFinished && res.ID) {
            this.#waitForTaskToComplete(res.ID);
            return;
          }
          this.#setTaskResult(res);
        },
        error: (err) => {
          console.error('Error fetching task:', err);
          this.restoreResult.set('error');
          alert('Failed to fetch task details. Please try again later.');
        },
      });
  }

  #waitForTaskToComplete(taskId: number) {
    this.#serverState
      .waitForTaskToComplete(taskId)
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe((res) => {
        this.#setTaskResult(res);
      });
  }

  #setTaskResult(task: GetTaskStateDto) {
    if (task.TaskFinished != null) {
      this.restoreResult.set(task.Status === 'Completed' && task.ErrorMessage == null ? 'success' : 'error');
    }
  }

  fixDate(date: string) {
    return new Date(
      `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(
        9,
        11
      )}:${date.slice(11, 13)}:${date.slice(13, 15)}Z`
    );
  }
}
