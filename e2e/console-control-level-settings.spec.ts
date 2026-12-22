import { expect, test } from './fixtures/authenticated';

// A server with the console control levels, upgraded from a version where console control was disabled
test.use({
  extraApiExtensions: ['v1:serversettings:console-control-level'],
  initialServerSettings: { 'disable-console-control': 'True' },
});

test('loads the legacy disabled state as a level and saves another level', async ({
  authenticatedPage: page,
  serverApi,
}) => {
  await expect.poll(() => serverApi.subscriptions).toContain('remotecontrol');
  serverApi.sendRemoteControlStatus({ IsRegistering: true, CanEnable: false, RegistrationUrl: null });
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Configure console control', exact: true }) });
  const select = section.locator('sh-select#console-control-level');

  await expect(section.locator('#disable-console-control')).toHaveCount(0);
  await expect(select.locator('input')).toHaveValue('NoBackups');
  await expect(section.locator('#console-control-level-description')).toContainText('It can still push settings');
  expect(serverApi.settingsRequests).toHaveLength(0);

  await select.click();
  await page.getByRole('option', { name: 'Reporting only', exact: true }).click();
  await expect.poll(() => serverApi.settingsRequests.length).toBe(1);
  expect(serverApi.settingsRequests[0].request().postDataJSON()).toEqual({
    'console-control-level': 'ReportingOnly',
    'disable-console-control': 'True',
  });
  await serverApi.settingsRequests[0].fulfill({ status: 200, json: {} });
  await expect(select.locator('input')).toHaveValue('ReportingOnly');
  await expect(section.locator('#console-control-level-description')).toContainText('can only push what is needed');

  await select.click();
  await page.getByRole('option', { name: 'Full control', exact: true }).click();
  await expect.poll(() => serverApi.settingsRequests.length).toBe(2);
  expect(serverApi.settingsRequests[1].request().postDataJSON()).toEqual({
    'console-control-level': 'Full',
    'disable-console-control': 'False',
  });
  await serverApi.settingsRequests[1].fulfill({ status: 500, json: { Error: 'Rejected by test' } });
  await expect(select.locator('input')).toHaveValue('ReportingOnly');
});
