import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ShipAlertService } from '@ship-ui/core/ship-alert';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENVIRONMENT_TOKEN } from '../../../environments/environment-token';
import { httpInterceptor } from '../interceptors/http.interceptor';
import { DuplicatiServer, SystemInfoDto } from '../openapi';
import { client } from '../openapi/client.gen';
import { AppAuthState } from '../states/app-auth.state';
import { SysinfoState } from '../states/sysinfo.state';
import { LOCALSTORAGE } from './localstorage.token';
import { ServerRestartService } from './server-restart.service';
import { ServerStateService } from './server-state.service';

type ConnectionStatus = 'connected' | 'disconnected' | 'connecting' | 'authenticating';

const SUPPORTED: Partial<SystemInfoDto> = {
  RestartSupported: true,
  RestartUnsupportedReason: null,
  APIExtensions: ['v1:serverstate:restart'],
};

function serverStateMock(method: 'websocket' | 'longpoll' = 'websocket') {
  const connectionStatus = signal<ConnectionStatus>('connected');
  return { connectionStatus, value: { connectionStatus, getConnectionMethod: () => method } };
}

describe('ServerRestartService', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(method: 'websocket' | 'longpoll' = 'websocket') {
    const info = signal<Partial<SystemInfoDto>>(SUPPORTED);
    const state = serverStateMock(method);
    const confirmations: ((value: boolean) => void)[] = [];
    const open = vi.fn((_component: unknown, options: { closed: (value: boolean) => void }) => {
      confirmations.push(options.closed);
    });
    const requests: Subject<unknown>[] = [];
    const restart = vi.fn(() => {
      const response = new Subject<unknown>();
      requests.push(response);
      return response;
    });
    TestBed.configureTestingModule({
      providers: [
        ServerRestartService,
        { provide: DuplicatiServer, useValue: { postApiV1ServerstateRestart: restart } },
        { provide: ShipDialogService, useValue: { open } },
        { provide: SysinfoState, useValue: { systemInfo: info } },
        { provide: ServerStateService, useValue: state.value },
      ],
    });
    const service = TestBed.inject(ServerRestartService);
    TestBed.tick();
    return { service, info, connectionStatus: state.connectionStatus, open, confirmations, restart, requests };
  }

  function accept(requests: Subject<unknown>[]) {
    requests[0].next(null);
    requests[0].complete();
  }

  it('is not supported, and gives the reason, when the server cannot restart', () => {
    const { service, info, open } = setup();
    info.set({ RestartSupported: false, RestartUnsupportedReason: 'Running in Docker', APIExtensions: [] });
    expect(service.supported()).toBe(false);
    expect(service.unsupportedReason()).toBe('Running in Docker');
    service.restart();
    expect(open).not.toHaveBeenCalled();
  });

  it('is not supported by a server without the restart API', () => {
    const { service, info } = setup();
    info.set({ RestartSupported: true, APIExtensions: [] });
    expect(service.supported()).toBe(false);
  });

  it('asks for confirmation and only posts after it', () => {
    const { service, open, confirmations, restart } = setup();
    service.restart();
    service.restart();
    expect(open).toHaveBeenCalledTimes(1);
    expect(restart).not.toHaveBeenCalled();
    confirmations[0](false);
    expect(restart).not.toHaveBeenCalled();
    service.restart();
    confirmations[1](true);
    expect(restart).toHaveBeenCalledTimes(1);
    expect(service.requestPending()).toBe(true);
    expect(service.canRestart()).toBe(false);
  });

  it('rechecks server support when confirmation closes', () => {
    const { service, info, confirmations, restart } = setup();
    service.restart();
    info.set({ RestartSupported: false, RestartUnsupportedReason: 'No helper', APIExtensions: [] });
    confirmations[0](true);
    expect(restart).not.toHaveBeenCalled();
  });

  it('is restarting from the accepted request until the websocket reconnects', () => {
    const { service, confirmations, requests, connectionStatus } = setup();
    service.restart();
    confirmations[0](true);
    accept(requests);
    expect(service.requestPending()).toBe(false);
    expect(service.restarting()).toBe(true);

    // Still connected to the old instance
    TestBed.tick();
    expect(service.restarting()).toBe(true);

    connectionStatus.set('disconnected');
    TestBed.tick();
    connectionStatus.set('connecting');
    TestBed.tick();
    expect(service.restarting()).toBe(true);

    connectionStatus.set('connected');
    TestBed.tick();
    expect(service.restarting()).toBe(false);
    expect(service.canRestart()).toBe(true);
  });

  it('does not take a long-poll that is in progress as a lost connection', () => {
    const { service, confirmations, requests, connectionStatus } = setup('longpoll');
    service.restart();
    confirmations[0](true);
    accept(requests);

    connectionStatus.set('connecting');
    TestBed.tick();
    connectionStatus.set('connected');
    TestBed.tick();
    expect(service.restarting()).toBe(true);

    connectionStatus.set('disconnected');
    TestBed.tick();
    connectionStatus.set('connected');
    TestBed.tick();
    expect(service.restarting()).toBe(false);
  });

  it('allows another attempt after a refused request and is not restarting', () => {
    const { service, confirmations, restart, requests } = setup();
    service.restart();
    confirmations[0](true);
    requests[0].error(new Error('refused'));
    expect(service.requestPending()).toBe(false);
    expect(service.restarting()).toBe(false);
    service.restart();
    confirmations[1](true);
    expect(restart).toHaveBeenCalledTimes(2);
  });
});

