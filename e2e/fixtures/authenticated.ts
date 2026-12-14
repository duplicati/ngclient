import { test as base, expect, type Page, type Request, type Route, type WebSocketRoute } from '@playwright/test';

export const sessionNonceKey = 'refreshNonce';
export const persistentNonceKey = 'v1:persist:duplicati:refreshNonce';

async function setupAuthentication(
  page: Page,
  initialBackups: unknown[],
  initialServerSettings: Record<string, string>,
  extraApiExtensions: string[] = [],
  powerModeProviders: string[] = [],
  holdServerSettings = false
) {
  const loginRequests: Route[] = [];
  const refreshRequests: Route[] = [];
  const settingsRequests: Route[] = [];
  // With holdServerSettings, GET /api/v1/serversettings waits here and the WebSocket never sends the settings
  const settingsLoads: Route[] = [];
  const uiSettings: Record<string, string> = {};
  const requests: Request[] = [];
  const unexpectedRequests: string[] = [];
  const socketTokens: string[] = [];
  const pageErrors: string[] = [];
  const sockets = new Set<WebSocketRoute>();
  const subscriptions: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // Each test has a fresh browser context. Do not clear storage on reload:
  // the second navigation must use the nonce saved by the real login flow.
  await page.addInitScript(() => localStorage.setItem('v1:duplicati:locale', 'en-US'));

  const serverSettings = {
    'shown-welcome-page-v1': 'True',
    'has-asked-for-password-change': 'True',
    'machine-name': 'Browser test server',
    'startup-delay': '',
    ...initialServerSettings,
  };
  const serverStatus = {
    Type: 'legacystatus',
    ProgramState: 'Running',
    ActiveTask: null,
    SchedulerQueueIds: [],
    ProposedSchedule: [],
    LastEventID: 1,
    LastDataUpdateID: 1,
    LastNotificationUpdateID: 1,
  };
  const getResponses: Record<string, unknown> = {
    '/api/v1/systeminfo': {
      Version: 'Browser test',
      DefaultUsageReportLevel: 'information',
      StartedBy: 'TrayIcon',
      UserName: 'browser-test-user',
      BackendModules: [],
      EncryptionModules: [],
      CompressionModules: [],
      GenericModules: [],
      Options: [],
      ServerOnlyOptions: [],
      SpecialFolders: [],
      TimeZones: [
        { ID: 'UTC', DisplayName: '(UTC) Coordinated Universal Time', CurrentUTCOffset: '00:00:00' },
        { ID: 'Europe/Copenhagen', DisplayName: '(UTC+01:00) Central European Time', CurrentUTCOffset: '01:00:00' },
        { ID: 'America/New_York', DisplayName: 'Eastern Time', CurrentUTCOffset: '-05:00:00' },
      ],
      PowerModeProviders: powerModeProviders,
      APIExtensions: [
        'v1:websocket',
        'v1:websocket:authenticate',
        'v1:subscribe:backuplist',
        'v1:subscribe:notifications',
        'v1:subscribe:remotecontrol',
        ...extraApiExtensions,
      ],
    },
    '/api/v1/systeminfo/filtergroups': { FilterGroups: {} },
    '/api/v1/webmodules': [],
    '/api/v1/backups': initialBackups,
    '/api/v1/serversettings': serverSettings,
    '/api/v1/notifications': [],
    '/api/v1/remotecontrol/status': { State: 'inactive', CanEnable: false },
  };

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    requests.push(request);
    if (endpoint === '/api/v1/uisettings/ngclient' && ['GET', 'PATCH'].includes(request.method())) {
      if (request.method() === 'PATCH') Object.assign(uiSettings, request.postDataJSON());
      await route.fulfill({ json: uiSettings });
      return;
    }
    if (request.method() === 'POST' && endpoint === '/api/v1/auth/login') {
      loginRequests.push(route);
      return;
    }
    if (request.method() === 'POST' && endpoint === '/api/v1/auth/refresh') {
      refreshRequests.push(route);
      return;
    }
    if (request.method() === 'POST' && endpoint === '/api/v1/auth/status') {
      await route.fulfill({ status: 200, json: { authorized: false } });
      return;
    }
    if (request.method() === 'PATCH' && endpoint === '/api/v1/serversettings') {
      settingsRequests.push(route);
      return;
    }
    if (request.method() === 'GET' && endpoint === '/api/v1/serversettings' && holdServerSettings) {
      settingsLoads.push(route);
      return;
    }
    if (request.method() === 'GET' && endpoint === '/api/v1/serverstate') {
      // A pending long-poll is cancelled when the home page selects WebSocket.
      // Do not create an immediate-response polling loop in the test server.
      return;
    }
    if (request.method() === 'GET' && Object.hasOwn(getResponses, endpoint)) {
      await route.fulfill({ status: 200, json: getResponses[endpoint] });
      return;
    }
    unexpectedRequests.push(`${request.method()} ${endpoint}`);
    await route.abort();
  });

  const subscriptionResponses: Record<string, unknown> = {
    legacystatus: serverStatus,
    taskqueue: [],
    serversettings: serverSettings,
    backuplist: initialBackups,
    notifications: [],
    remotecontrol: { State: 'inactive', CanEnable: false },
  };
  await page.routeWebSocket('**/notifications*', (socket) => {
    sockets.add(socket);
    socket.onClose(() => sockets.delete(socket));
    socket.onMessage((message) => {
      const request = JSON.parse(String(message));
      if (request.Action === 'sub') subscriptions.push(request.Service);
      if (request.Action === 'auth') {
        socketTokens.push(request.Token);
        socket.send(JSON.stringify({ Version: 1, Success: true }));
      } else if (request.Action === 'sub' && request.Service === 'taskcompleted') {
        // An idle server acknowledges the subscription without completing a task.
        socket.send(
          JSON.stringify({ Version: 1, Type: 'reply', Id: request.Id, Service: request.Service, Success: true })
        );
      } else if (request.Action === 'sub' && request.Service === 'serversettings' && holdServerSettings) {
        // Stay silent, as a server would before its first settings update.
      } else if (request.Action === 'sub' && Object.hasOwn(subscriptionResponses, request.Service)) {
        socket.send(
          JSON.stringify(
            request.Service === 'legacystatus'
              ? serverStatus
              : { Type: request.Service, ApiVersion: 1, Data: subscriptionResponses[request.Service] }
          )
        );
      } else {
        unexpectedRequests.push(`WebSocket ${String(message)}`);
      }
    });
  });

  const sendBackupList = (backups: unknown[]) => {
    getResponses['/api/v1/backups'] = backups;
    subscriptionResponses.backuplist = backups;
    for (const socket of sockets) {
      socket.send(JSON.stringify({ Type: 'backuplist', ApiVersion: 1, Data: backups }));
    }
  };

  const sendServerStatus = (changes: Record<string, unknown>) => {
    Object.assign(serverStatus, changes, { LastEventID: serverStatus.LastEventID + 1 });
    for (const socket of sockets) socket.send(JSON.stringify(serverStatus));
  };

  const sendTaskQueue = (tasks: unknown[]) => {
    subscriptionResponses.taskqueue = tasks;
    for (const socket of sockets) {
      socket.send(JSON.stringify({ Type: 'taskqueue', ApiVersion: 1, Data: tasks }));
    }
  };

  const sendNotifications = (notifications: unknown[]) => {
    getResponses['/api/v1/notifications'] = notifications;
    subscriptionResponses.notifications = notifications;
    for (const socket of sockets) {
      socket.send(JSON.stringify({ Type: 'notifications', ApiVersion: 1, Data: notifications }));
    }
  };

  const sendRemoteControlStatus = (status: Record<string, unknown>) => {
    getResponses['/api/v1/remotecontrol/status'] = status;
    subscriptionResponses.remotecontrol = status;
    for (const socket of sockets) {
      socket.send(JSON.stringify({ Type: 'remotecontrol', ApiVersion: 1, Data: status }));
    }
  };
  /** Answers the held settings requests, and later ones at once. The WebSocket stays silent. */
  const releaseServerSettings = async () => {
    holdServerSettings = false;
    for (const route of settingsLoads.splice(0)) await route.fulfill({ status: 200, json: serverSettings });
  };
  return {
    loginRequests,
    refreshRequests,
    settingsRequests,
    settingsLoads,
    releaseServerSettings,
    uiSettings,
    requests,
    unexpectedRequests,
    socketTokens,
    pageErrors,
    subscriptions,
    sendBackupList,
    sendServerStatus,
    sendTaskQueue,
    sendNotifications,
    sendRemoteControlStatus,
    setSystemOptions: (options: unknown[]) =>
      Object.assign(getResponses['/api/v1/systeminfo'] as object, { Options: options }),
    setServerOnlyOptions: (names: string[]) =>
      Object.assign(getResponses['/api/v1/systeminfo'] as object, {
        ServerOnlyOptions: names.map((Name) => ({ Name })),
      }),
  };
}

