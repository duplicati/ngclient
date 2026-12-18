import { type Page, type Route } from '@playwright/test';
import { expect, test } from './fixtures/authenticated';

const backup = (id: string, name: string) => ({
  Backup: {
    ID: id,
    Name: name,
    ExternalID: null,
    Description: '',
    Tags: [],
    TargetURL: 'file:///backups',
    DBPath: `/data/backup-${id}.sqlite`,
    DBPathExists: true,
    Sources: ['/source'],
    Settings: [],
    Filters: [],
    Metadata: { BackupListCount: '2' },
    IsTemporary: false,
    IsUnencryptedOrPassphraseStored: true,
    AdditionalTargetURLs: [],
  },
  Schedule: null,
});

// Two tasks run for different backups: task 7 for Documents started first, task 8 for Photos second
const progress: Record<number, Record<string, unknown>> = {
  7: { BackupID: '1', ProcessedFileCount: 2, ProcessedFileSize: 250 },
  8: { BackupID: '2', ProcessedFileCount: 6, ProcessedFileSize: 600 },
};

async function serveTasks(page: Page, tasks = progress) {
  const stops: string[] = [];
  const progressRequests: string[] = [];
  await page.route('**/api/v1/logdata/poll?*', (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/v1\/progressstate(\?.*)?$/, (route: Route) => {
    const url = new URL(route.request().url());
    progressRequests.push(url.search);
    // Without a task id the server reports the task that started last
    const taskId = Number(url.searchParams.get('taskid') ?? 8);
    const task = tasks[taskId];
    if (!task) return route.fulfill({ status: 404, json: {} });
    return route.fulfill({
      json: {
        TaskID: taskId,
        Phase: 'Backup_ProcessingFiles',
        StillCounting: false,
        TotalFileCount: 10,
        TotalFileSize: 1000,
        CurrentFilecomplete: true,
        CurrentFileoffset: 0,
        ...task,
      },
    });
  });
  await page.route(/\/api\/v1\/task\/\d+$/, (route) => {
    const id = Number(new URL(route.request().url()).pathname.split('/').pop());
    return route.fulfill({ json: { ID: id, Status: 'Running' } });
  });
  await page.route('**/api/v1/task/*/stop', (route) => {
    stops.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: {} });
  });
  return { stops, progressRequests };
}

test.describe('concurrent tasks', () => {
  test.use({ initialBackups: [[backup('1', 'Documents'), backup('2', 'Photos')], { scope: 'test' }] });

  test('shows every running task with its own progress and stop button', async ({
    authenticatedPage: page,
    serverApi,
  }) => {
    const { stops, progressRequests } = await serveTasks(page);

    serverApi.sendServerStatus({
      ActiveTask: { Item1: 7, Item2: '1' },
      ActiveTasks: [
        { Item1: 7, Item2: '1' },
        { Item1: 8, Item2: '2' },
      ],
    });

    const rows = page.locator('app-status-bar [data-testid="running-task"]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Documents');
    await expect(rows.nth(1)).toContainText('Photos');
    await expect(rows.nth(1)).toContainText('4 files');
    await expect.poll(() => progressRequests).toContain('?taskid=8');

    // Each card on the home page shows its own task
    const documents = page.locator('.backups .backup').filter({ hasText: 'Documents' });
    const photos = page.locator('.backups .backup').filter({ hasText: 'Photos' });
    await expect(documents.locator('app-backup-progress sh-progress-bar')).toHaveAttribute('aria-valuenow', '25');
    await expect(photos.locator('app-backup-progress sh-progress-bar')).toHaveAttribute('aria-valuenow', '60');
    await expect(photos).not.toContainText('Queued');

    await page.getByRole('button', { name: 'Details', exact: true }).click();
    const table = page.locator('sh-table');
    await expect(table.getByRole('row').filter({ hasText: 'Documents' })).toHaveClass(/running/);
    await expect(table.getByRole('row').filter({ hasText: 'Photos' })).toHaveClass(/running/);
    await expect(table.getByRole('row').filter({ hasText: 'Photos' }).locator('.row-progress')).toContainText('60%');

    await page.screenshot({ path: 'test-results/concurrent-tasks-home.png' });

    // Stopping the second task stops that task, not the first one
    await rows.nth(1).getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => stops).toEqual(['/api/v1/task/8/stop']);
    await expect(rows.nth(1).getByRole('button', { name: 'Abort', exact: true })).toBeVisible();
    await expect(rows.nth(0).getByRole('button', { name: 'Stop', exact: true })).toBeVisible();

    // When one task is left, the status bar returns to its usual look
    serverApi.sendServerStatus({ ActiveTasks: [{ Item1: 7, Item2: '1' }] });
    await expect(rows).toHaveCount(0);
    await expect(page.locator('app-status-bar app-backup-progress')).toContainText('Documents');
  });

  test('lists the other running task on the status page', async ({ authenticatedPage: page, serverApi }) => {
    await serveTasks(page);
    serverApi.sendServerStatus({
      ActiveTask: { Item1: 7, Item2: '1' },
      ActiveTasks: [
        { Item1: 7, Item2: '1' },
        { Item1: 8, Item2: '2' },
      ],
    });
    await expect(page.locator('app-status-bar [data-testid="running-task"]')).toHaveCount(2);

    await page.evaluate(() => {
      history.pushState(null, '', '/status');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const other = page.locator('app-status [data-testid="other-running-task"]');
    await expect(other).toHaveCount(1);
    await expect(other).toContainText('Photos');
    await expect(other).toContainText('60%');
    await expect(other.getByRole('button', { name: 'Stop after current file', exact: true })).toBeVisible();
  });

  test('uses the single active task of a server that does not list the running tasks', async ({
    authenticatedPage: page,
    serverApi,
  }) => {
    const { progressRequests } = await serveTasks(page, { 8: { ...progress[8], BackupID: '1' } });
    serverApi.sendServerStatus({ ActiveTask: { Item1: 8, Item2: '1' } });

    await expect(page.locator('app-status-bar app-backup-progress')).toContainText('Documents');
    await expect(page.locator('app-status-bar [data-testid="running-task"]')).toHaveCount(0);
    await expect(page.locator('app-status-bar').getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    // An older server is asked for the progress as before, without a task id
    await expect.poll(() => progressRequests.length).toBeGreaterThan(0);
    expect(progressRequests.every((search) => search === '')).toBe(true);
  });
});

test('saves the number of tasks that run at the same time', async ({ authenticatedPage: page, serverApi }) => {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const field = page.getByRole('spinbutton', { name: 'Number of tasks', exact: true });
  const save = page.locator('.max-concurrent-tasks-form').getByRole('button', { name: 'Save', exact: true });
  await expect(field).toHaveValue('1');
  await expect(save).toBeDisabled();

  await field.fill('0');
  await expect(save).toBeDisabled();

  await field.fill('2');
  await save.click();
  await expect.poll(() => serverApi.settingsRequests.length).toBe(1);
  expect(serverApi.settingsRequests[0].request().postDataJSON()).toEqual({ 'max-concurrent-tasks': '2' });
  await serverApi.settingsRequests[0].fulfill({ json: {} });
  await expect(field).toHaveValue('2');
  await expect(save).toBeDisabled();
});
