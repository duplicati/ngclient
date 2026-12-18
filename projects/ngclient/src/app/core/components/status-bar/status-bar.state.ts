import { formatNumber } from '@angular/common';
import { computed, DestroyRef, effect, inject, Injectable, LOCALE_ID, signal, untracked } from '@angular/core';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { catchError, defer, EMPTY, finalize, map, merge, of, Subscription, switchMap } from 'rxjs';
import { resolveStatusText, STATUS_STATES } from '../../constants/status-states.constant';
import {
  DuplicatiServer,
  GetApiV1ProgressstateResponse,
  GetApiV1TaskByTaskidResponse,
  Int64StringTuple,
  ServerStatusDto,
} from '../../openapi';
import { BytesPipe } from '../../pipes/byte.pipe';
import { ServerStateService } from '../../services/server-state.service';
import { Backup, BackupsState } from '../../states/backups.state';
import { SysinfoState } from '../../states/sysinfo.state';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog.component';
type Task = GetApiV1TaskByTaskidResponse;

export type Status = GetApiV1ProgressstateResponse & {
  task?: Task | null;
  backup?: Backup | null;
};

export type StatusWithContent = Status & {
  progress: number;
  statusText: string;
  fileStatusText: string;
  fileCountProgressText: string;
  actionText: string;
};

/** A task the server is running, and the backup it runs for */
export type ActiveTaskRef = { taskId: number; backupId: string | null };

/** A running task with its name, and its progress or null while the progress has not been read */
export type TaskStatus = ActiveTaskRef & { name: string; status: StatusWithContent | null };

/** The server state of a server that can run more than one task at a time */
type ServerStateWithTasks = ServerStatusDto & { ActiveTasks?: Int64StringTuple[] | null };

/**
 * Reads the running tasks in the order they started.
 * A server that runs one task at a time does not send `ActiveTasks`, so its `ActiveTask` is the only one.
 */
export function toActiveTasks(state: ServerStateWithTasks | null | undefined): ActiveTaskRef[] {
  const listed = Array.isArray(state?.ActiveTasks) && state.ActiveTasks.length > 0 ? state.ActiveTasks : null;
  const tuples = listed ?? (state?.ActiveTask ? [state.ActiveTask] : []);
  const seen = new Set<number>();

  return tuples.flatMap((tuple) => {
    const taskId = tuple?.Item1;
    if (taskId == null || seen.has(taskId)) return [];
    seen.add(taskId);
    const backupId = tuple.Item2 == null || tuple.Item2 === '' ? null : String(tuple.Item2);
    return [{ taskId, backupId }];
  });
}

const sameTasks = (a: ActiveTaskRef[], b: ActiveTaskRef[]) =>
  a.length === b.length && a.every((task, i) => task.taskId === b[i].taskId && task.backupId === b[i].backupId);

/** The options for reading the progress of one task; the generated client predates the `taskid` parameter */
const progressOfTask = (taskid: number) =>
  ({ query: { taskid } }) as unknown as Parameters<DuplicatiServer['getApiV1Progressstate']>[0];

@Injectable({
  providedIn: 'root',
})
export class StatusBarState {
  #destroyRef = inject(DestroyRef);
  #bytesPipe = inject(BytesPipe);
  #locale = inject(LOCALE_ID);
  #dupServer = inject(DuplicatiServer);
  #backupState = inject(BackupsState);
  #serverState = inject(ServerStateService);
  #dialog = inject(ShipDialogService);
  #sysinfo = inject(SysinfoState);
  #isFetching = signal(false);
  #statusData = signal<StatusWithContent | null>(null);

  statusData = this.#statusData.asReadonly();

  lastState: ServerStatusDto | null = null;
  serverState = computed(() => {
    const serverState = this.#serverState.serverState();

    if (!serverState) return this.lastState;

    serverState.ProposedSchedule =
      serverState.ProposedSchedule?.map((x) => ({
        ...x,
        backup: x.Item1 ? this.#backupState.getBackupById(x.Item1) : null,
      })) ?? null;

    this.lastState = serverState;

    return serverState;
  });

  hasProgressOnWebsocket = computed(
    () => this.#sysinfo.hasProgressSubscribeOption() && this.#serverState.getConnectionMethod() === 'websocket'
  );

