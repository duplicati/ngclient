import { type Page, type Route } from '@playwright/test';
import { expect, test } from './fixtures/authenticated';

const first = 'file:///mnt/one';
const second = 'file:///mnt/two';
const third = 'ssh://example.test/backups';

const raid0Options = Array.from({ length: 10 }, (_, index) => ({
  Name: `raid0-destination-${index + 1}`,
  Type: 'Password',
  ShortDescription: `Destination ${index + 1}`,
}));

test.beforeEach(async ({ page, serverApi }) => {
  void serverApi;
  await page.route('**/api/v1/systeminfo', (route) =>
    route.fulfill({
      json: {
        Version: 'Browser test',
        DirectorySeparator: '/',
        BackendModules: [
          {
            Key: 'raid0',
            DisplayName: 'RAID 0 (striping)',
            Options: [...raid0Options, { Name: 'raid0-test-option', Type: 'String', ShortDescription: 'Other option' }],
          },
        ],
        EncryptionModules: [],
        CompressionModules: [],
        GenericModules: [],
        Options: [],
        ServerOnlyOptions: [],
        SpecialFolders: [],
        APIExtensions: ['v1:websocket', 'v1:websocket:authenticate', 'v1:subscribe:backuplist'],
      },
    })
  );
  await page.route('**/api/v2/connection-strings', (route) => route.fulfill({ json: { Success: true, Data: [] } }));
});

async function openSavedBackup(page: Page, targetUrl: string) {
  const saves: Route[] = [];
  await page.route('**/api/v1/backup/42', async (route) => {
    if (route.request().method() === 'PUT') {
      saves.push(route);
      return;
    }
    await route.fulfill({
      json: {
        Backup: {
          ID: '42',
          Name: 'Striped backup',
          Description: '',
          Sources: ['/source/'],
          Settings: [{ Name: '--no-encryption', Value: 'True' }],
          TargetURL: targetUrl,
          Filters: [],
          Metadata: {},
          OperationType: 'Backup',
        },
        Schedule: null,
      },
    });
  });
  await page.evaluate(() => {
    history.pushState(null, '', '/backup/42/destination');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('group', { name: /Destinations/ })).toBeVisible();
  return saves;
}

async function submit(page: Page) {
  await page.evaluate(() => {
    history.pushState(null, '', '/backup/42/options');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
}

const destination = (page: Page, number: number) =>
  page.getByRole('textbox', { name: `Destination ${number}`, exact: true });

test('edits the RAID 0 destinations and saves them numbered without gaps', async ({ authenticatedPage: page }) => {
  const saves = await openSavedBackup(
    page,
    `raid0://?raid0-destination-1=${encodeURIComponent(first)}&raid0-destination-2=${encodeURIComponent(second)}`
  );

  await expect(destination(page, 1)).toHaveValue(first);
  await expect(destination(page, 2)).toHaveValue(second);
  // The numbered options are the fields above, not advanced options
  await expect(page.locator('app-single-destination').getByText('Destination 3', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove destination 1', exact: true })).toBeDisabled();

  await page.getByRole('button', { name: 'Add destination', exact: true }).click();
  await destination(page, 3).fill(third);
  await page.getByRole('button', { name: 'Remove destination 2', exact: true }).click();
  await expect(destination(page, 2)).toHaveValue(third);
  await expect(destination(page, 3)).toHaveCount(0);

  await submit(page);
  await expect.poll(() => saves.length).toBe(1);
  const targetUrl: string = saves[0].request().postDataJSON().Backup.TargetURL;
  const params = new URLSearchParams(targetUrl.split('?')[1]);
  expect(targetUrl.startsWith('raid0://?')).toBe(true);
  expect([...params.keys()].sort()).toEqual(['raid0-destination-1', 'raid0-destination-2']);
  expect(params.get('raid0-destination-1')).toBe(first);
  expect(params.get('raid0-destination-2')).toBe(third);
  await saves[0].fulfill({ json: {} });
});

test('does not save a RAID 0 destination with one destination or a value that is not a URL', async ({
  authenticatedPage: page,
}) => {
  const saves = await openSavedBackup(
    page,
    `raid0://?raid0-destination-1=${encodeURIComponent(first)}&raid0-destination-2=${encodeURIComponent(second)}`
  );

  await destination(page, 2).fill('');
  await expect(page.getByRole('alert')).toHaveText('RAID 0 needs at least two destinations.');
  await destination(page, 2).fill('not a url');
  await expect(page.getByRole('alert')).toHaveText('Destination 2 is not a URL.');

  await submit(page);
  await expect(page.getByRole('dialog')).toContainText('Destination 2 is not a URL.');
  expect(saves).toHaveLength(0);
});
