import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/authenticated';

test.beforeEach(async ({ page, serverApi }) => {
  void serverApi;
  await page.route('**/api/v1/systeminfo', (route) =>
    route.fulfill({
      json: {
        Version: 'Browser test',
        DirectorySeparator: '/',
        BackendModules: [
          { Key: 'pcloud', Options: [{ Name: 'authid', Type: 'Password', ShortDescription: 'AuthID' }] },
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
  await page.route('**/api/v2/connection-strings', (route) => route.fulfill({ json: { Success: true, Data: [] } }));
});

async function openDestination(page: Page, server: string) {
  await page.route('**/api/v1/backupdefaults', (route) =>
    route.fulfill({
      json: {
        Backup: {
          Name: 'Enumeration',
          TargetURL: `pcloud://${server}/folder?authid=token`,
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
  return page.locator('app-single-destination sh-select').filter({ hasText: 'Server' });
}

test('picks an enumeration value from the styled select', async ({ authenticatedPage: page }) => {
  const select = await openDestination(page, 'api.pcloud.com');
  await expect(page.locator('app-single-destination select')).toHaveCount(0);
  await expect(select.locator('input')).toHaveValue('api.pcloud.com');
  await expect(select).toContainText('pCloud Global');

  await select.click();
  await select.getByRole('option', { name: /pCloud Europe/ }).click();
  await expect(select.locator('input')).toHaveValue('eapi.pcloud.com');
  await expect(select).toContainText('pCloud Europe');
});

test('keeps a saved enumeration value that is not in the list', async ({ authenticatedPage: page }) => {
  const select = await openDestination(page, 'custom.pcloud.example');
  await expect(select.locator('input')).toHaveValue('custom.pcloud.example');

  await select.click();
  await expect(select.getByRole('option')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(select.locator('input')).toHaveValue('custom.pcloud.example');
});