  clientIsRunning = computed(() => this.serverState()?.ProgramState === 'Running');

  runningBackupId = computed(() => {
    const data = this.statusData();
    const isActive = !!(this.serverState()?.ActiveTask && data?.task?.Status && data?.task?.Status !== 'Completed');
    return isActive ? (data?.BackupID ?? null) : null;
  });

  /** Every running task, in the order they started; the first is `ActiveTask` */
  activeTasks = computed(() => toActiveTasks(this.serverState()), { equal: sameTasks });

  /** True when the server runs more than one task at the same time */
  hasConcurrentTasks = computed(() => this.activeTasks().length > 1);

  #otherStatuses = signal<ReadonlyMap<number, StatusWithContent>>(new Map());

  /** Every running task with its progress. The first task's progress is `statusData` */
  taskStatuses = computed<TaskStatus[]>(() => {
    const primary = this.statusData();
    const others = this.#otherStatuses();

    return this.activeTasks().map((task, i) => {
      const isPrimary = primary != null && (primary.TaskID === task.taskId || (i === 0 && primary.TaskID == null));
      const status = isPrimary ? primary : (others.get(task.taskId) ?? null);
      const backupName = task.backupId ? this.#backupState.getBackupById(task.backupId)?.Backup?.Name : null;
      return { ...task, name: backupName || status?.actionText || $localize`Running task`, status };
    });
  });

  /** The backups with a running task */
  runningBackupIds = computed(() => {
    const ids = new Set<string>();
    const primary = this.runningBackupId();
    if (primary != null) ids.add(String(primary));
    if (this.hasConcurrentTasks()) {
      for (const task of this.activeTasks()) if (task.backupId) ids.add(task.backupId);
    }
    return ids;
  });

  /** The progress of the task running for a backup, or null when none is running or it has not been read */
  statusForBackup(backupId: string | number | null | undefined): StatusWithContent | null {
    if (backupId == null) return null;
    const id = String(backupId);
    const primary = this.runningBackupId();
    if (primary != null && String(primary) === id) return this.statusData();
    if (!this.hasConcurrentTasks()) return null;

    return this.taskStatuses().find((task) => task.backupId === id)?.status ?? null;
  }

  /** The task running for a backup; with one task, it is the active task */
  taskIdForBackup(backupId: string | number | null | undefined): number | null {
    if (!this.hasConcurrentTasks()) return this.serverState()?.ActiveTask?.Item1 ?? null;
    if (backupId == null) return null;

    return this.activeTasks().find((task) => task.backupId === String(backupId))?.taskId ?? null;
  }

  isResuming = signal<boolean>(false);
  isFetching = this.#isFetching.asReadonly();
  connectionStatus = this.#serverState.connectionStatus;
  pollingInterval: number | undefined;
  #activeTaskId: number | null = null;
  #progressRequest: Subscription | null = null;
  #concurrentPollingInterval: ReturnType<typeof setInterval> | undefined;
  #concurrentRequest: Subscription | null = null;
  #readingTasksById = false;
  #syncedTasks: ActiveTaskRef[] = [];

