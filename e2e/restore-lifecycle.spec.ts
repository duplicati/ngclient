import { type Page, type Route } from '@playwright/test';
import type { RestoreInputDto } from '../projects/ngclient/src/app/core/openapi';
import { expect, test } from './fixtures/authenticated';

const newest = '2026-11-06T12:00:00Z';
const older = '2026-11-01T12:00:00Z';
const oldest = '2026-10-25T12:00:00Z';
const started = '2026-11-07T12:00:00Z';
const taskId = 73;

async function openRestore(
  page: Page,
  loginRequests: Route[],
  separator: string,
  source: string,
  extraExtensions: string[] = [],
  browseFileVersions = false
) {
  await page.route('**/api/v1/systeminfo', (route) =>
    route.fulfill({
      json: {
        Version: 'Browser test',
        DirectorySeparator: separator,
        BackendModules: [],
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
          'v2:backup:list-filesets',
          'v2:backup:list-folder',
          ...extraExtensions,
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
          Name: 'Restore lifecycle',
          OperationType: 'Backup',
          IsTemporary: false,
          DBPathExists: true,
          Sources: [source],
          Settings: [],
          Metadata: {},
        },
      },
    })
  );
  await page.route('**/api/v2/backup/list-filesets', (route) =>
    route.fulfill({
      json: {
        Success: true,
        Data: [
          { Version: 0, Time: newest },
          { Version: browseFileVersions ? 1 : 7, Time: older },
          ...(browseFileVersions ? [{ Version: 2, Time: oldest }] : []),
        ],
      },
    })
  );
  const sourceSeparator = source.startsWith('/') ? '/' : '\\';
  const folder = source + 'photos' + sourceSeparator;
  const listings: { Time: string; Paths: string[] | null }[] = [];
  const entry = (Path: string, IsDirectory = false) => ({
    Path,
    IsDirectory,
    Size: IsDirectory ? -1 : 20,
    Metadata: null,
  });
  await page.route('**/api/v2/backup/list-folder', (route) => {
    const body = route.request().postDataJSON();
    listings.push(body);
    const Data =
      body.Paths === null
        ? [entry(source, true)]
        : body.Paths[0] === folder
          ? [entry(folder + 'photo.jpg')]
          : [
              entry(source + (browseFileVersions || body.Time === older ? 'report.txt' : 'current.txt')),
              ...(browseFileVersions && body.Time === newest ? [entry(source + 'new?*.txt')] : []),
              entry(folder, true),
              entry(source + 'unselected.txt'),
            ];
    return route.fulfill({ json: { Success: true, Data, PageInfo: {} } });
  });
  await page.route('**/api/v1/filesystem*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/logdata/poll*', (route) => route.fulfill({ json: [] }));
  const restores: Route[] = [];
  await page.route('**/api/v1/backup/42/restore', (route) => {
    restores.push(route);
  });
  const tasks: Route[] = [];
  await page.route(`**/api/v1/task/${taskId}`, (route) => {
    tasks.push(route);
  });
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
  return { folder, listings, restores, tasks };
}

async function selectOlderFiles(page: Page) {
  const tree = page.getByRole('tree', { name: 'Files and folders', exact: true });
  await expect(tree.getByRole('treeitem', { name: 'current.txt', exact: true })).toBeVisible();
  await page.locator('app-select-files sh-select').click();
  await page.locator('li.option').filter({ hasText: '7:' }).click();
  const file = tree.getByRole('treeitem', { name: 'report.txt', exact: true });
  const folder = tree.getByRole('treeitem', { name: 'photos', exact: true });
  await expect(file).toBeVisible();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await file.click();
  await folder.click();
  await expect(file).toHaveAttribute('aria-checked', 'true');
  await expect(folder).toHaveAttribute('aria-checked', 'true');
  await folder.locator('.icon').first().click();
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.getByRole('treeitem', { name: 'photo.jpg', exact: true })).toBeVisible();
  await expect(tree.getByRole('treeitem', { name: 'unselected.txt', exact: true })).toHaveAttribute(
    'aria-checked',
    'false'
  );
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Restore options', exact: true })).toBeVisible();
}

