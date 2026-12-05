import { expect, test } from './fixtures/authenticated';

test.beforeEach(async ({ page, serverApi }) => {
  void serverApi;
  await page.route('**/api/v1/systeminfo', (route) =>
    route.fulfill({
      json: {
        Version: 'Browser test',
        DirectorySeparator: '/',
        DefaultOAuthURL: 'https://oauth.example.test/',
        BackendModules: [
          { Key: 'dropbox', Options: [{ Name: 'authid', Type: 'Password', ShortDescription: 'AuthID' }] },
        ],
        EncryptionModules: [],
        CompressionModules: [],
        GenericModules: [],
        Options: [],
        ServerOnlyOptions: [],
        SpecialFolders: [],
        APIExtensions: [
          'v1:websocket',
          'v1:websocket:authenticate',
          'v1:subscribe:backuplist',
          'v1:subscribe:notifications',
          'v1:subscribe:remotecontrol',
        ],
      },
    })
  );
});

test('retries destination OAuth after a blocked, closed, or failed popup', async ({
  authenticatedPage: page,
  context,
}) => {
  await context.route('https://oauth.example.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
        <button onclick="opener.postMessage('error:access_denied', '*')">Reject</button>
        <button onclick="opener.postMessage('authid:fixture-token', '*')">Authorize</button>
      `,
    })
  );
  await page.route('**/api/v2/connection-strings', (route) => route.fulfill({ json: { Success: true, Data: [] } }));
  await page.route('**/api/v1/backupdefaults', (route) =>
    route.fulfill({
      json: {
        Backup: {
          Name: 'OAuth retry',
          TargetURL: 'dropbox://folder?authid=previous',
          Sources: ['/source/'],
          Settings: [{ Name: '--no-encryption', Value: 'true' }],
          Filters: [],
          OperationType: 'Backup',
        },
        Schedule: null,
        ApplicationOptions: [],
      },
    })
  );
  await page.evaluate(() => {
    history.pushState(null, '', '/backup/new/destination');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  const destination = page.locator('app-single-destination');
  const authorize = destination.getByRole('button', { name: 'AuthID', exact: true });
  const alert = destination.getByRole('alert');

  await page.evaluate(() => {
    const original = window.open;
    window.open = () => {
      window.open = original;
      return null;
    };
  });
  await authorize.press('Enter');
  await expect(alert).toContainText('authorization window was blocked');

  const open = async () => {
    const opening = page.waitForEvent('popup');
    await authorize.press('Enter');
    return opening;
  };
  const closed = await open();
  await closed.close();
  await expect(alert).toContainText('authorization window was closed');

  const rejected = await open();
  await rejected.getByRole('button', { name: 'Reject' }).click();
  await expect(alert).toContainText('Authorization failed');

  const cancelled = await open();
  await destination.getByRole('button', { name: 'Cancel authorization' }).press('Enter');
  await expect.poll(() => cancelled.isClosed()).toBe(true);
  await expect(alert).toHaveCount(0);

  const successful = await open();
  await successful.getByRole('button', { name: 'Authorize' }).click();
  await expect(destination.locator('input[autocomplete="new-password"]')).toHaveValue('fixture-token');
  await expect(alert).toHaveCount(0);
  await expect(authorize).toBeVisible();
});
