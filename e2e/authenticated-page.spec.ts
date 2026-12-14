import { expect, test, sessionNonceKey, persistentNonceKey } from './fixtures/authenticated';

test('provides the authenticated home screen with an idle server', async ({ authenticatedPage: page, serverApi }) => {
  await expect(page.getByRole('heading', { name: 'Backups', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Restores', exact: true })).toBeVisible();
  await expect(page.getByPlaceholder('Enter your password')).toHaveCount(0);
  const systemInfo = serverApi.requests.filter((request) => new URL(request.url()).pathname === '/api/v1/systeminfo');
  expect(systemInfo).toHaveLength(1);
  expect(systemInfo[0].headers()['authorization']).toBe('Bearer fixture-access-token');
  expect(serverApi.loginRequests[0].request().postDataJSON()).toEqual({
    Password: 'browser-test-password',
    RememberMe: false,
  });
  // A following test must not inherit this test's storage changes.
  await page.evaluate(
    ({ sessionKey, persistentKey }) => {
      sessionStorage.setItem(sessionKey, 'changed-by-test');
      localStorage.setItem(persistentKey, 'changed-by-test');
    },
    { sessionKey: sessionNonceKey, persistentKey: persistentNonceKey }
  );
});

test('starts with isolated nonce storage and request history', async ({ authenticatedPage: page, serverApi }) => {
  expect(
    await page.evaluate(
      ({ sessionKey, persistentKey }) => ({
        session: sessionStorage.getItem(sessionKey),
        persistent: localStorage.getItem(persistentKey),
      }),
      { sessionKey: sessionNonceKey, persistentKey: persistentNonceKey }
    )
  ).toEqual({ session: 'fixture-refresh-nonce', persistent: null });
  expect(serverApi.loginRequests).toHaveLength(1);
  expect(serverApi.refreshRequests).toHaveLength(0);
  expect(serverApi.socketTokens).toEqual(['fixture-access-token']);
});

test.describe('English UI with Czech browser language', () => {
  test.use({ locale: 'cs-CZ' });

  test('explicitly requests English server strings independently of Accept-Language', async ({
    authenticatedPage: page,
    serverApi,
  }) => {
    expect(await page.evaluate(() => navigator.language)).toBe('cs-CZ');
    expect(await page.evaluate(() => localStorage.getItem('v1:duplicati:locale'))).toBe('en-US');
    const systemInfo = serverApi.requests.filter((request) => new URL(request.url()).pathname === '/api/v1/systeminfo');
    expect(systemInfo).toHaveLength(1);
    expect(systemInfo[0].headers()['accept-language']).toMatch(/^cs-CZ/);
    expect(systemInfo[0].headers()['x-ui-language']).toBe('en');
    const authenticated = serverApi.requests.filter(
      (request) => request.headers()['authorization'] === 'Bearer fixture-access-token'
    );
    expect(authenticated.length).toBeGreaterThan(0);
    for (const request of authenticated) expect(request.headers()['x-ui-language']).toBe('en');
  });
});

test('shows the user the server runs as under the machine name', async ({ authenticatedPage: page }) => {
  const machine = page.locator('.machine-name');
  await expect(machine).toContainText('Browser test server');
  await expect(machine.locator('.machine-user')).toHaveText('browser-test-user');
});
