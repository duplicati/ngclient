import { UiDatePipe } from '../../pipes/ui-date.pipe';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipSpinner } from '@ship-ui/core/ship-spinner';
import { BytesPipe } from '../../pipes/byte.pipe';
import { RelativeTimePipe } from '../../pipes/relative-time.pipe';
import { BackupsState } from '../../states/backups.state';
import { StatusBarState } from '../status-bar/status-bar.state';

@Component({
  selector: 'app-backup-progress',
  imports: [RelativeTimePipe, UiDatePipe, ShipIcon, ShipButton, ShipSpinner, ShipProgressBar, ShipTooltip],
  templateUrl: './backup-progress.component.html',
  styleUrl: './backup-progress.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [BytesPipe],
  host: {
    '[class.is-visible]': 'isVisible()',
  },
})
export class BackupProgressComponent {
  backupId = input<string | number | null>(null);

  #statusBarState = inject(StatusBarState);
  #backupsState = inject(BackupsState);

  serverState = this.#statusBarState.serverState;

  // A backup shows the progress of its own task; with more than one running task it may not be the first one
  statusData = computed(() => {
    const id = this.backupId();
    return id ? this.#statusBarState.statusForBackup(id) : this.#statusBarState.statusData();
  });

  isActive = computed(() => {
    return this.#statusBarState.runningBackupId() !== null;
  });

  isTargetRunningTask = computed(() => {
    const id = this.backupId();
    if (id) {
      return this.#statusBarState.runningBackupIds().has(String(id)) && this.statusData() !== null;
    }
    return true; // If no id is specified, it targets the global active task
  });

  isVisible = computed(() => {
    const targetId = this.backupId();
    if (!targetId) return true; // Global mode always shows something (progress, next backup, or "No tasks")

    // Specific mode only shows if it's a running task
    return this.isTargetRunningTask();
  });

  nextBackup = computed(() => {
    const _ = this.#backupsState.backups();
    return {
      backup: (this.serverState()?.ProposedSchedule?.[0] as any)?.backup,
      time: (this.serverState()?.ProposedSchedule?.[0] as any)?.Item2,
    };
  });

  tooltipText = computed(() => {
    const data = this.statusData();
    if (!data?.CurrentFilename) return '';
    return `${data.CurrentFilename}`;
  });

  copied = signal(false);
  copiedTimeout?: any;

  copyToClipboard($event: Event, text: string) {
    $event.stopPropagation();
    navigator.clipboard.writeText(text);
    this.copied.set(true);

    this.copiedTimeout = setTimeout(() => {
      this.copied.set(false);
    }, 2000);
  }

  tooltipTrigger = signal(true);
  tooltipTriggerEffect = effect(() => {
    this.tooltipText();
    this.tooltipTrigger.update((n) => !n);

    if (this.copiedTimeout) {
      clearTimeout(this.copiedTimeout);
      this.copiedTimeout = undefined;
      this.copied.set(false);
    }
  });
}
