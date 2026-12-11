import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipAlert, ShipAlertService, ShipAlertType } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { defer } from 'rxjs';
import { ConfirmDialogComponent } from '../../core/components/confirm-dialog/confirm-dialog.component';
import { parseHttpUrl } from '../../core/functions/safe-url';
import { DuplicatiServer, NotificationType } from '../../core/openapi';
import { UpdateInstallService } from '../../core/services/update-install.service';
import { AppAuthState } from '../../core/states/app-auth.state';
import { getApiBase } from '../../core/utils/proxy-config.util';
import { ExtendedNotificationDto } from '../notifications.component';
import { NotificationsState } from '../notifications.state';

const NOTIFICATION_TYPE_MAP: Record<string, ShipAlertType> = {
  Error: 'error',
  Warning: 'warn',
  Information: 'primary',
};

@Component({
  selector: 'app-notification',
  imports: [ShipProgressBar, ShipButton, ShipAlert],
  templateUrl: './notification.component.html',
  styleUrl: './notification.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationComponent {
  #router = inject(Router);
  #activatedRoute = inject(ActivatedRoute);
  #dialog = inject(ShipDialogService);
  #snackbar = inject(ShipAlertService);
  #notificationState = inject(NotificationsState);
  #dupServer = inject(DuplicatiServer);
  #auth = inject(AppAuthState);
  #generatedDownloadLink = signal<string | null>(null);

  updateInstall = inject(UpdateInstallService);

  serverState = this.#notificationState.serverState;

  notification = input.required<ExtendedNotificationDto>();

  downloadLink = computed(() => {
    return this.#generatedDownloadLink() || this.notification().DownloadLink || '';
  });

  dismissNotification() {
    const id = this.notification().ID;
    const index = this.#notificationState.notifications().findIndex((notification) => notification.ID === id);
    if (index === -1) return;
    this.#notificationState.deleteNotification(index);
  }

  deleteAllNotifications() {
    this.#notificationState.deleteAllNotifications();
  }

  getAlertType(type?: NotificationType): ShipAlertType {
    return type ? NOTIFICATION_TYPE_MAP[type] || 'primary' : 'primary';
  }

  doShowLog(backupId: string) {
    defer(() => this.#dupServer.getApiV1BackupByIdIsactive({ path: { id: backupId } })).subscribe({
      next: (res) => {
        this.#router.navigate(['/backup/' + backupId + '/log']);
      },
      error: (err) => {
        if (err.status === 404) {
          let data = {
            title: $localize`Error`,
            message: $localize`The backup is missing, has it been deleted?`,
            confirmText: $localize`OK`,
            cancelText: null,
          };
          if (parseInt(backupId) + '' != backupId) {
            data = {
              title: $localize`Error`,
              message: $localize`The backup was temporary and does not exist anymore, so the log data is lost`,
              confirmText: $localize`OK`,
              cancelText: null,
            };
          }

          this.#dialog.open(ConfirmDialogComponent, {
            maxWidth: '550px',
            width: '100%',
            data,
          });
        } else {
          this.#snackbar.error($localize`Failed to find backup: ` + err.message);
        }
      },
    });
  }

  doRepair(backupId: string) {
    defer(() => this.#dupServer.postApiV1BackupByIdRepair({ path: { id: backupId } })).subscribe({
      next: () => {
        this.#snackbar.success($localize`Backup repaired`);
        this.#router.navigate(['./'], {
          onSameUrlNavigation: 'reload',
          relativeTo: this.#activatedRoute,
        });
      },
      error: (err) => {
        this.#snackbar.error($localize`Failed to repair backup: ` + err.message);
      },
    });
  }

  doShowUpdate() {
    this.#router.navigate(['/about/changelog'], { queryParams: { 'from-update': true } });
  }

  doShowLink(link: string) {
    const url = parseHttpUrl(link);
    if (url) window.open(url.href, '_blank', 'noopener');
  }

  doDownloadBugreport(item: ExtendedNotificationDto) {
    const id = item.Action!.slice('bug-report:created:'.length);

    defer(() =>
      this.#dupServer.postApiV1AuthIssuetokenByOperation({
        path: {
          operation: `bugreport`,
        },
        query: { id: Number(id) },
      })
    ).subscribe({
      next: (res) => {
        if (!res.Token) {
          this.#snackbar.error(`Failed to get bug report URL: No token generated`);
          return;
        }

        const prefix = getApiBase();
        const xsrfQuery = this.#auth.xsrfQueryParam();
        const link = `${location.origin}${prefix}/api/v1/bugreport/${id}?token=${res.Token}${xsrfQuery ? `&${xsrfQuery}` : ''}`;

        item.DownloadLink = link;
        this.#generatedDownloadLink.set(link);

        this.triggerDownload(link);
      },
      error: (err) => {
        this.#snackbar.error(`Failed to get bug report URL: ${err.message}`);
      },
    });
  }

  doDownloadRestore(item: ExtendedNotificationDto) {
    const id = item.Action!.slice('restore:download:'.length);

    defer(() =>
      this.#dupServer.postApiV1AuthIssuetokenByOperation({
        path: {
          operation: 'restore-download',
        },
        query: { id: Number(id) },
      })
    ).subscribe({
      next: (res) => {
        if (!res.Token) {
          this.#snackbar.error($localize`Failed to get the download URL: No token generated`);
          return;
        }

        const prefix = getApiBase();
        const xsrfQuery = this.#auth.xsrfQueryParam();
        const link = `${location.origin}${prefix}/api/v1/restore-download/${id}?token=${encodeURIComponent(res.Token)}${xsrfQuery ? `&${xsrfQuery}` : ''}`;

        item.DownloadLink = link;
        this.#generatedDownloadLink.set(link);

        this.triggerDownload(link);
      },
      error: (err) => {
        this.#snackbar.error($localize`Failed to get the download URL: ${err.message}`);
      },
    });
  }

  triggerDownload(link: string) {
    const a = document.createElement('a');
    a.href = link;
    a.download = '';
    a.style.display = 'none';
    document.body.appendChild(a);
    try {
      a.click();
    } catch {}
    document.body.removeChild(a);
  }
}
