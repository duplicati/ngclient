import { inject, Injector } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { map, of, switchMap, zip } from 'rxjs';
import { RestoreJobGuard, SyncRestoreGuard } from './core/guards/restore-job.guard';
import { StatusBarState } from './core/components/status-bar/status-bar.state';
import { LOCALSTORAGE } from './core/services/localstorage.token';
import { AppAuthState } from './core/states/app-auth.state';
import { RelayconfigState } from './core/states/relayconfig.state';
import { SysinfoState } from './core/states/sysinfo.state';
import { WebModulesState } from './core/states/webmodules.state';

export const TokenInMemoryGuard = () => {
  const auth = inject(AppAuthState);

  if (auth.token()) {
    return true;
  } else {
    return auth.checkProxyAuthed().pipe(
      switchMap((authed) => {
        if (authed) {
          return of(true);
        }

        return auth.refreshToken().pipe(map(() => true));
      })
    );
  }
};

/**
 * In a frame the requests are sent through the console's relay, which signs them in, so the passphrase
 * is never asked for there. The start page is shown instead, which waits for the console's configuration.
 */
export const RelayLoginGuard = () => {
  if (!inject(RelayconfigState).relayIsEnabled()) return true;

  return inject(Router).createUrlTree(['/']);
};

export const PreloadGuard = () => {
  const relayconfigState = inject(RelayconfigState);
  const statusBarState = inject(StatusBarState);
  const injector = inject(Injector);
  const defaultConnectionMethod = relayconfigState.relayIsEnabled() ? 'longpoll' : 'websocket';

  // NOTE - The injects are happning twice because we use toSignal inside so
  // when injected they fire requests this is why they cant be combined
  const zipArr = [
    injector.get(SysinfoState).preload(true),
    injector.get(SysinfoState).preloadFilterGroups(true),
    injector.get(WebModulesState).preload(true),
  ];

  if (relayconfigState.configLoaded === null) return zip(zipArr).pipe(map(() => defaultConnectionMethod));

  return relayconfigState.configLoaded?.pipe(switchMap(() => zip(zipArr)));
};

export const WelcomeGuard = () => {
  // TODO
  // - check if the user has visited the welcome wizard before
  // - and if not, redirect to the welcome wizard

  return true;
};

const connectToConsoleRoute = {
  path: 'connect/:typeParam',
  loadComponent: () => import('./welcome/connect/connect'),
};

export const LanguageGuard = () => {
  const ls = inject(LOCALSTORAGE);
  const locale = ls.getItem('locale');
  if (!locale && navigator.language) ls.setItem('locale', navigator.language);
  return true;
};

