import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipIcon } from '@ship-ui/core/ship-icon';

/**
 * Shown wherever a backup configuration is imported. A configuration decides what the server
 * runs, reads and writes, so the user has to trust where it comes from.
 *
 * The alert takes its ARIA role from its colour input, and the warn colour makes it an assertive
 * alert. The banner is always on the page, so it uses the warn class and its own icon instead.
 */
@Component({
  selector: 'app-import-trust-banner',
  imports: [ShipAlert, ShipIcon],
  template: `
    <sh-alert class="warn">
      <sh-icon>warning</sh-icon>
      <ng-container i18n>
        Only import a backup configuration from a source you trust. A configuration can run scripts on this machine,
        send data to other servers and change where a restore writes files.
      </ng-container>
    </sh-alert>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportTrustBannerComponent {}
