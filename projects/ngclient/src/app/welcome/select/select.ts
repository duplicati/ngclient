import { KeyboardActionDirective } from '../../core/directives/keyboard-action.directive';
import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCheckbox } from '@ship-ui/core/ship-checkbox';
import { ShipDialog } from '@ship-ui/core/ship-dialog';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { form as signalForm } from '@angular/forms/signals';
import { getAppName } from '../../core/functions/app-name';
import { RemoteControlState } from '../../settings/remote-control/remote-control.state';
import { ServerSettingsService } from '../../settings/server-settings.service';

@Component({
  selector: 'app-select',
  imports: [KeyboardActionDirective, ShipButton, ShipCheckbox, ShipDialog, ShipIcon, ShipTooltip],
  templateUrl: './select.html',
  styleUrl: './select.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class Select {
  /** The name of the application, shown in the texts of the page */
  appName = getAppName();

  #serverSettingsService = inject(ServerSettingsService);
  #router = inject(Router);
  #remoteControl = inject(RemoteControlState);

  hoveringConnect = signal(false);
  skipDialogOpen = signal(false);
  hasConnectionLink = signal(false);

  skipDialogField = signalForm(this.skipDialogOpen);
  skipDialogIsOpen = this.skipDialogField().value;

  primaryBenefits = [
    $localize`Zero-configuration cloud storage`,
    $localize`Centralized backup reporting and monitoring`,
    $localize`Remote management from the dashboard`,
    $localize`Notifications if backups stop running`,
  ];

  secondaryBenefits = [
    $localize`Get notified if your backups stop working`,
    $localize`Access AI powered troubleshooting`,
    $localize`View all backups from one place`,
  ];

  #onConnectEvent = effect(() => {
    const state = this.#remoteControl.state();
    if (state == 'unknown' || state == 'inactive') return;

    // If we connect while showing the dialog, dismiss it
    this.setWelcomeShown();
  });

  setWelcomeShown() {
    this.#serverSettingsService.setShownWelcomePage().subscribe(() => {
      this.#router.navigate(['']);
    });
  }

  openSkipDialog() {
    this.skipDialogIsOpen.set(true);
  }

  connect() {
    const route = this.hasConnectionLink() ? '/welcome/connect/link' : '/welcome/connect/logon';
    this.#router.navigate([route]);
  }
}