// The real client and HTTP interceptor, so the refusal from the server reaches the user
describe('ServerRestartService request', () => {
  let originalConfig: ReturnType<typeof client.getConfig>;

  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
    } finally {
      TestBed.resetTestingModule();
      // setConfig merges the headers, so giving back the saved ones would double every value.
      // It keeps a key that is not given, so the ones set here are named to clear those the saved config lacks.
      const { headers: _headers, ...config } = originalConfig;
      client.setConfig({ baseUrl: undefined, httpClient: undefined, throwOnError: undefined, ...config });
      expect(client.getConfig().baseUrl).toBe(originalConfig.baseUrl);
    }
  });

  async function setup() {
    originalConfig = client.getConfig();
    const alerts = { error: vi.fn() };
    let closed!: (value: boolean) => void;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([httpInterceptor])),
        provideHttpClientTesting(),
        DuplicatiServer,
        { provide: ShipAlertService, useValue: alerts },
        {
          provide: ShipDialogService,
          useValue: { open: (_c: unknown, options: { closed: (value: boolean) => void }) => (closed = options.closed) },
        },
        { provide: SysinfoState, useValue: { systemInfo: signal(SUPPORTED) } },
        { provide: ServerStateService, useValue: serverStateMock().value },
        { provide: AppAuthState, useValue: { token: () => 'token' } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: LOCALSTORAGE, useValue: { getItem: () => null } },
        {
          provide: ENVIRONMENT_TOKEN,
          useValue: { production: false, baseUrl: '/api', machineServerUrl: '', defaultTimeout: 30_000 },
        },
      ],
    });
    client.setConfig({ baseUrl: '/test-proxy', httpClient: TestBed.inject(HttpClient), throwOnError: true });
    const service = TestBed.inject(ServerRestartService);
    service.restart();
    closed(true);
    // The generated client builds the request asynchronously
    await new Promise((resolve) => setTimeout(resolve, 0));
    const request = TestBed.inject(HttpTestingController).expectOne('/test-proxy/api/v1/serverstate/restart');
    return { service, alerts, request };
  }

  it('posts the restart and is restarting once the server accepts it', async () => {
    const { service, alerts, request } = await setup();
    expect(request.request.method).toBe('POST');
    request.flush(null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(service.restarting()).toBe(true);
    expect(alerts.error).not.toHaveBeenCalled();
  });

  it('shows the error when the server refuses with 409', async () => {
    const { service, alerts, request } = await setup();
    const message = 'A task is running or waiting; wait for the queue to be empty before restarting';
    request.flush({ Error: message }, { status: 409, statusText: 'Conflict' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(alerts.error).toHaveBeenCalledWith(message);
    expect(service.restarting()).toBe(false);
    expect(service.requestPending()).toBe(false);
  });
});
