import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { BackupState } from '../backup/backup.state';
import { ImportedConfigNoticesComponent } from '../backup/import/imported-config-notices.component';
import StatusBarComponent from '../core/components/status-bar/status-bar.component';
import { RestoreDraftsState } from '../restore/restore-drafts.state';
import { RestoreFlowState } from './restore-flow.state';

@Component({
  selector: 'app-restore-flow',
  imports: [StatusBarComponent, RouterOutlet, RouterLink, RouterLinkActive, ImportedConfigNoticesComponent],
  templateUrl: './restore-flow.component.html',
  styleUrl: './restore-flow.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [RestoreFlowState, BackupState],
  host: {
    '[class.full-width]': 'isFullWidthPage()',
    '[class.fill-height]': 'isSelectFilesPage()',
  },
})
export default class RestoreFlowComponent {
  #route = inject(ActivatedRoute);
  #router = inject(Router);
  #restoreFlowState = inject(RestoreFlowState);
  #restoreDrafts = inject(RestoreDraftsState);

  #routeParamsSignal = toSignal(this.#route.params);
  #routeUrlSignal = toSignal(this.#route.url);
  #childRouteUrlSignal = toSignal(this.#route.children[0].url);

  backupId = this.#restoreFlowState.backupId;
  isFileRestore = this.#restoreFlowState.isFileRestore;
  isFullWidthPage = signal(false);
  isSelectFilesPage = signal(false);
  // Set when the restore was started from a configuration file
  importNotices = computed(() => this.#restoreDrafts.importNotices(this.backupId()));

  paramsChanged = effect(() => {
    const childRouteUrl = this.#childRouteUrlSignal();
    const backupId = this.#routeParamsSignal()?.['id'];
    const isFileRestorePage = !!this.#routeUrlSignal()?.find((x) => x.path === 'restore-from-files');
    const isSelectFilesPage = !!childRouteUrl?.find((x) => x.path === 'select-files');
    const isProgressPage = !!childRouteUrl?.find((x) => x.path === 'progress');

    this.isSelectFilesPage.set(isSelectFilesPage);
    this.isFullWidthPage.set(isProgressPage || isSelectFilesPage);
    this.#restoreFlowState.init(backupId, isFileRestorePage);
  });

  ngOnInit() {
    this.#router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        const newUrl = event.urlAfterRedirects;

        this.isSelectFilesPage.set(newUrl.includes('select-files'));
        this.isFullWidthPage.set(newUrl.includes('progress') || newUrl.includes('select-files'));
      }
    });
  }
}
