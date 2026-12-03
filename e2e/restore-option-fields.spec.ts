import { type Page, type Route } from '@playwright/test';
import type { RestoreInputDto } from '../projects/ngclient/src/app/core/openapi';
import { expect, test } from './fixtures/authenticated';

type Scenario = {
  /** The source of the backup, as the server stores it */
  sources: string[];
  /** The folder the backup holds */
  root: string;
  /** The kind of data the server reports for the folder */
  extType?: string;
  restoreModules?: string[];
  secondaryDestinations?: { UrlKey: string; TargetUrl: string }[];
};

async function openRestoreOptions(page: Page, loginRequests: Route[], scenario: Scenario) {
  await page.route('**/api/v1/systeminfo', (route) =>
    route.fulfill({
      json: {
        Version: 'Browser test',
        DirectorySeparator: '/',
        BackendModules: [],
        EncryptionModules: [],
        CompressionModules: [],
        GenericModules: [],
        Options: [],
        ServerOnlyOptions: [],
        SpecialFolders: [],
        RestoreDestinationProviderModules: (scenario.restoreModules ?? []).map((Key) => ({ Key, Options: [] })),
        APIExtensions: [
          'v1:websocket',
          'v1:websocket:authenticate',
          'v1:subscribe:backuplist',
          'v1:subscribe:notifications',
          'v1:subscribe:remotecontrol',
          'v1:backup:restore-options',
          'v2:backup:list-filesets',
          'v2:backup:list-folder',
        ],
      },
    })
  );
  await page.route('**/api/v1/backup/42/isactive', (route) => route.fulfill({ json: { Active: false } }));
  await page.route('**/api/v1/backup/42', (route) =>
    route.fulfill({
      json: {
        Backup: {
          ID: '42',
          Name: 'Restore option fields',
          OperationType: 'Backup',
          IsTemporary: false,
          DBPathExists: true,
          Sources: scenario.sources,
          AdditionalTargetURLs: scenario.secondaryDestinations ?? [],
          Settings: [],
          Metadata: {},
        },
      },
    })
  );
  await page.route('**/api/v2/backup/list-filesets', (route) =>
    route.fulfill({ json: { Success: true, Data: [{ Version: 0, Time: '2026-11-06T12:00:00Z' }] } })
  );
  await page.route('**/api/v2/backup/list-folder', (route) => {
    const Data =
      route.request().postDataJSON().Paths === null
        ? [
            {
              Path: scenario.root,
              IsDirectory: true,
              Size: -1,
              Metadata: scenario.extType ? { ExtType: scenario.extType } : null,
            },
          ]
        : [{ Path: scenario.root + 'item.dat', IsDirectory: false, Size: 20, Metadata: null }];
    return route.fulfill({ json: { Success: true, Data, PageInfo: {} } });
  });
  await page.route('**/api/v1/filesystem*', (route) => route.fulfill({ json: [] }));
  const restores: Route[] = [];
  await page.route('**/api/v1/backup/*/restore', (route) => {
    // Held, as these tests end when the restore is submitted
    restores.push(route);
  });
  // The folders a restore to the tenant can write to
  await page.route('**/api/v1/webmodule/office365', (route) =>
    route.fulfill({ json: { Status: 'OK', Result: { '/users/': JSON.stringify({ 'o365:Type': 'UserType' }) } } })
  );

  await page.goto('/login');
  await page.getByPlaceholder('Enter your password').fill('browser-test-password');
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await expect.poll(() => loginRequests.length).toBe(1);
  await loginRequests[0].fulfill({ json: { AccessToken: 'restore-test-token', RefreshNonce: 'restore-test-nonce' } });
  await expect(page.getByRole('heading', { name: 'My backups', exact: true })).toBeVisible();
  await page.evaluate(() => {
    history.pushState(null, '', '/restore/42/select-files');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { name: 'Select files', exact: true })).toBeVisible();

  const file = page
    .getByRole('tree', { name: 'Files and folders', exact: true })
    .getByRole('treeitem', { name: 'item.dat', exact: true });
  await file.click();
  await expect(file).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Restore options', exact: true })).toBeVisible();

  return restores;
}

const radio = (page: Page, text: string) => page.locator('sh-radio').filter({ hasText: text });
const toggle = (page: Page, text: string) => page.locator('sh-toggle').filter({ hasText: text });

async function submit(page: Page, restores: Route[]) {
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(() => restores.length).toBe(1);
  return restores[0].request().postDataJSON() as RestoreInputDto;
}

const office365: Scenario = {
  sources: ['@/office365/|office365://tenant?office365-tenant-id=tenant&office365-client-id=client'],
  root: '/office365/',
  extType: 'o365',
};

