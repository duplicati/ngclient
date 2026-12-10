import { formatDate } from '@angular/common';
import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { form } from '@angular/forms/signals';
import { defer } from 'rxjs';
import { DateTimePreference } from '../../core/services/date-time-preference';

import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ConfirmDialogComponent } from '../../core/components/confirm-dialog/confirm-dialog.component';
import { parseHttpUrl } from '../../core/functions/safe-url';
import { DuplicatiServer, RemoteControlStatusOutput } from '../../core/openapi';
import { WINDOW } from '../../core/providers/window';
import { ServerStateService } from '../../core/services/server-state.service';
import { ServerStatusWebSocketService } from '../../core/services/server-status-websocket.service';
import { RelayconfigState } from '../../core/states/relayconfig.state';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { ServerSettingsService } from '../server-settings.service';

type State =
  | 'connected'
  | 'connecting'
  | 'registered'
  | 'registering'
  | 'registeringfaulted'
  | 'disabled'
  | 'inactive'
  | 'unknown';

type Timeout = ReturnType<typeof setTimeout>;

@Injectable({
  providedIn: 'root',
})
export class RemoteControlState {
  #window = inject(WINDOW);
  #dateTimePreference = inject(DateTimePreference);
  #dialog = inject(ShipDialogService);
  #dupServer = inject(DuplicatiServer);
  #sysinfo = inject(SysinfoState);
  #wsService = inject(ServerStatusWebSocketService);
  #serverState = inject(ServerStateService);
  #serverSettings = inject(ServerSettingsService);
  #relayconfigState = inject(RelayconfigState);

  constructor() {
    this.#wsService.subscribe('remotecontrol');
  }

  repeatRegisterTimer: Timeout | null = null;
  #errorRetryTimer: Timeout | null = null;
  #errorRetryCount = 0;
  readonly #maxErrorRetries = 5;
  readonly #baseRetryDelayMs = 2000;

  // Handle case where we are asked to refresh before the connection method is set
  pendingRefresh = false;

  state = signal<State>('unknown');
  claimUrl = signal<string | null>(null);
  // Set while the console has asked this client to stay disconnected
  pausedUntil = signal<Date | null>(null);
  registrationForm = form(signal({ registerUrl: '', customRegisterUrl: '' }));
  registerUrl = this.registrationForm.registerUrl().value;
  customRegisterUrl = this.registrationForm.customRegisterUrl().value;
  statusMessage = computed(() => {
    const state = this.state();
    const pausedUntil = this.pausedUntil();

    if (state === 'connecting' && pausedUntil) {
      const date =
        this.#dateTimePreference.format() === 'iso'
          ? formatDate(pausedUntil, 'yyyy-MM-dd HH:mm:ss', 'en-US')
          : pausedUntil.toLocaleString();
      return $localize`Console connection is paused by the console until ${date}`;
    }
    if (state === 'connecting') return $localize`Console connection is enabled but not connected`;
    if (state === 'connected') return $localize`Connected to console`;
    if (state === 'registering') return $localize`Registering machine...`;
    if (state === 'registeringfaulted') return $localize`Registration failed`;
    if (state === 'registered') return $localize`Registered, waiting for accept`;
    if (state === 'disabled') return $localize`Console connection is configured but not enabled`;
    if (state === 'unknown') return $localize`...loading...`;

    return $localize`Console connection is not set up`;
  });

  sysInfoEffect = effect(() => {
    const systemInfo = this.#sysinfo.systemInfo();

    if (!systemInfo) return;

    this.registerUrl.set(systemInfo.RemoteControlRegistrationUrl ?? '');
  });

  remoteEffect = effect(() => {
    const remoteControlState = this.#wsService.remoteControlState();

    if (!remoteControlState) return;

    this.#mapRemoteControlStatus(remoteControlState);
  });

