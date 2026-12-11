import { ChangeDetectionStrategy, Component, Directive } from '@angular/core';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipIcon } from '@ship-ui/core/ship-icon';

/**
 * The alert sets its own ARIA role: an assertive alert for the warn colour, a status otherwise.
 * The banner is neither, it is always on the page, so it is a note. That keeps it out of the way
 * of the live status and alert regions of the pages it is shown on.
 */
@Directive({
  selector: 'sh-alert[appNoteRole]',
  host: { '[attr.role]': '"note"' },
})
export class NoteRoleDirective {}

/**
 * Shown wherever a backup configuration is imported. A configuration decides what the server
 * runs, reads and writes, so the user has to trust where it comes from.
 */
@Component({
  selector: 'app-import-trust-banner',
  imports: [ShipAlert, ShipIcon, NoteRoleDirective],
  template: `
    <sh-alert appNoteRole class="warn">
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
