import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ServiceHubComponent from '../core/components/service-hub/service-hub.component';
import { AppAuthState } from '../core/states/app-auth.state';
import { BackupsState } from '../core/states/backups.state';
import { IdleLogoutState } from '../core/states/idle-logout.state';
import { RelayconfigState } from '../core/states/relayconfig.state';
import { SysinfoState } from '../core/states/sysinfo.state';
import { NotificationsState } from '../notifications/notifications.state';
import { RemoteControlState } from '../settings/remote-control/remote-control.state';
import { ServerSettingsService } from '../settings/server-settings.service';
import LayoutComponent from './layout.component';
import { LayoutState } from './layout.state';

// Render the real sidenav template to check the external help links it offers.
describe('LayoutComponent sidenav links', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup() {
    TestBed.configureTestingModule({
      imports: [LayoutComponent],
      providers: [
        provideRouter([]),
        {
          provide: LayoutState,
          useValue: {
            themeMode: signal('server'),
            isNavOpen: signal(true),
            sidenavType: signal('simple'),
            setThemeMode: () => {},
            loadServerTheme: () => {},
          },
        },
        { provide: BackupsState, useValue: { getBackups: () => {} } },
        { provide: RelayconfigState, useValue: { relayIsEnabled: signal(false) } },
        { provide: ShipDialogService, useValue: { open: () => {} } },
        { provide: NotificationsState, useValue: { init: () => {} } },
        { provide: AppAuthState, useValue: { logout: () => {} } },
        { provide: IdleLogoutState, useValue: { watch: () => {} } },
        {
          provide: ServerSettingsService,
          useValue: {
            serverSettings: signal(undefined),
            askForInitialPasswordConfig: signal(false),
            showWelcomePage: signal(false),
            setShownWelcomePage: () => {},
          },
        },
        {
          provide: SysinfoState,
          useValue: { allOptions: signal([]), systemInfo: signal({ MachineName: 'test-machine' }) },
        },
        { provide: RemoteControlState, useValue: { state: signal('unknown') } },
      ],
    });
    // The service hub pulls in its own server states; it is not part of the sidenav links.
    TestBed.overrideComponent(LayoutComponent, {
      remove: { imports: [ServiceHubComponent] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
    const fixture = TestBed.createComponent(LayoutComponent);
    fixture.detectChanges();
    return { fixture };
  }

  function links(fixture: ReturnType<typeof setup>['fixture']) {
    return Array.from(fixture.nativeElement.querySelectorAll('a[href]') as NodeListOf<HTMLAnchorElement>);
  }

  it('links to the GitHub issue chooser in a new tab', () => {
    const { fixture } = setup();
    const report = links(fixture).find((a) => a.textContent?.includes('Report an issue'));
    expect(report).toBeDefined();
    expect(report!.getAttribute('href')).toBe('https://github.com/duplicati/duplicati/issues/new/choose');
    expect(report!.getAttribute('target')).toBe('_blank');
  });

  it('keeps the documentation and forum links', () => {
    const { fixture } = setup();
    const hrefs = links(fixture).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://docs.duplicati.com');
    expect(hrefs).toContain('https://forum.duplicati.com');
  });
});

// The first-run password dialog and the welcome page both depend on the remote control state,
// which can arrive after the settings.
describe('LayoutComponent first-run prompts', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(settings = { hasShownPasswordDialog: false }) {
    const open = vi.fn();
    const state = signal<string>('unknown');
    const saves = new Subject<unknown>();
    const serverSettings = {
      ...settings,
      serverSettings: signal(undefined),
      askForInitialPasswordConfig: signal(true),
      showWelcomePage: signal(true),
      setShownWelcomePage: vi.fn(() => saves),
    };
    TestBed.configureTestingModule({
      imports: [LayoutComponent],
      providers: [
        provideRouter([]),
        {
          provide: LayoutState,
          useValue: {
            themeMode: signal('server'),
            isNavOpen: signal(true),
            sidenavType: signal('simple'),
            setThemeMode: () => {},
            loadServerTheme: () => {},
          },
        },
        { provide: BackupsState, useValue: { getBackups: () => {} } },
        { provide: RelayconfigState, useValue: { relayIsEnabled: signal(false) } },
        { provide: ShipDialogService, useValue: { open } },
        { provide: NotificationsState, useValue: { init: () => {} } },
        { provide: AppAuthState, useValue: { logout: () => {} } },
        { provide: IdleLogoutState, useValue: { watch: () => {} } },
        { provide: ServerSettingsService, useValue: serverSettings },
        {
          provide: SysinfoState,
          useValue: { allOptions: signal([]), systemInfo: signal({ MachineName: 'test-machine' }) },
        },
        { provide: RemoteControlState, useValue: { state } },
      ],
    });
    TestBed.overrideComponent(LayoutComponent, {
      remove: { imports: [ServiceHubComponent] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(LayoutComponent);
    fixture.detectChanges();
    return { fixture, open, state, navigate, serverSettings, saves };
  }

  it('still shows the welcome page when the remote control state becomes inactive after the dialog opened', () => {
    const { fixture, open, state, navigate } = setup();
    expect(open).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();

    state.set('inactive');
    fixture.detectChanges();

    expect(open).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/welcome']);
  });

  it('saves that the welcome page is not needed, once, when the machine is already connected', () => {
    const { fixture, state, navigate, serverSettings, saves } = setup();

    state.set('connected');
    fixture.detectChanges();

    expect(navigate).not.toHaveBeenCalled();
    expect(serverSettings.setShownWelcomePage).toHaveBeenCalledTimes(1);
    expect(saves.observed).toBe(true);

    // A failed save is not tried again when the state changes later
    saves.error(new Error('rejected'));
    state.set('connecting');
    fixture.detectChanges();

    expect(serverSettings.setShownWelcomePage).toHaveBeenCalledTimes(1);
  });

  it('does not open the password dialog again in a recreated layout', () => {
    const { open, serverSettings } = setup();
    expect(open).toHaveBeenCalledTimes(1);
    expect(serverSettings.hasShownPasswordDialog).toBe(true);

    const second = TestBed.createComponent(LayoutComponent);
    second.detectChanges();

    expect(open).toHaveBeenCalledTimes(1);
  });
});