async function chooseDestination(page: Page, destination: string) {
  await page.locator('sh-radio').filter({ hasText: 'Pick location' }).click();
  await page.getByRole('button', { name: 'Manually type path', exact: true }).click();
  await page.locator('app-advanced-options-settings input#path').fill(destination);
}

async function completeTask(page: Page, restores: Route[], tasks: Route[], failed = false) {
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(() => restores.length).toBe(1);
  await restores[0].fulfill({ json: { ID: taskId } });
  await expect(page).toHaveURL(`/restore/42/${taskId}/progress`);
  await expect.poll(() => tasks.length).toBe(1);
  await tasks[0].fulfill({ json: { ID: taskId, Status: 'Running', TaskStarted: started, TaskFinished: null } });
  await expect(page.getByRole('heading', { name: /Restore progress:/ })).toBeVisible();
  await expect.poll(() => tasks.length).toBe(2);
  await tasks[1].fulfill({
    json: {
      ID: taskId,
      Status: failed ? 'Failed' : 'Completed',
      TaskStarted: started,
      TaskFinished: '2026-11-07T12:00:10Z',
      ErrorMessage: failed ? 'Restore failed' : null,
    },
  });
  await expect(page.locator('sh-card').filter({ hasText: 'Restore completed' })).toBeVisible();
  await expect(page.locator(failed ? '.complete-failure' : '.complete-success')).toBeVisible();
  await expect(page.locator(failed ? '.complete-success' : '.complete-failure')).toHaveCount(0);
  return restores[0].request().postDataJSON() as RestoreInputDto;
}

for (const scenario of [
  {
    name: 'Unix backup on Windows',
    separator: '\\',
    source: '/archive/',
    destination: 'C:\\restored',
    overwrite: false,
  },
  {
    name: 'Windows backup on Unix',
    separator: '/',
    source: 'C:\\Archive\\',
    destination: '/restored',
    overwrite: true,
  },
]) {
  test(`restores an older version with an exact file and recursive folder: ${scenario.name}`, async ({
    page,
    serverApi,
  }) => {
    const { folder, listings, restores, tasks } = await openRestore(
      page,
      serverApi.loginRequests,
      scenario.separator,
      scenario.source
    );
    await selectOlderFiles(page);
    expect(listings.filter((x) => x.Time === older)).toEqual(
      expect.arrayContaining([expect.objectContaining({ Paths: null }), expect.objectContaining({ Paths: [folder] })])
    );
    await chooseDestination(page, scenario.destination);
    if (scenario.overwrite) {
      await page.locator('sh-radio').filter({ hasText: 'Overwrite' }).click();
    } else {
      await expect(page.locator('input[type=radio][value=saveTimestamp]')).toBeChecked();
    }
    const body = await completeTask(page, restores, tasks);
    expect(body).toMatchObject({
      time: older,
      restore_path: scenario.destination,
      overwrite: scenario.overwrite,
      permissions: false,
      skip_metadata: false,
      source_prefix: null,
      connection_string_id: null,
    });
    expect(body.paths).toHaveLength(2);
    expect(body.paths).toEqual(expect.arrayContaining([scenario.source + 'report.txt', folder + '*']));
    expect(body.paths).not.toContain(scenario.source + 'unselected.txt');
  });
}

test('submits the selected metadata and permissions options independently', async ({ page, serverApi }) => {
  const { restores, tasks } = await openRestore(page, serverApi.loginRequests, '/', '/archive/');
  await selectOlderFiles(page);
  await page.getByRole('heading', { name: 'Metadata settings', exact: true }).click();
  const toggle = (label: string) => page.locator('sh-toggle').filter({ hasText: label }).getByRole('checkbox');
  const metadata = toggle('Restore file metadata');
  const permissions = toggle('Restore read/write permissions');
  await expect(metadata).toBeChecked();
  await expect(permissions).not.toBeChecked();
  await metadata.uncheck();
  await permissions.check();
  expect(await completeTask(page, restores, tasks)).toMatchObject({ skip_metadata: true, permissions: true });
});

test('restores to a browser download when the server offers it', async ({ page, serverApi }) => {
  const { restores, tasks } = await openRestore(page, serverApi.loginRequests, '/', '/archive/', [
    'v1:backup:restore-download',
  ]);
  await selectOlderFiles(page);
  await expect(page.locator('.download-note')).toHaveCount(0);
  await page.locator('sh-radio').filter({ hasText: 'Download in the browser' }).click();
  await expect(page.locator('.download-note')).toBeVisible();
  const body = await completeTask(page, restores, tasks);
  expect(body).toMatchObject({ time: older, download: true, restore_path: null });
});

