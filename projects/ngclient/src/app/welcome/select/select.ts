import { KeyboardActionDirective } from '../../core/directives/keyboard-action.directive';
import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCheckbox } from '@ship-ui/core/ship-checkbox';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { getAppName } from '../../core/functions/app-name';
import { RemoteControlState } from '../../settings/remote-control/remote-control.state';
import { ServerSettingsService } from '../../settings/server-settings.service';

const CONSOLE_DOCS_URL = 'https://docs.duplicati.com/duplicati-console/using-the-duplicati-console';

@Component({
  selector: 'app-select',
  imports: [KeyboardActionDirective, ShipButton, ShipCheckbox, ShipIcon, ShipTooltip, FormField],
  templateUrl: './select.html',
  styleUrl: './select.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class Select {
  /** The name of the application, shown in the texts of the page */
  appName = getAppName();

  /** The documentation page the explanation of the Console links to */
  consoleDocsUrl = CONSOLE_DOCS_URL;

  #serverSettingsService = inject(ServerSettingsService);
  #router = inject(Router);
  #remoteControl = inject(RemoteControlState);

  hoveringConnect = signal(false);
  hasConnectionLink = signal(false);
  connectionLinkField = form(this.hasConnectionLink);

  primaryBenefits = [
    $localize`Zero-configuration cloud storage`,
    $localize`Centralized backup reporting and monitoring`,
    $localize`Remote management from the dashboard`,
    $localize`Notifications if backups stop running`,
  ];

  #onConnectEvent = effect(() => {
    const state = this.#remoteControl.state();
    if (state == 'unknown' || state == 'inactive') return;

    // If the connection is made while this page is showing, move on
    this.setWelcomeShown();
  });

  setWelcomeShown() {
    this.#serverSettingsService.setShownWelcomePage().subscribe(() => {
      this.#router.navigate(['']);
    });
  }

  connect() {
    const route = this.hasConnectionLink() ? '/welcome/connect/link' : '/welcome/connect/logon';
    this.#router.navigate([route]);
  }
}