  // When the UI is served through the console relay, the relay channel
  // itself rides on the machine's console connection, so the machine is
  // known to be connected and no status lookup is needed.
  relayEffect = effect(() => {
    if (this.#relayconfigState.relayIsEnabled()) this.state.set('connected');
  });

  pendingRefreshEffect = effect(() => {
    const isSet = this.#serverState.isConnectionMethodSet();
    if (!isSet) return;

    if (this.pendingRefresh) {
      this.pendingRefresh = false;
      this.refreshRemoteControlStatus();
    }
  });

  #usingWebsocket = computed(() => {
    const isUsingWs = this.#serverState.getConnectionMethod() === 'websocket';
    const hasWsRemote = this.#sysinfo.hasWsRemoteControl();
    return isUsingWs && hasWsRemote;
  });

  #updateLocalViewState(data: RemoteControlStatusOutput) {
    const claimUrl = parseHttpUrl(data.RegistrationUrl);
    if (claimUrl) this.claimUrl.set(claimUrl.href);

    const pausedUntil = data.PausedUntil ? new Date(data.PausedUntil) : null;
    this.pausedUntil.set(pausedUntil && !isNaN(pausedUntil.getTime()) ? pausedUntil : null);

    if (data.IsConnected) {
      this.state.set('connected');
    } else if (data.IsEnabled) {
      this.state.set('connecting');
    } else if (data.CanEnable) {
      this.state.set('disabled');
    } else if (data.IsRegisteringFaulted) {
      this.state.set('registeringfaulted');
    } else if (data.IsRegistering) {
      if (data.RegistrationUrl != null && data.RegistrationUrl.trim().length > 0) {
        this.state.set('registered');
      } else {
        this.state.set('registering');
      }
    } else {
      this.state.set('inactive');
    }
  }

  #mapRemoteControlStatus(data: RemoteControlStatusOutput) {
    // Reset error retry count on successful response
    this.#errorRetryCount = 0;

    this.#updateLocalViewState(data);

    // Don't poll if we are using websocket
    if (this.#usingWebsocket()) return;

    const currentState = this.state();

    // Stop any existing timer
    if (this.repeatRegisterTimer !== null) {
      clearTimeout(this.repeatRegisterTimer);
      this.repeatRegisterTimer = null;
    }

    // If we are registering, we need to keep checking until the registration is claimed
    if (currentState === 'registering') {
      this.repeatRegisterTimer = setTimeout(() => {
        defer(() => this.#dupServer.postApiV1RemotecontrolRegisterWait()).subscribe({
          next: (res) => this.#mapRemoteControlStatus(res),
          error: (err) => this.#mapRemoteControlError(err),
        });
      }, 5000);
    }

    // If we are enabled, poll to see if we become connected
    // If we are registered, poll to see if we become disabled
    if (currentState === 'connecting' || currentState === 'registered') {
      this.repeatRegisterTimer = setTimeout(() => {
        defer(() => this.#dupServer.getApiV1RemotecontrolStatus()).subscribe({
          next: (res) => this.#mapRemoteControlStatus(res),
          error: (err) => this.#mapRemoteControlError(err),
        });
      }, 5000);
    }

    if (data.IsRegistering && data.CanEnable) {
      defer(() => this.#dupServer.deleteApiV1RemotecontrolRegister()).subscribe({
        next: (res) => this.#mapRemoteControlStatus(res),
      });
    }
  }

  #mapRemoteControlError(_data: any) {
    // Clear any existing error retry timer
    if (this.#errorRetryTimer !== null) {
      clearTimeout(this.#errorRetryTimer);
      this.#errorRetryTimer = null;
    }

    // Stop retrying after max attempts to avoid infinite request loops
    if (this.#errorRetryCount >= this.#maxErrorRetries) {
      this.state.set('registeringfaulted');
      this.#errorRetryCount = 0;
      return;
    }

    // Exponential backoff: 2s, 4s, 8s, 16s, 32s
    const delay = this.#baseRetryDelayMs * Math.pow(2, this.#errorRetryCount);
    this.#errorRetryCount++;

    this.#errorRetryTimer = setTimeout(() => {
      this.#errorRetryTimer = null;
      defer(() => this.#dupServer.getApiV1RemotecontrolStatus()).subscribe({
        next: (res) => this.#mapRemoteControlStatus(res),
        error: (err) => this.#mapRemoteControlError(err),
      });
    }, delay);
  }

  refreshRemoteControlStatus() {
    if (this.#usingWebsocket()) return;
    if (!this.#serverState.isConnectionMethodSet()) {
      this.pendingRefresh = true;
      return;
    }

    defer(() => this.#dupServer.getApiV1RemotecontrolStatus()).subscribe({
      next: (res) => this.#mapRemoteControlStatus(res),
      error: (err) => this.#mapRemoteControlError(err),
    });
  }

  beginRemoteRegistration(useCustomUrl = false) {
    this.state.set('registering');

    defer(() =>
      this.#dupServer.postApiV1RemotecontrolRegister({
        body: { RegistrationUrl: useCustomUrl ? this.customRegisterUrl() : this.registerUrl() },
      })
    ).subscribe({
      next: (res) => this.#mapRemoteControlStatus(res),
      error: (err) => this.#mapRemoteControlError(err),
    });
  }

  cancelRemoteRegistration() {
    defer(() => this.#dupServer.deleteApiV1RemotecontrolRegister()).subscribe({
      next: (res) => this.#mapRemoteControlStatus(res),
      error: (err) => this.#mapRemoteControlError(err),
    });
  }

  enableRemoteControl() {
    defer(() => this.#dupServer.postApiV1RemotecontrolEnable()).subscribe({
      next: (res) => this.#mapRemoteControlStatus(res),
      error: (err) => this.#mapRemoteControlError(err),
    });
  }

  disableRemoteControl() {
    defer(() => this.#dupServer.postApiV1RemotecontrolDisable()).subscribe({
      next: (res) => this.#mapRemoteControlStatus(res),
      error: (err) => this.#mapRemoteControlError(err),
    });
  }

  deleteRemoteControl() {
    const _self = this;

    this.#dialog.open(ConfirmDialogComponent, {
      data: {
        title: $localize`Confirm delete`,
        message: $localize`Are you sure you want to delete the console registration?`,
        confirmText: $localize`Delete registration`,
        cancelText: $localize`Cancel`,
      },
      closed: (res) => {
        if (!res) return;
        defer(() => _self.#dupServer.deleteApiV1RemotecontrolRegistration()).subscribe({
          next: (res) => _self.#mapRemoteControlStatus(res),
          error: (err) => _self.#mapRemoteControlError(err),
        });
      },
    });
  }

  openConsole(defaultPath = '/app/machines', queryParams?: Record<string, string>) {
    const settings = this.#serverSettings.serverSettings();
    const systemInfo = this.#sysinfo.systemInfo();

    let url = 'https://app.duplicati.com';
    let sysInfoDefault = systemInfo?.RemoteControlDashboardUrl ?? '';

    if (sysInfoDefault.length > 0) url = sysInfoDefault;
    if (settings && settings['remote-control-dashboard-url']) url = settings['remote-control-dashboard-url'];

    const urlObj = parseHttpUrl(url);
    if (!urlObj) return;

    url = urlObj.origin + defaultPath;

    if (queryParams) {
      const query = new URLSearchParams(queryParams);
      url += `?${query.toString()}`;
    }

    this.#window.open(url, '_blank', 'noopener');
  }
}
