import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { defer, finalize } from 'rxjs';
import { ConfirmDialogComponent } from '../components/confirm-dialog/confirm-dialog.component';
import { getAppName } from '../functions/app-name';
import { DuplicatiServer } from '../openapi';
import { SysinfoState } from '../states/sysinfo.state';
import { ServerStateService } from './server-state.service';

/**
 * The API extension of servers that can restart themselves
 */
const RESTART_API_EXTENSION = 'v1:serverstate:restart';

/**
 * Restarts the server, when the installation supports it
 */
@Injectable({
  providedIn: 'root',
})
export class ServerRestartService {
  #dupServer = inject(DuplicatiServer);
  #dialog = inject(ShipDialogService);
  #serverState = inject(ServerStateService);
  #sysinfo = inject(SysinfoState);
  #confirmationPending = false;
  #lostConnection = false;

  /**
   * True while the restart request is being sent
   */
  requestPending = signal(false);

  /**
   * True from an accepted restart request until the page has reconnected to the new instance
   */
  restarting = signal(false);

  /**
   * True if the server can be restarted on this installation; older servers do not have the API
   */
  supported = computed(() => {
    const info = this.#sysinfo.systemInfo();
    return info?.RestartSupported === true && (info.APIExtensions ?? []).includes(RESTART_API_EXTENSION);
  });

  /**
   * Why the server cannot be restarted, when it cannot
   */
  unsupportedReason = computed(() => this.#sysinfo.systemInfo()?.RestartUnsupportedReason ?? null);

  /**
   * True if a restart can be requested now; the server refuses it while a task is running or waiting
   */
  canRestart = computed(() => this.supported() && !this.requestPending() && !this.restarting());

  constructor() {
    effect(() => {
      const status = this.#serverState.connectionStatus();
      // The long-poll connection is 'connecting' during every poll, and stays so through
      // a few failed polls, so only a websocket shows a lost connection right away
      const lost =
        this.#serverState.getConnectionMethod() === 'websocket' ? status !== 'connected' : status === 'disconnected';
      untracked(() => this.#onConnectionStatus(status === 'connected', lost));
    });
  }

  #onConnectionStatus(connected: boolean, lost: boolean) {
    if (!this.restarting()) return;
    if (lost) {
      this.#lostConnection = true;
    } else if (connected && this.#lostConnection) {
      this.#lostConnection = false;
      this.restarting.set(false);
    }
  }

  /**
   * Asks for confirmation and restarts the server
   */
  restart() {
    if (!this.canRestart() || this.#confirmationPending) return;

    this.#confirmationPending = true;
    this.#dialog.open(ConfirmDialogComponent, {
      maxWidth: '550px',
      width: '100%',
      data: {
        title: $localize`Restart`,
        message: $localize`${getAppName()}:appName: will stop and start again. This is not possible while a backup or another task is running or waiting. Continue?`,
        confirmText: $localize`Restart`,
        cancelText: $localize`Cancel`,
      },
      closed: (res) => {
        this.#confirmationPending = false;
        if (!res || !this.canRestart()) return;

        // Errors, such as a task running or waiting, are reported by the HTTP interceptor
        this.requestPending.set(true);
        defer(() => this.#dupServer.postApiV1ServerstateRestart())
          .pipe(finalize(() => this.requestPending.set(false)))
          .subscribe({
            next: () => {
              this.#lostConnection = false;
              this.restarting.set(true);
            },
            error: () => {},
          });
      },
    });
  }
}