test('restores Microsoft 365 mailboxes to an Outlook data file', async ({ page, serverApi }) => {
  const restores = await openRestoreOptions(page, serverApi.loginRequests, {
    ...office365,
    restoreModules: ['office365', 'office365-pst'],
  });

  await radio(page, 'Outlook data file (.pst)').click();
  await expect(page.locator('#pstFileName')).toHaveValue('mailbox.pst');
  await expect(page.getByText('How do you want to handle existing files?')).toHaveCount(0);

  await page.locator('app-file-tree').getByRole('button', { name: 'Manually type path', exact: true }).click();
  await page.locator('#pstFolder').fill('/exports');
  await page.locator('#pstFileName').fill('anna');
  await toggle(page, 'Replace the Outlook data file if it exists').click();

  const restore = await submit(page, restores);
  expect(restore.restore_path).toBe('@office365-pst:///exports/anna.pst');
  expect(restore.overwrite).toBe(true);
  expect(restore.skip_metadata).toBe(false);
});

test('does not offer an Outlook data file when the server cannot write one', async ({ page, serverApi }) => {
  await openRestoreOptions(page, serverApi.loginRequests, { ...office365, restoreModules: ['office365'] });

  await expect(radio(page, 'Same Microsoft 365 Tenant')).toBeVisible();
  await expect(radio(page, 'Outlook data file (.pst)')).toHaveCount(0);
});

test('restores to the Microsoft 365 tenant and leaves existing items alone', async ({ page, serverApi }) => {
  const restores = await openRestoreOptions(page, serverApi.loginRequests, {
    ...office365,
    restoreModules: ['office365'],
  });

  await radio(page, 'Same Microsoft 365 Tenant').click();
  const folder = page.locator('app-file-tree').getByRole('treeitem', { name: 'users', exact: true });
  await folder.click();
  await expect(page.locator('#path')).toHaveValue('/users/');
  await toggle(page, 'Ignore existing resources in the destination').click();

  const restore = await submit(page, restores);
  expect(restore.restore_path).toContain('@office365://users%2F?');
  expect(restore.restore_path).toContain('office365-ignore-existing=true');
});

test('restores from a secondary destination to a typed folder', async ({ page, serverApi }) => {
  const restores = await openRestoreOptions(page, serverApi.loginRequests, {
    sources: ['/archive/'],
    root: '/archive/',
    secondaryDestinations: [
      { UrlKey: 'first', TargetUrl: 'file:///first' },
      { UrlKey: 'second', TargetUrl: 'file:///second' },
    ],
  });

  const copies: string[] = [];
  await page.route('**/api/v1/backup/42/copytotemp*', (route) => {
    copies.push(new URL(route.request().url()).searchParams.get('destination') ?? '');
    return route.fulfill({ json: { ID: 'restore-copy' } });
  });

  const primary = radio(page, 'Primary destination').locator('input');
  const secondary = page.locator('.restore-source sh-radio input').nth(2);
  await expect(primary).toBeChecked();
  await secondary.check();
  await expect(primary).not.toBeChecked();

  await radio(page, 'Pick location').click();
  await page.getByRole('button', { name: 'Manually type path', exact: true }).click();
  await page.locator('#path').fill('/restored');

  const restore = await submit(page, restores);
  expect(restore.restore_path).toBe('/restored');
  // A restore from a secondary destination runs on a copy of the backup that reads from it
  expect(copies).toEqual(['second']);
});

test('restores a disk image to an image file in the chosen format', async ({ page, serverApi }) => {
  const restores = await openRestoreOptions(page, serverApi.loginRequests, {
    sources: ['@/disk/|diskimage:///dev/sda'],
    root: '/disk/',
    extType: 'diskimage',
    restoreModules: ['diskimage', 'diskimage-file'],
  });

  await radio(page, 'Image file').click();
  const raw = radio(page, 'Raw image (.img)').locator('input');
  const vhd = radio(page, '(.vhd)').locator('input');
  await expect(raw).toBeChecked();

  await page.locator('app-file-tree').getByRole('button', { name: 'Manually type path', exact: true }).click();
  await page.locator('#imageFolder').fill('/images');
  await page.locator('#imageFileName').fill('disk.img');
  await vhd.check();
  await expect(raw).not.toBeChecked();
  await expect(page.locator('#imageFileName')).toHaveValue('disk.vhd');
  await toggle(page, 'Replace').click();

  const restore = await submit(page, restores);
  expect(restore.restore_path).toContain('/images/disk.vhd');
  expect(restore.overwrite).toBe(true);
});
