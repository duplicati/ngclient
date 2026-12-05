import { expect, test } from './fixtures/authenticated';

test.beforeEach(async ({ page, serverApi }) => {
  void serverApi;
  const originalSystemInfo = {
    Version: 'Browser test',
    DirectorySeparator: '/',
    BackendModules: [
      {
        Key: 's3',
        Options: [
          { Name: 's3-server-name', Type: 'String' },
          { Name: 's3-location-constraint', Type: 'String' },
        ],
      },
      { Key: 'gcs', Options: [{ Name: 'gcs-location', Type: 'String' }] },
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
  };
  await page.route('**/api/v1/systeminfo', (route) => route.fulfill({ json: originalSystemInfo }));
});

test('loads destination options only for the visible provider fields', async ({ authenticatedPage: page }) => {
  await page.route('**/api/v2/connection-strings', (route) => route.fulfill({ json: { Success: true, Data: [] } }));
  await page.route('**/api/v1/backupdefaults', (route) =>
    route.fulfill({
      json: {
        Backup: {
          Name: 'Destination option loading',
          TargetURL: null,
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

  const requests: string[] = [];
  await page.route(/\/api\/v1\/webmodule\/(?:s3|gcs|openstack|storj)-getconfig$/, (route) => {
    const module = new URL(route.request().url()).pathname.split('/').at(-1);
    const option = Object.values(route.request().postDataJSON())[0];
    requests.push(module + ':' + option);
    return route.fulfill({ json: { Result: { Example: 's3.example.amazonaws.com' } } });
  });

  await page.evaluate(() => {
    history.pushState(null, '', '/backup/new/destination');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  const search = page.getByPlaceholder('Search for destination...');
  await search.fill('Google Cloud Storage');
  await expect(page.locator('app-destination-list-item').filter({ hasText: 'Google Cloud Storage' })).toBeVisible();
  expect(requests).toEqual([]);

  await search.fill('Amazon S3');
  const amazon = page.locator('app-destination-list-item').filter({ hasText: 'Amazon S3' });
  await expect(amazon).toBeVisible();
  expect(requests).toEqual([]);
  await amazon.getByRole('button', { name: 'Choose', exact: true }).click();
  const editor = page.locator('app-single-destination');
  await expect(editor).toBeVisible();
  await expect.poll(() => [...requests].sort()).toEqual(['s3-getconfig:Providers', 's3-getconfig:RegionHosts']);

  await page.route('**/api/v1/backup/42', (route) =>
    route.fulfill({
      json: {
        Backup: {
          ID: '42',
          Name: 'Existing S3 destination',
          TargetURL:
            's3://example-bucket?use-ssl=true&s3-server-name=s3.amazonaws.com&s3-location-constraint=eu-west-1',
          Sources: ['/source/'],
          Settings: [{ Name: '--no-encryption', Value: 'true' }],
          Filters: [],
          OperationType: 'Backup',
        },
        Schedule: null,
      },
    })
  );
  await page.evaluate(() => {
    history.pushState(null, '', '/backup/42/destination');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect
    .poll(() => [...requests].sort())
    .toEqual(['s3-getconfig:Providers', 's3-getconfig:RegionHosts', 's3-getconfig:Regions']);
});
