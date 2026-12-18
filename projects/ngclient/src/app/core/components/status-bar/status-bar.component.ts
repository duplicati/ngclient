import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { defer } from 'rxjs';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipMenu } from '@ship-ui/core/ship-menu';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ServerSettingsService } from '../../../settings/server-settings.service';
import { DuplicatiServer } from '../../openapi';
import { ServerStateService } from '../../services/server-state.service';
import { RelayconfigState } from '../../states/relayconfig.state';
import { SysinfoState } from '../../states/sysinfo.state';
import { BackupProgressComponent } from '../backup-progress/backup-progress.component';
import { MobileMenuToggleComponent } from '../mobile-menu-toggle/mobile-menu-toggle.component';
import { PauseDialogComponent } from './pause-dialog/pause-dialog.component';
import RemoteConnectivityStatus from './remote-connectivity-status/remote-connectivity-status';
import { StatusBarState } from './status-bar.state';
import ThrottleSettingsDialogComponent from './throttle-settings-dialog/throttle-settings-dialog.component';

@Component({
  selector: 'app-status-bar',
  imports: [
    RemoteConnectivityStatus,
    ShipIcon,
    ShipButton,
    ShipMenu,
    ShipProgressBar,
    ShipTooltip,
    MobileMenuToggleComponent,
    BackupProgressComponent,
  ],
  templateUrl: './status-bar.component.html',
  styleUrl: './status-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class StatusBarComponent {
  readonly throttleLabel = $localize`Throttle network speed`;
  #dupServer = inject(DuplicatiServer);
  #statusBarState = inject(StatusBarState);
  #dialog = inject(ShipDialogService);
  #serverState = inject(ServerStateService);
  #relayconfigState = inject(RelayconfigState);
  #sysinfo = inject(SysinfoState);
  #serverSettings = inject(ServerSettingsService);

  clientIsRunning = this.#statusBarState.clientIsRunning;
  isResuming = this.#statusBarState.isResuming;
  runningTask = computed(() => this.#serverState.serverState()?.ActiveTask?.Item1);
  isStopping = computed(() => this.runningTask() == this.#taskStopRequested());
  #taskStopRequested = signal(-1);

  // With more than one running task, each task is shown with its own progress and stop button
  hasConcurrentTasks = this.#statusBarState.hasConcurrentTasks;
  taskStatuses = this.#statusBarState.taskStatuses;
  #tasksStopRequested = signal<ReadonlySet<number>>(new Set());

  isTaskStopping(taskId: number) {
    return this.#tasksStopRequested().has(taskId);
  }

  stopTask(taskId: number) {
    this.#tasksStopRequested.update((ids) => new Set([...ids, taskId]));
    defer(() => this.#dupServer.postApiV1TaskByTaskidStop({ path: { taskid: taskId } })).subscribe();
  }

  abortTask(taskId: number) {
    defer(() => this.#dupServer.postApiV1TaskByTaskidAbort({ path: { taskid: taskId } })).subscribe();
  }

  isUsingRelay = this.#relayconfigState.relayIsEnabled;
  hideConsoleConnectionStatus = this.#serverSettings.isConsoleConnectionStatusHidden;

  openThrottleSettingsDialog() {
    this.#dialog.open(ThrottleSettingsDialogComponent, {
      maxWidth: '550px',
      width: '100%',
    });
  }

  openPauseDialog() {
    this.#dialog.open(PauseDialogComponent, {
      maxWidth: '550px',
      width: '100%',
    });
  }

  pauseResume() {
    if (this.clientIsRunning()) {
      this.openPauseDialog();
      return;
    }

    this.#statusBarState.pauseResume().subscribe();
  }

  stop() {
    const taskId = this.runningTask();
    if (!taskId) return;
    this.#taskStopRequested.set(taskId);
    defer(() => this.#dupServer.postApiV1TaskByTaskidStop({ path: { taskid: taskId } })).subscribe();
  }

  abort() {
    const taskId = this.runningTask();
    if (!taskId) return;
    defer(() => this.#dupServer.postApiV1TaskByTaskidAbort({ path: { taskid: taskId } })).subscribe();
  }

  ngAfterViewInit() {
    const defaultConnectionMethod =
      this.#relayconfigState.relayIsEnabled() || !this.#sysinfo.hasWebSocket() ? 'longpoll' : 'websocket';
    this.#statusBarState.setConnectionMethod(defaultConnectionMethod);
  }
}
