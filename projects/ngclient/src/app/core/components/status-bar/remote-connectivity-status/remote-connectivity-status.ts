import { KeyboardActionDirective } from '../../../directives/keyboard-action.directive';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { RemoteControlState } from '../../../../settings/remote-control/remote-control.state';
import { parseHttpUrl } from '../../../functions/safe-url';

@Component({
  selector: 'app-remote-connectivity-status',
  imports: [KeyboardActionDirective, RouterLink, ShipIcon, ShipTooltip],
  templateUrl: './remote-connectivity-status.html',
  styleUrl: './remote-connectivity-status.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class RemoteConnectivityStatus {
  #remoteControlState = inject(RemoteControlState);

  indicatorOnly = input(false);
  state = this.#remoteControlState.state;
  resetting = signal(false);

  stateEffect = effect(() => {
    const state = this.#remoteControlState.state();
    const currentResetState = this.resetting();

    if (state === 'registered' && currentResetState) {
      this.resetting.set(false);

      this.#remoteControlState.beginRemoteRegistration();
    }
  });

  ngOnInit() {
    this.#remoteControlState.refreshRemoteControlStatus();
  }

  claim() {
    const claimUrl = parseHttpUrl(this.#remoteControlState.claimUrl());

    if (claimUrl) {
      window.open(claimUrl.href, '_blank');
    }
  }

  cancel() {
    this.#remoteControlState.cancelRemoteRegistration();
  }

  resetAndRetry() {
    this.resetting.set(true);
    this.#remoteControlState.cancelRemoteRegistration();
  }

  openConsole() {
    this.#remoteControlState.openConsole();
  }
}
