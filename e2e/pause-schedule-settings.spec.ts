import { expect, test } from './fixtures/authenticated';

const initialSchedule = 'Mon-Fri 08:00-18:00';

test.use({ initialServerSettings: { 'pause-schedule': initialSchedule } });

test('hides the pause schedule even when an older server has the setting', async ({ authenticatedPage: page }) => {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pause after startup or hibernation' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Pause schedule', exact: true })).toHaveCount(0);
});

test.describe('on a server that supports pause schedules', () => {
  test.use({ extraApiExtensions: ['v1:server:pause-schedule'] });

  test('loads, saves and clears the schedule and shows a rejected value’s error', async ({
    authenticatedPage: page,
    serverApi,
  }) => {
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    const field = page.getByRole('textbox', { name: 'Pause schedule', exact: true });
    const save = page.getByRole('button', { name: 'Save pause schedule', exact: true });
    await expect(field).toHaveValue(initialSchedule);
    await expect(save).toBeDisabled();

    const invalid = 'invalid window';
    const message = 'The pause schedule is not valid: Expected a time window.';
    await field.fill(invalid);
    await save.click();
    await expect.poll(() => serverApi.settingsRequests.length).toBe(1);
    await expect(save).toBeDisabled();
    await serverApi.settingsRequests[0].fulfill({ status: 400, json: { Error: message } });
    await expect(page.locator('#pause-schedule-error')).toHaveText(message);
    await expect(field).toHaveValue(invalid);
    await expect(save).toBeEnabled();

    const schedule = 'Mon-Fri 08:00-18:00;Sat,Sun 22:00-06:00';
    await field.fill(schedule);
    await field.press('Enter');
    await expect.poll(() => serverApi.settingsRequests.length).toBe(2);
    expect(serverApi.settingsRequests[1].request().postDataJSON()).toEqual({ 'pause-schedule': schedule });
    await serverApi.settingsRequests[1].fulfill({ json: {} });
    await expect(field).toHaveValue(schedule);
    await expect(page.locator('#pause-schedule-error')).toHaveCount(0);

    await field.fill('');
    await save.click();
    await expect.poll(() => serverApi.settingsRequests.length).toBe(3);
    expect(serverApi.settingsRequests[2].request().postDataJSON()).toEqual({ 'pause-schedule': '' });
    await serverApi.settingsRequests[2].fulfill({ json: {} });
    await expect(field).toHaveValue('');
    await expect(save).toBeDisabled();
  });
});