test('does not offer a browser download when the server does not report it', async ({ page, serverApi }) => {
  const { restores, tasks } = await openRestore(page, serverApi.loginRequests, '/', '/archive/');
  await selectOlderFiles(page);
  await expect(page.locator('sh-radio').filter({ hasText: 'Pick location' })).toBeVisible();
  await expect(page.locator('sh-radio').filter({ hasText: 'Download in the browser' })).toHaveCount(0);
  await chooseDestination(page, '/restored');
  const body = await completeTask(page, restores, tasks);
  expect(body).not.toHaveProperty('download');
  expect(body.restore_path).toBe('/restored');
});

test('shows a failed restore task as a failure rather than a successful completion', async ({ page, serverApi }) => {
  const { restores, tasks } = await openRestore(page, serverApi.loginRequests, '/', '/archive/');
  await selectOlderFiles(page);
  await chooseDestination(page, '/restored');
  const body = await completeTask(page, restores, tasks, true);
  expect(body.time).toBe(older);
});

test('options Back is a native link and Enter returns without starting a restore', async ({ page, serverApi }) => {
  const { restores } = await openRestore(page, serverApi.loginRequests, '/', '/archive/');
  await selectOlderFiles(page);
  const back = page.getByRole('link', { name: 'Go back', exact: true });
  await expect(back).toHaveAttribute('href', '/restore/42/select-files');
  await page.context().route('**/restore/42/select-files', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>File selection target</title>',
    })
  );
  const newPage = page.context().waitForEvent('page');
  await back.click({ modifiers: ['ControlOrMeta'] });
  const popup = await newPage;
  await expect(popup).toHaveURL(/\/restore\/42\/select-files$/);
  await expect(popup).toHaveTitle('File selection target');
  await popup.close();
  await expect(page).toHaveURL('/restore/42/options');
  expect(restores).toHaveLength(0);
  await back.focus();
  await back.press('Enter');
  await expect(page).toHaveURL('/restore/42/select-files');
  await expect(page.getByRole('heading', { name: 'Select files', exact: true })).toBeVisible();
  expect(restores).toHaveLength(0);
});

test('hides file versions when the server does not advertise the capability', async ({ page, serverApi }) => {
  const requests: string[] = [];
  await page.route('**/api/v1/backup/42/files?**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('all-versions')) requests.push(url.href);
    return route.fulfill({ json: {} });
  });
  await openRestore(page, serverApi.loginRequests, '/', '/archive/', ['v2:backup:delete-versions'], true);
  const tree = page.getByRole('tree', { name: 'Files and folders', exact: true });
  const report = tree.getByRole('treeitem', { name: 'report.txt', exact: true });
  await expect(report).toBeVisible();
  await expect(tree.getByRole('button', { name: /^Versions for/ })).toHaveCount(0);
  await report.click();
  await expect(report).toHaveAttribute('aria-checked', 'true');
  expect(requests).toEqual([]);
});

