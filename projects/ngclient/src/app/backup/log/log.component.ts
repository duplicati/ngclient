import { UiDatePipe } from '../../core/pipes/ui-date.pipe';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipChip } from '@ship-ui/core/ship-chip';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipTabs } from '@ship-ui/core/ship-tabs';
import StatusBarComponent from '../../core/components/status-bar/status-bar.component';
import { BytesPipe } from '../../core/pipes/byte.pipe';
import { DurationFormatPipe } from '../../core/pipes/duration.pipe';
import { LastRunPipe } from '../../core/pipes/last-run.pipe';
import { BackupsState } from '../../core/states/backups.state';
import { GeneralLogComponent } from './general-log/general-log.component';
import { RemoteLogComponent } from './remote-log/remote-log.component';

@Component({
  selector: 'app-log',
  imports: [
    ShipTabs,
    GeneralLogComponent,
    RemoteLogComponent,
    RouterLink,
    BytesPipe,
    DurationFormatPipe,
    LastRunPipe,
    UiDatePipe,
    StatusBarComponent,
    ShipIcon,
    ShipButton,
    ShipChip,
  ],
  templateUrl: './log.component.html',
  styleUrl: './log.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class LogComponent {
  #backupsState = inject(BackupsState);

  MISSING_BACKUP_NAME = $localize`Backup name missing`;
  activeTab = signal<'general' | 'destination'>('general');
  backupId = input.required<string>({ alias: 'id' });
  backup = computed(() => {
    const backupId = this.backupId();
    if (backupId) {
      return this.#backupsState.getBackupById(backupId);
    }
    return null;
  });
  // Sync jobs do not record a remote operation log, so the destination tab is hidden
  isSync = computed(() => this.backup()?.Backup?.OperationType === 'Sync');
}
