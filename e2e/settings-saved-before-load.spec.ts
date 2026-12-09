import { expect, test } from './fixtures/authenticated';

test.use({ initialServerSettings: { 'startup-delay': '30s' }, holdServerSettings: true });

test('keeps the loaded settings when a setting is saved before they arrive', async ({
  authenticatedPage: page,
  serverApi,
}) => {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const consoleSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Toggle console connection status', exact: true }) });
  const toggle = consoleSection.locator('#hide-console-connection-status');
  const delaySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Pause after startup or hibernation' }) });

  await expect.poll(() => serverApi.settingsLoads.length).toBe(1);
  await expect(toggle).toBeChecked();
  await toggle.press('Space');
  await expect.poll(() => serverApi.settingsRequests.length).toBe(1);
  expect(serverApi.settingsRequests[0].request().postDataJSON()).toEqual({ 'hide-console-connection-status': 'True' });
  await serverApi.settingsRequests[0].fulfill({ status: 200, json: {} });

  // The startup request answers with the settings from before the change
  await serverApi.releaseServerSettings();
  await expect(delaySection.getByRole('slider')).toHaveValue('30');
  await expect(delaySection.locator('sh-select input')).toHaveValue('s');
  await expect(toggle).not.toBeChecked();
  expect(serverApi.pageErrors).toEqual([]);
});
