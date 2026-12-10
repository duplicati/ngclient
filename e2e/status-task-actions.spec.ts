import { type Page, type Route } from '@playwright/test';
import { expect, test } from './fixtures/authenticated';

async function navigate(page: Page, path: string) {
  await page.evaluate((url) => {
    history.pushState(null, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

async function prepare(page: Page) {
  let taskId = 73;
  const stops: Route[] = [];
  const aborts: Route[] = [];
  await page.route('**/api/v1/logdata/poll?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/task/*/stop', (route) => {
    stops.push(route);
  });
  await page.route('**/api/v1/task/*/abort', (route) => {
    aborts.push(route);
  });
  await page.route(/\/api\/v1\/task\/\d+$/, (route) => route.fulfill({ json: { ID: taskId, Status: 'Running' } }));
  await page.route('**/api/v1/progressstate', (route) =>
    route.fulfill({
      json: {
        TaskID: taskId,
        BackupID: null,
        Phase: 'Backup_ProcessingFiles',
        StillCounting: false,
        ProcessedFileCount: 4,
        TotalFileCount: 10,
        ProcessedFileSize: 40,
        TotalFileSize: 100,
        CurrentFilename: `/source/current-${taskId}.txt`,
        CurrentFilesize: 100,
        CurrentFileoffset: 40,
      },
    })
  );
  const stop = page
    .locator('app-status .task-card')
    .getByRole('button', { name: 'Stop after current file', exact: true });
  const abort = page.locator('app-status .task-card').getByRole('button', { name: 'Abort', exact: true });
  const ready = async () => {
    await navigate(page, '/status');
    await expect(page.locator('app-status')).toContainText(`current-${taskId}.txt`);
  };
  return {
    stops,
    aborts,
    stop,
    abort,
    ready,
    setTask: (id: number) => {
      taskId = id;
    },
  };
}

test('status avoids duplicate actions and still allows Abort during a pending graceful Stop', async ({
  authenticatedPage: page,
  serverApi: api,
}) => {
  const view = await prepare(page);
  api.sendServerStatus({ ActiveTask: { Item1: 73, Item2: null } });
  await view.ready();
  await view.stop.click();
  await expect.poll(() => view.stops.length).toBe(1);
  await expect(view.stop).toBeDisabled();
  await expect(view.abort).toBeEnabled();
  await view.stop.dispatchEvent('click');
  await view.abort.click();
  await expect.poll(() => view.aborts.length).toBe(1);
  await expect(view.abort).toBeDisabled();
  await view.abort.dispatchEvent('click');
  expect(view.stops).toHaveLength(1);
  expect(view.aborts).toHaveLength(1);
  expect(view.stops[0].request().method()).toBe('POST');
  expect(view.aborts[0].request().url()).toMatch(/\/task\/73\/abort$/);
  await view.stops[0].fulfill({ json: {} });
  await expect(view.stop).toBeDisabled();
  await view.aborts[0].fulfill({ json: {} });
  await expect(view.stop).toBeEnabled();
  await expect(view.abort).toBeEnabled();
});

test('status keeps a new task pending when the previous task action finishes late', async ({
  authenticatedPage: page,
  serverApi: api,
}) => {
  const view = await prepare(page);
  api.sendServerStatus({ ActiveTask: { Item1: 73, Item2: null } });
  await view.ready();
  await view.stop.click();
  await expect.poll(() => view.stops.length).toBe(1);
  view.setTask(74);
  api.sendServerStatus({ ActiveTask: { Item1: 74, Item2: null } });
  await expect(page.locator('app-status')).toContainText('current-74.txt');
  await expect(view.stop).toBeEnabled();
  await view.stop.click();
  await expect.poll(() => view.stops.length).toBe(2);
  expect(view.stops[1].request().url()).toMatch(/\/task\/74\/stop$/);
  await view.stops[0].fulfill({ json: {} });
  await expect(view.stop).toBeDisabled();
  await view.stops[1].fulfill({ json: {} });
  await expect(view.stop).toBeEnabled();
});

test('status can retry a failed Stop and isolates a pending action after leaving and returning', async ({
  authenticatedPage: page,
  serverApi: api,
}) => {
  const view = await prepare(page);
  api.sendServerStatus({ ActiveTask: { Item1: 73, Item2: null } });
  await view.ready();
  await view.stop.click();
  await expect.poll(() => view.stops.length).toBe(1);
  await view.stops[0].fulfill({ status: 500, json: { Error: 'Stop failed' } });
  await expect(view.stop).toBeEnabled();
  await view.stop.click();
  await expect.poll(() => view.stops.length).toBe(2);
  await navigate(page, '/');
  await expect(page.getByRole('heading', { name: 'My backups', exact: true })).toBeVisible();
  await view.ready();
  await expect(view.stop).toBeEnabled();
  await view.stop.click();
  await expect.poll(() => view.stops.length).toBe(3);
  const oldResponse = page.waitForResponse((response) => response.request() === view.stops[1].request());
  await view.stops[1].fulfill({ json: {} });
  await (await oldResponse).finished();
  await expect(view.stop).toBeDisabled();
  await view.stops[2].fulfill({ json: {} });
  await expect(view.stop).toBeEnabled();
});

test('status stops the running task and removes waiting tasks only when the queue has entries', async ({
  authenticatedPage: page,
  serverApi: api,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const view = await prepare(page);
  const stopRequests: Route[] = [];
  await page.route('**/api/v1/tasks/stop*', (route) => {
    stopRequests.push(route);
  });
  api.sendServerStatus({ ActiveTask: { Item1: 73, Item2: null }, SchedulerQueueIds: [] });
  await view.ready();
  const card = page.locator('app-status .task-card');
  const stopAll = card.getByRole('button', { name: 'Stop and remove the waiting tasks', exact: true });
  await expect(stopAll).toHaveCount(0);

  api.sendServerStatus({ SchedulerQueueIds: [{ Item1: 74, Item2: '42' }] });
  await expect(card).toContainText('One more task is waiting to run');
  api.sendServerStatus({
    SchedulerQueueIds: [
      { Item1: 74, Item2: '42' },
      { Item1: 75, Item2: '43' },
    ],
  });
  await expect(card).toContainText('2 more tasks are waiting to run');
  await stopAll.click();
  await expect.poll(() => stopRequests.length).toBe(1);
  await expect(stopAll).toBeDisabled();
  await expect(view.stop).toBeDisabled();
  await expect(view.abort).toBeDisabled();
  await stopAll.dispatchEvent('click');
  expect(stopRequests).toHaveLength(1);
  expect(stopRequests[0].request().method()).toBe('POST');
  expect(new URL(stopRequests[0].request().url()).search).toBe('');
  expect(view.stops).toHaveLength(0);
  expect(view.aborts).toHaveLength(0);

  await stopRequests[0].fulfill({ status: 500, json: { Error: 'Could not stop the task queue' } });
  await expect(stopAll).toBeEnabled();
  await stopAll.click();
  await expect.poll(() => stopRequests.length).toBe(2);
  await stopRequests[1].fulfill({ status: 200, body: '' });
  api.sendServerStatus({ SchedulerQueueIds: [] });
  await expect(stopAll).toHaveCount(0);
  await expect(card).not.toContainText('more tasks are waiting to run');
  await expect(view.stop).toBeEnabled();
});

for (const supported of [true, false]) {
  test.describe(supported ? 'with waiting task moves' : 'without waiting task moves', () => {
    test.use({ extraApiExtensions: supported ? ['v1:task:move-waiting'] : [] });

    test('uses waiting-only positions and reflects the updated queue', async ({
      authenticatedPage: page,
      serverApi: api,
    }) => {
      const view = await prepare(page);
      const moves: Route[] = [];
      await page.route('**/api/v1/task/*/move?*', (route) => {
        moves.push(route);
      });
      const running = { ID: 73, Status: 'Running' };
      const first = { ID: 74, Status: 'Waiting' };
      const second = { ID: 75, Status: 'Waiting' };
      api.sendServerStatus({ ActiveTask: { Item1: 73, Item2: null } });
      api.sendTaskQueue([running, first, second]);
      await view.ready();

      const queue = page.locator('app-status .queue-card');
      await expect(queue.locator('.queue-item')).toHaveCount(3);
      const button = (id: number, direction: string) =>
        queue.getByRole('button', { name: `Move Task ${id} ${direction}`, exact: true });
      if (!supported) {
        await expect(queue.getByRole('button', { name: /^Move/ })).toHaveCount(0);
        expect(moves).toHaveLength(0);
        return;
      }

      await expect(queue.locator('.queue-item.active').getByRole('button', { name: /^Move/ })).toHaveCount(0);
      await expect(button(74, 'up')).toBeDisabled();
      await expect(button(75, 'down')).toBeDisabled();
      await button(75, 'up').click();
      await expect.poll(() => moves.length).toBe(1);
      expect(moves[0].request().method()).toBe('POST');
      expect(moves[0].request().url()).toMatch(/\/task\/75\/move\?position=0$/);
      await expect(button(75, 'up')).toBeDisabled();

      await moves[0].fulfill({ status: 200, body: '' });
      api.sendTaskQueue([running, second, first]);
      await expect(button(75, 'down')).toBeEnabled();
      await expect(button(74, 'down')).toBeDisabled();
    });
  });

  test.describe(supported ? 'with waiting task removal' : 'without waiting task removal', () => {
    test.use({ extraApiExtensions: supported ? ['v1:task:remove-waiting'] : [] });

    test('only offers individual queue removal on a supported server', async ({
      authenticatedPage: page,
      serverApi: api,
    }) => {
      const view = await prepare(page);
      const running = { ID: 73, Status: 'Running' };
      const first = { ID: 74, Status: 'Waiting' };
      const second = { ID: 75, Status: 'Waiting' };
      api.sendServerStatus({ ActiveTask: { Item1: 73, Item2: null } });
      api.sendTaskQueue([running, first, second]);
      await view.ready();

      const queue = page.locator('app-status .queue-card');
      await expect(queue.locator('.queue-item')).toHaveCount(3);
      const removeFirst = queue.getByRole('button', { name: 'Remove Task 74 from the queue' });
      const removeSecond = queue.getByRole('button', { name: 'Remove Task 75 from the queue' });
      await expect(queue.getByRole('button', { name: 'Remove Task 73 from the queue' })).toHaveCount(0);
      if (!supported) {
        await expect(queue.getByRole('button', { name: /Remove/ })).toHaveCount(0);
        return;
      }

      await expect(removeSecond).toBeEnabled();
      await removeFirst.click();
      await expect.poll(() => view.stops.length).toBe(1);
      await expect(removeFirst).toBeDisabled();
      await expect(removeSecond).toBeEnabled();
      expect(view.stops[0].request().method()).toBe('POST');
      expect(new URL(view.stops[0].request().url()).pathname).toBe('/api/v1/task/74/stop');

      api.sendTaskQueue([running, second]);
      await view.stops[0].fulfill({ json: {} });
      await expect(removeFirst).toHaveCount(0);
      await expect(removeSecond).toBeEnabled();
      await expect(view.stop).toBeEnabled();
    });
  });
}