type ServerApi = Awaited<ReturnType<typeof setupAuthentication>>;

export const test = base.extend<{
  serverApi: ServerApi;
  authenticatedPage: Page;
  initialBackups: unknown[];
  initialServerSettings: Record<string, string>;
  extraApiExtensions: string[];
  powerModeProviders: string[];
  holdServerSettings: boolean;
}>({
  initialBackups: [[], { option: true }],
  initialServerSettings: [{}, { option: true }],
  extraApiExtensions: [[], { option: true }],
  powerModeProviders: [[], { option: true }],
  holdServerSettings: [false, { option: true }],
  serverApi: async (
    { page, initialBackups, initialServerSettings, extraApiExtensions, powerModeProviders, holdServerSettings },
    use
  ) => {
    const api = await setupAuthentication(
      page,
      initialBackups,
      initialServerSettings,
      extraApiExtensions,
      powerModeProviders,
      holdServerSettings
    );
    await use(api);
    expect(api.unexpectedRequests, 'Unexpected API or WebSocket requests').toEqual([]);
    expect(api.pageErrors, 'Unhandled browser errors').toEqual([]);
  },
  authenticatedPage: async ({ page, serverApi }, use) => {
    // Exercise the real login UI rather than injecting an in-memory access token.
    await page.goto('/login');
    await page.getByPlaceholder('Enter your password').fill('browser-test-password');
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect.poll(() => serverApi.loginRequests.length).toBe(1);
    await serverApi.loginRequests[0].fulfill({
      status: 200,
      json: { AccessToken: 'fixture-access-token', RefreshNonce: 'fixture-refresh-nonce' },
    });
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'My backups', exact: true })).toBeVisible();
    await expect.poll(() => serverApi.socketTokens).toEqual(['fixture-access-token']);
    await use(page);
  },
});

export { expect };