  constructor() {
    this.#destroyRef.onDestroy(() => {
      this.stopPollingProgress();
      this.#stopConcurrentPolling();
    });
  }

  #serverStateEffect = effect(() => {
    const serverState = this.#serverState.serverState();
    if (!serverState?.ActiveTask) this.#backupState.getBackups(true);

    // A new task must not show the previous task's final state while its first progress fetch is pending
    const activeTaskId = serverState?.ActiveTask?.Item1 ?? null;
    if (activeTaskId !== this.#activeTaskId) {
      this.#cancelProgressRequest();
      this.#activeTaskId = activeTaskId;
      if (activeTaskId !== null) this.#statusData.set(null);
    }

    if (this.hasProgressOnWebsocket()) {
      this.stopPollingProgress();
      this.#serverState.subscribe('progress');
      this.#serverState.subscribe('taskqueue');
    } else if (serverState?.ActiveTask && this.pollingInterval === undefined) {
      this.startPollingProgress();
    } else if (!serverState?.ActiveTask) {
      this.stopPollingProgress();
    }

    // After the reset above, so a progress read for the new first task is not cleared by it
    const tasks = this.activeTasks();
    const isPushed = this.hasProgressOnWebsocket();
    untracked(() => this.#syncConcurrentProgress(tasks, isPushed));
  });

  // The server pushes the progress of every running task with its task id, so on the progress subscription each
  // task is read by its id only once, when the running tasks change, to show it before its next push.
  // Without the subscription, the progress endpoint without a task id reports the task that started last, so each
  // task is read by its id on an interval. When only one is left, it may not be the one that started last, so the
  // reads by id go on until no task runs.
  #syncConcurrentProgress(tasks: ActiveTaskRef[], isPushed: boolean) {
    const changed = tasks !== this.#syncedTasks;
    this.#syncedTasks = tasks;

    if (changed) {
      const ids = new Set(tasks.map((task) => task.taskId));
      const others = this.#otherStatuses();
      if ([...others.keys()].some((id) => !ids.has(id))) {
        this.#otherStatuses.set(new Map([...others].filter(([id]) => ids.has(id))));
      }
    }

    if (tasks.length > 1) this.#readingTasksById = true;
    else if (tasks.length === 0) this.#readingTasksById = false;

    if (!this.#readingTasksById) {
      this.#stopConcurrentPolling();
    } else if (!isPushed) {
      this.#startConcurrentPolling();
    } else {
      this.#stopConcurrentInterval();
      if (changed) this.#readConcurrentProgress(true);
    }
  }

  #progressStateEffect = effect(() => {
    const progressState = this.#serverState.progressState();
    const taskqueue = this.#serverState.taskQueueState();
    if (progressState) {
      const task = taskqueue?.find((x) => x.ID === progressState.TaskID) ?? null;
      const status = { ...progressState, task: task };
      untracked(() => {
        if (this.#isOtherActiveTask(progressState.TaskID)) this.#setOtherStatus(status);
        // While tasks are read by id, a task that is not running (one that has finished) must not replace them
        else if (!this.#isReadingTasksById() || this.#isActiveTask(progressState.TaskID))
          this.#onProgressStateFetched(status);
      });
    }
  });

  #isReadingTasksById() {
    return this.#readingTasksById;
  }

  #isActiveTask(taskId: number | null | undefined) {
    return taskId != null && this.activeTasks().some((x) => x.taskId === taskId);
  }

  /** True for a running task that is not the first one, whose progress is not `statusData` */
  #isOtherActiveTask(taskId: number | null | undefined) {
    const tasks = this.activeTasks();
    return tasks.length > 1 && taskId != null && taskId !== tasks[0].taskId && tasks.some((x) => x.taskId === taskId);
  }

  #setOtherStatus(status: Status) {
    const taskId = status.TaskID;
    if (taskId == null) return;
    const next = new Map(this.#otherStatuses());
    next.set(taskId, this.#toStatusWithContent(status));
    this.#otherStatuses.set(next);
  }

  #startConcurrentPolling() {
    if (this.#destroyRef.destroyed || this.#concurrentPollingInterval !== undefined) return;
    this.#readConcurrentProgress();
    this.#concurrentPollingInterval = setInterval(() => this.#readConcurrentProgress(), 1000);
  }

  #stopConcurrentInterval() {
    if (this.#concurrentPollingInterval !== undefined) clearInterval(this.#concurrentPollingInterval);
    this.#concurrentPollingInterval = undefined;
  }

  #stopConcurrentPolling() {
    this.#stopConcurrentInterval();
    this.#cancelConcurrentRequest();
  }

  #cancelConcurrentRequest() {
    const request = this.#concurrentRequest;
    this.#concurrentRequest = null;
    request?.unsubscribe();
  }

  /**
   * Reads the progress of every running task by its id.
   * @param restart True to replace a read that is in flight, as it is for tasks that have changed
   */
  #readConcurrentProgress(restart = false) {
    if (this.#destroyRef.destroyed) return;
    if (restart) this.#cancelConcurrentRequest();
    if (this.#concurrentRequest) return;
    const tasks = this.activeTasks();
    if (tasks.length === 0) return;

    const request = new Subscription();
    this.#concurrentRequest = request;
    const reads = tasks.map(({ taskId }) =>
      defer(() => this.#dupServer.getApiV1Progressstate(progressOfTask(taskId))).pipe(
        switchMap((progress) => {
          // A server that does not know the parameter answers with another task
          if (progress?.TaskID !== taskId) return EMPTY;
          return defer(() => this.#dupServer.getApiV1TaskByTaskid({ path: { taskid: taskId } })).pipe(
            map((task): Status => ({ ...progress, task: task ?? null }))
          );
        }),
        // A task that has just finished has no progress; the next server state removes it
        catchError(() => EMPTY)
      )
    );

    request.add(
      merge(...reads)
        .pipe(
          finalize(() => {
            if (this.#concurrentRequest !== request) return;
            this.#concurrentRequest = null;
          })
        )
        .subscribe((status) => {
          if (this.#concurrentRequest !== request) return;
          const current = this.activeTasks();
          if (current.length === 0) return;
          if (status.TaskID === current[0].taskId) this.#onProgressStateFetched(status);
          else if (this.#isOtherActiveTask(status.TaskID)) this.#setOtherStatus(status);
        })
    );
  }

  setConnectionMethod(method: 'websocket' | 'longpoll') {
    this.#serverState.setConnectionMethod(method);
  }

  startPollingProgress() {
    if (this.#destroyRef.destroyed || this.pollingInterval !== undefined) return;

    // If the server pushes progress updates via WebSocket, we don't need to poll
    if (this.hasProgressOnWebsocket()) {
      this.#serverState.subscribe('progress');
    } else {
      this.pollingInterval = setInterval(() => {
        this.#getProgressState();
      }, 1000);
    }
  }

  stopPollingProgress() {
    // The handle is reset so the next active task starts polling again
    if (this.pollingInterval !== undefined) clearInterval(this.pollingInterval);
    this.pollingInterval = undefined;
    this.#cancelProgressRequest();
  }

  #cancelProgressRequest() {
    const request = this.#progressRequest;
    this.#progressRequest = null;
    request?.unsubscribe();
    this.#isFetching.set(false);
  }

  fetchProgressState() {
    this.#getProgressState();
  }

  pauseResume() {
    this.isResuming.set(true);

    return defer(() => this.#dupServer.postApiV1ServerstateResume()).pipe(finalize(() => this.isResuming.set(false)));
  }

  resumeDialogCheck(cb: Function) {
    if (!this.clientIsRunning()) {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Server paused`,
          message: $localize`Server is currently paused. Do you want to resume now?`,
          confirmText: $localize`Resume`,
          cancelText: $localize`No, I'll resume later`,
        },
        closed: (res) => {
          if (!res) return;
          this.pauseResume().subscribe({
            next: () => {
              cb();
            },
          });
        },
      });

      return;
    }

    cb();
  }

  #getProgressState() {
    if (this.#destroyRef.destroyed || this.#progressRequest) return;

    const request = new Subscription();
    this.#progressRequest = request;
    const expectedTaskId = this.#serverState.serverState()?.ActiveTask?.Item1 ?? null;
    const usedWebsocket = this.hasProgressOnWebsocket();
    const isCurrent = () =>
      this.#progressRequest === request &&
      (this.#serverState.serverState()?.ActiveTask?.Item1 ?? null) === expectedTaskId &&
      this.hasProgressOnWebsocket() === usedWebsocket;
    this.#isFetching.set(true);
    request.add(
      defer(() => this.#dupServer.getApiV1Progressstate())
        .pipe(
          switchMap((x) => {
            if (!isCurrent()) return EMPTY;
            const taskId = x.TaskID ?? null;
            if (expectedTaskId !== null && taskId !== null && taskId !== expectedTaskId) return EMPTY;
            if (taskId === null) return of(x);

            return defer(() => this.#dupServer.getApiV1TaskByTaskid({ path: { taskid: taskId } })).pipe(
              map((res) => ({ ...x, task: res ?? null }))
            );
          }),
          finalize(() => {
            if (this.#progressRequest !== request) return;
            this.#progressRequest = null;
            request.unsubscribe();
            this.#isFetching.set(false);
          })
        )
        .subscribe({
          next: (res) => {
            if (!isCurrent()) return;
            this.#onProgressStateFetched(res);
            if (this.serverState()?.ActiveTask == null) {
              this.stopPollingProgress();
            }
          },
          error: (err) => {
            if (!isCurrent()) return;
            if (err.status === 404) {
              this.stopPollingProgress();
            }
          },
        })
    );
  }

  #onProgressStateFetched(status: Status) {
    this.#statusData.set(this.#toStatusWithContent(status));
  }

  #toStatusWithContent(status: Status): StatusWithContent {
    const taskId = status.TaskID ?? null;
    const backupId = status.BackupID ?? null;

    if (taskId !== null && backupId !== null) {
      status.backup = this.#backupState.getBackupById(backupId);
    }

    return {
      ...status,
      progress: this.#calculateProgress(status),
      statusText: this.#constructStatusText(status),
      fileStatusText: this.#constructFileStatus(status),
      fileCountProgressText: this.#constructFileCountProgress(status),
      actionText: status.backup?.Backup?.Name ?? $localize`Running task`,
    };
  }

  #calculateProgress(status: Status): number {
    let pg = -1;

    if (status.task && status) {
      if (
        status.Phase === 'Backup_ProcessingFiles' ||
        status.Phase === 'Restore_DownloadingRemoteFiles' ||
        status.Phase === 'Sync_ProcessingFiles'
      ) {
        if (status.StillCounting) {
          pg = 0;
        } else {
          const unaccountedbytes = status.CurrentFilecomplete ? 0 : status.CurrentFileoffset;
          const filesleft = status.TotalFileCount! - status.ProcessedFileCount!;
          const sizeleft = status.TotalFileSize! - status.ProcessedFileSize! - unaccountedbytes!;
          pg = status.TotalFileSize! > 0 ? (status.ProcessedFileSize! + unaccountedbytes!) / status.TotalFileSize! : 0;

          if (status.ProcessedFileCount === 0) {
            pg = 0;
          } else if (pg >= 0.9) {
            pg = 0.9;
          }
        }
      } else if (status.Phase === 'Sync_CountingFiles') {
        pg = 0;
      } else if (
        status.Phase === 'Backup_Finalize' ||
        status.Phase === 'Backup_WaitForUpload' ||
        status.Phase === 'Sync_WaitForUpload'
      ) {
        pg = 0.9;
      } else if (status.Phase === 'Backup_Delete' || status.Phase === 'Backup_Compact') {
        // A server that reports compact progress puts it between 0.95 and 0.98
        const reported = status.OverallProgress ?? 0;
        pg = Number.isFinite(reported) ? Math.min(0.98, Math.max(0.95, reported)) : 0.95;
      } else if (status.Phase === 'Backup_VerificationUpload' || status.Phase === 'Backup_PostBackupVerify') {
        pg = 0.98;
      } else if (status.Phase === 'Backup_Complete' || status.Phase === 'Sync_Complete') {
        pg = 1;
      } else if (status.Phase === 'Backup_RemoteSynchronization') {
        pg = status.OverallProgress! > 0 ? status.OverallProgress! : 0;
      } else if (status.OverallProgress! > 0) {
        pg = status.OverallProgress!;
      }
    }

    return pg;
  }

  #constructSpeedText(status: Status): string {
    const aggregateSpeed =
      (status.ActiveTransfers ?? []).map((x) => x.BackendSpeed).reduce((acc, curr) => (acc ?? 0) + (curr ?? 0), 0) ??
      -1;

    const speed = aggregateSpeed <= 0 ? status.BackendSpeed : aggregateSpeed;
    return (speed ?? -1) < 0 ? '' : ` at ${this.#bytesPipe.transform(speed)}/s`;
  }

  #constructFileStatus(status: Status): string {
    if (!status.CurrentFilename) return '';
    const fileOffset = status.CurrentFileoffset ?? 0;
    const fileSize = status.CurrentFilesize ?? 0;
    const fileName =
      status.CurrentFilename.length > 42 ? '...' + status.CurrentFilename.slice(-42) : status.CurrentFilename;

    if (fileSize <= 0)
      return $localize`${fileName} | File processed: ${this.#bytesPipe.transform(fileOffset)}/${this.#bytesPipe.transform(fileSize)}`;

    const percentage = ((fileOffset / fileSize) * 100).toFixed(1);

    return $localize`${fileName} | File processed: ${this.#bytesPipe.transform(fileOffset)}/${this.#bytesPipe.transform(fileSize)} - ${percentage}%`;
  }

  #constructFileCountProgress(status: Status): string {
    return $localize`Files processed ${this.#formatCount(status.ProcessedFileCount)}/${this.#formatCount(status.TotalFileCount)}`;
  }

  #formatCount(count: number | null | undefined): string {
    return count == null || !Number.isFinite(count) ? `${count}` : formatNumber(count, this.#locale, '1.0-0');
  }

  #constructStatusText(status: Status): string {
    let text = 'Running …';

    if (status.task && status) {
      text = resolveStatusText(status.Phase, 'Running …');

      // If there is nothing to process, just return the base text
      // This happens during the initial phases of a backup/restore
      if (status.TotalFileCount === 0) return text;

      if (
        status.Phase === 'Backup_ProcessingFiles' ||
        status.Phase === 'Restore_DownloadingRemoteFiles' ||
        status.Phase === 'Sync_ProcessingFiles' ||
        status.Phase === 'Sync_CountingFiles'
      ) {
        if (status.StillCounting || status.Phase === 'Sync_CountingFiles') {
          text = `Counting (${this.#formatCount(status.TotalFileCount)} files found, ${this.#bytesPipe.transform(status.TotalFileSize)})`;
        } else {
          const unaccountedbytes = status.CurrentFilecomplete ? 0 : status.CurrentFileoffset;
          const filesleft = Math.max(0, status.TotalFileCount! - status.ProcessedFileCount!);
          const sizeleft = Math.max(0, status.TotalFileSize! - status.ProcessedFileSize! - unaccountedbytes!);
          const restoringText = status.Phase === 'Restore_DownloadingRemoteFiles' ? 'Restoring: ' : '';
          const speedTxt = this.#constructSpeedText(status);

          const isProcessing = status.Phase === 'Backup_ProcessingFiles' || status.Phase === 'Sync_ProcessingFiles';
          const hasTransfers = (status.ActiveTransfers?.length ?? 0) > 0 || (status.BackendSpeed ?? -1) > 0;

          if (isProcessing && filesleft === 0) {
            // All files are handed off, but processing can continue without any upload in flight.
            // Only call it an upload when a transfer is active; otherwise keep the phase text,
            // which is what the status page shows.
            if (hasTransfers || (status.BackendIsBlocking ?? false)) text = `Completing upload ${speedTxt}`;
          } else if (status.BackendIsBlocking ?? false) text = `Waiting for transfers ${speedTxt}`;
          else
            text = `${restoringText}${this.#formatCount(filesleft)} files (${this.#bytesPipe.transform(sizeleft)}) to go ${speedTxt}`;
        }
      } else if (status.Phase === 'Backup_WaitForUpload' || status.Phase === 'Sync_WaitForUpload') {
        const speedTxt = this.#constructSpeedText(status);
        if (speedTxt !== '') text = `Waiting for upload to finish ${speedTxt}`;
      } else if (status.Phase === 'Backup_RemoteSynchronization') {
        const destCount = status.RemoteSyncDestinationCount ?? 0;
        const destIndex = status.RemoteSyncDestinationIndex ?? 0;
        const destLabel = destCount > 1 ? ` (${destIndex}/${destCount})` : '';
        if (status.TotalFileCount! > 0) {
          const filesleft = Math.max(0, status.TotalFileCount! - status.ProcessedFileCount!);
          const sizeleft = Math.max(0, status.TotalFileSize! - status.ProcessedFileSize!);
          const speedTxt = this.#constructSpeedText(status);
          text = `Synchronizing secondary destination${destLabel}: ${this.#formatCount(filesleft)} files (${this.#bytesPipe.transform(sizeleft)}) to go ${speedTxt}`;
        } else if (destLabel) {
          text = `${STATUS_STATES[status.Phase]}`.replace('…', `${destLabel} …`);
        }
      }
    }
    return text;
  }
}