test('lists a file’s versions and preserves the selection when choosing an older restore version', async ({
  page,
  serverApi,
}) => {
  const source = '/archive/';
  const requests: string[] = [];
  await page.route('**/api/v1/backup/42/files?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      'all-versions': 'true',
      'prefix-only': 'false',
      'folder-contents': 'false',
      filter: expect.stringMatching(/^@\/archive\//),
    });
    const path = query.get('filter')!.slice(1);
    requests.push(path);
    return route.fulfill({
      json: {
        Filesets: [
          { Version: 0, Time: newest },
          { Version: 1, Time: older },
          { Version: 2, Time: oldest },
        ],
        Files: [{ Path: path, Sizes: path.endsWith('report.txt') ? [40, 25, 10] : [18, -1, -1] }],
      },
    });
  });
  const { restores } = await openRestore(page, serverApi.loginRequests, '/', source, ['v1:backup:file-versions'], true);
  const tree = page.getByRole('tree', { name: 'Files and folders', exact: true });
  const folder = tree.getByRole('treeitem', { name: 'photos', exact: true });
  await expect(folder.getByRole('button', { name: /^Versions for/ })).toHaveCount(0);

  const newOnly = page.getByRole('button', { name: 'Versions for /archive/new?*.txt', exact: true });
  await expect(newOnly).not.toContainText('Versions');
  await newOnly.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Versions of new?*.txt', exact: true })).toBeVisible();
  const rows = dialog.locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('18 Bytes');
  await expect(tree.locator('.file-versions')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const keep = tree.getByRole('treeitem', { name: 'unselected.txt', exact: true });
  await keep.click();
  const report = tree.getByRole('treeitem', { name: 'report.txt', exact: true });
  await report.getByRole('button', { name: /^Versions for/ }).press('Enter');
  await expect(report).toHaveAttribute('aria-checked', 'false');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('40 Bytes');
  await expect(rows.nth(0)).toContainText('Modified');
  await expect(rows.nth(1)).toContainText('25 Bytes');
  await expect(rows.nth(1)).toContainText('Modified');
  await expect(rows.nth(2)).toContainText('10 Bytes');
  await expect(rows.nth(2)).toContainText('Oldest version');
  await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(rows.nth(1).getByRole('button')).toHaveAccessibleName(/^1:/);
  await rows.nth(1).getByRole('button').click();
  await expect(dialog).toHaveCount(0);

  await expect(report).toHaveAttribute('aria-checked', 'true');
  await expect(keep).toHaveAttribute('aria-checked', 'true');
  await expect(newOnly).toHaveCount(0);
  expect(requests).toEqual([source + 'new?*.txt', source + 'report.txt']);

  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(() => restores.length).toBe(1);
  expect(restores[0].request().postDataJSON()).toMatchObject({
    time: older,
    paths: [source + 'unselected.txt', source + 'report.txt'],
  });
  await restores[0].fulfill({ json: { ID: taskId } });
});

test('marks file versions from the content hashes when the server reports them', async ({ page, serverApi }) => {
  const source = '/archive/';
  const bodies: unknown[] = [];
  await page.route('**/api/v2/backup/list-versions', (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    const item = (Version: number, Time: string, Hash: string, MetadataHash: string) => ({
      Version,
      Time,
      Path: body.Paths[0],
      Size: 40,
      IsDirectory: false,
      IsSymlink: false,
      LastModified: Time,
      Hash,
      MetadataHash,
    });
    return route.fulfill({
      json: {
        Success: true,
        Error: null,
        StatusCode: null,
        // Every version has the same size, and the server lists the oldest first
        Data: [item(2, oldest, 'a', 'm1'), item(1, older, 'b', 'm1'), item(0, newest, 'b', 'm2')],
        PageInfo: { Page: 0, PageSize: 1000, Total: 3, Pages: 1 },
      },
    });
  });
  await openRestore(page, serverApi.loginRequests, '/', source, ['v2:backup:list-versions'], true);
  const tree = page.getByRole('tree', { name: 'Files and folders', exact: true });
  const maximize = page.getByRole('button', { name: 'Maximize file tree', exact: true });
  await maximize.click();
  await tree
    .getByRole('treeitem', { name: 'report.txt', exact: true })
    .getByRole('button', { name: /^Versions for/ })
    .click();

  const dialog = page.getByRole('dialog');
  const rows = dialog.locator('tbody tr');
  await expect(rows).toHaveCount(3);

  // Escape closes the dialog on top, and only the next one restores the maximized tree
  const restore = page.getByRole('button', { name: 'Restore file tree size', exact: true });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(restore).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(maximize).toHaveAttribute('aria-pressed', 'false');

  await tree
    .getByRole('treeitem', { name: 'report.txt', exact: true })
    .getByRole('button', { name: /^Versions for/ })
    .click();
  await expect(rows).toHaveCount(3);
  await expect(dialog.getByRole('columnheader', { name: 'Last modified', exact: true })).toBeVisible();
  await expect(rows.nth(0)).toContainText('Metadata only');
  await expect(rows.nth(1)).toContainText('Modified');
  await expect(rows.nth(2)).toContainText('Oldest version');
  await expect(dialog).not.toContainText('comparing the file size');
  expect(bodies.at(-1)).toEqual({ BackupId: '42', Paths: [source + 'report.txt'], PageSize: 1000, Page: 0 });
});