export const routes: Routes = [
  {
    path: '',
    children: [
      {
        path: 'login',
        canActivate: [
          RelayLoginGuard,
          // () => {
          //   const appAuthState = inject(AppAuthState);
          //   const router = inject(Router);
          //   return appAuthState.refreshToken().pipe(
          //     take(1),
          //     map((res) => {
          //       if (res.AccessToken) {
          //         router.navigate(['/']);
          //       }
          //     }),
          //     catchError((err) => {
          //       return of(true);
          //     })
          //   );
          // },
        ],
        loadComponent: () => import('./login/login.component'),
      },
      {
        path: 'logout',
        loadComponent: () => import('./logout/logout.component'),
      },
      {
        path: '',
        canActivate: [TokenInMemoryGuard],
        children: [
          {
            path: '',
            // If in iframe wait for relay...
            canActivate: [PreloadGuard, WelcomeGuard, LanguageGuard],
            children: [
              {
                path: 'welcome',
                loadComponent: () => import('./welcome/welcome'),
                children: [
                  {
                    path: '',
                    redirectTo: 'select',
                    pathMatch: 'full',
                  },
                  {
                    path: 'select',
                    loadComponent: () => import('./welcome/select/select'),
                  },
                  connectToConsoleRoute,
                ],
              },
              {
                path: '',
                // If in iframe wait for relay...
                data: { preload: 'shell' },
                loadComponent: () => import('./layout/layout.component'),
                children: [
                  {
                    path: '',
                    data: { preload: 'shell' },
                    loadComponent: () => import('./home/home.component'),
                  },
                  connectToConsoleRoute,
                  {
                    path: 'destinations',
                    loadComponent: () => import('./destinations/destinations'),
                  },
                  {
                    path: 'add-backup',
                    loadComponent: () => import('./add-backup/add-backup.component'),
                  },
                  {
                    path: 'backup/:id/export',
                    loadComponent: () => import('./backup/export/export.component'),
                  },
                  {
                    path: 'backup/import',
                    loadComponent: () => import('./backup/import/import.component'),
                  },
                  {
                    path: 'backup/import-destination',
                    loadComponent: () => import('./backup/import-destination/import-destination.component'),
                    loadChildren: () => import('./backup/import-destination/import-destination.routes'),
                  },
                  {
                    path: 'backup-draft/:id',
                    loadComponent: () => import('./backup/backup.component'),
                    loadChildren: () => import('./backup/backup.routes'),
                  },
                  {
                    path: 'backup/:id',
                    data: { preload: 'authenticated' },
                    loadComponent: () => import('./backup/backup.component'),
                    loadChildren: () => import('./backup/backup.routes'),
                  },
                  {
                    path: 'backup/:id/log',
                    loadComponent: () => import('./backup/log/log.component'),
                  },
                  {
                    path: 'backup/:id/database',
                    loadComponent: () => import('./backup/database/database.component'),
                  },
                  {
                    path: 'commandline',
                    loadComponent: () => import('./backup/commandline/commandline.component'),
                  },
                  {
                    path: 'commandline/:runId',
                    loadComponent: () => import('./backup/commandline-result/commandline-result.component'),
                  },
                  {
                    path: 'backup/:id/commandline',
                    loadComponent: () => import('./backup/commandline/commandline.component'),
                  },
                  {
                    path: 'backup/:id/commandline/:runId',
                    loadComponent: () => import('./backup/commandline-result/commandline-result.component'),
                  },
                  {
                    path: 'backup/:id/delete',
                    loadComponent: () => import('./backup/delete-backup/delete-backup.component'),
                  },
                  {
                    path: 'backup/:id/delete-versions',
                    canActivate: [RestoreJobGuard],
                    loadComponent: () => import('./backup/delete-versions/delete-versions.component'),
                  },
                  {
                    path: 'backup/:id/purge-files',
                    canActivate: [RestoreJobGuard],
                    loadComponent: () => import('./backup/purge-files/purge-files.component'),
                    children: [
                      {
                        path: '',
                        pathMatch: 'full',
                        redirectTo: 'select-files',
                      },
                      {
                        path: 'select-files',
                        loadComponent: () => import('./backup/purge-files/select-files/select-files.component'),
                      },
                      {
                        path: 'version-scope',
                        loadComponent: () => import('./backup/purge-files/version-scope/version-scope.component'),
                      },
                    ],
                  },
                  {
                    path: 'backup/:id/version-labels',
                    canActivate: [RestoreJobGuard],
                    loadComponent: () => import('./backup/version-labels/version-labels.component'),
                  },
                  {
                    path: 'backup/:id/compare',
                    canActivate: [RestoreJobGuard],
                    loadComponent: () => import('./backup/compare-versions/compare-versions.component'),
                  },
                  {
                    path: 'backup/:id/broken-files',
                    canActivate: [RestoreJobGuard],
                    loadComponent: () => import('./backup/broken-files/broken-files.component'),
                  },
                  {
                    path: 'restore',
                    children: [
                      {
                        path: '',
                        data: { preload: 'authenticated' },
                        loadComponent: () => import('./restore/restore.component'),
                      },
                      {
                        path: 'from-config',
                        loadComponent: () => import('./restore/restore-from-config/restore-from-config.component'),
                      },
                    ],
                  },
                  {
                    path: 'restore-from-files',
                    loadComponent: () => import('./restore-flow/restore-flow.component'),
                    loadChildren: () => import('./restore-flow/restore-flow.routes'),
                  },
                  {
                    path: 'restore-draft/:id',
                    canActivate: [SyncRestoreGuard],
                    loadComponent: () => import('./restore-flow/restore-flow.component'),
                    loadChildren: () => import('./restore-flow/restore-flow.routes'),
                  },
                  {
                    path: 'restore/:id',
                    canActivate: [SyncRestoreGuard],
                    loadComponent: () => import('./restore-flow/restore-flow.component'),
                    loadChildren: () => import('./restore-flow/restore-flow.routes'),
                  },
                  {
                    path: 'status',
                    loadComponent: () => import('./status/status.component'),
                  },
                  {
                    path: 'settings',
                    data: { preload: 'authenticated' },
                    loadComponent: () => import('./settings/settings.component'),
                  },
                  {
                    path: 'about',
                    loadComponent: () => import('./about/about.component'),
                    children: [
                      {
                        path: '',
                        redirectTo: 'general',
                        pathMatch: 'full',
                      },
                      {
                        path: 'general',
                        loadComponent: () => import('./about/general/general.component'),
                      },
                      {
                        path: 'changelog',
                        loadComponent: () => import('./about/changelog/changelog.component'),
                      },
                      {
                        path: 'libraries',
                        loadComponent: () => import('./about/libraries/libraries.component'),
                      },
                      {
                        path: 'system-info',
                        loadComponent: () => import('./about/system-info/system-info.component'),
                      },
                      {
                        path: 'server-settings',
                        loadComponent: () => import('./about/server-settings/server-settings.component'),
                      },
                      {
                        path: 'logs',
                        loadChildren: () => import('./about/logs/logs.routes'),
                      },
                      {
                        path: 'crashlogs',
                        loadComponent: () => import('./about/crashlogs/crashlogs.component'),
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];
