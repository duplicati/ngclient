import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ImportedConfigNotice } from './imported-config-notices';

/**
 * Lists the scripts and programs an imported configuration runs, the paths it writes to and the checks it
 * turns off. It informs only: nothing is removed from the configuration and nothing is blocked.
 */
@Component({
  selector: 'app-imported-config-notices',
  imports: [ShipAlert, ShipIcon],
  template: `
    @if (notices().length > 0) {
      <sh-alert class="warn">
        <sh-icon>warning</sh-icon>
        <ul>
          @for (notice of notices(); track $index) {
            <li>
              <span>
                @switch (notice.kind) {
                  @case ('script') {
                    <ng-container i18n>This configuration runs a script:</ng-container>
                  }
                  @case ('program') {
                    <ng-container i18n>This configuration runs a program:</ng-container>
                  }
                  @case ('file-write') {
                    <ng-container i18n>This configuration writes a file:</ng-container>
                  }
                  @case ('database') {
                    <ng-container i18n>This configuration sets the local database path:</ng-container>
                  }
                  @case ('unencrypted-volumes') {
                    <ng-container i18n>
                      This configuration accepts unencrypted files in an encrypted backup. Anyone who can write to the
                      destination can then change what is restored.
                    </ng-container>
                  }
                }
              </span>
              &ngsp;
              @if (notice.value) {
                <code>{{ notice.value }}</code>
                &ngsp;
              }
              <span class="option">(--{{ notice.option }})</span>
            </li>
          }
        </ul>
      </sh-alert>
    }
  `,
  styles: `
    :host {
      display: block;
    }

    :host(:empty) {
      display: none;
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    code {
      overflow-wrap: anywhere;
    }

    .option {
      opacity: 0.7;
      white-space: nowrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportedConfigNoticesComponent {
  notices = input<ImportedConfigNotice[]>([]);
}
