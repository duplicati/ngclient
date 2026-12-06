import { expect, test } from './fixture';

test('runs a command and returns to the editor without a saved backup', async ({ page, liveServer }) => {
  const { api, password } = liveServer;
  const backups = await api.get('/api/v1/backups');
  expect(backups.ok()).toBe(true);
  expect(await backups.json()).toEqual([]);
  await page.goto('/login');
  await page.getByPlaceholder('Enter your password').fill(password);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.getByRole('link', { name: 'Command line', exact: true }).click();
  await expect(page).toHaveURL(/\/commandline$/);
  const editor = page.locator('app-commandline');
  await editor.locator('sh-select').click();
  await page.locator('li.option').getByText('help', { exact: true }).click();
  await editor.locator('#arguments').fill('list');
  const posted = page.waitForResponse(
    (res) => res.request().method() === 'POST' && res.url().endsWith('/api/v1/commandline')
  );
  await editor.getByRole('button', { name: 'Run "help" command now' }).click();
  const response = await posted;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toEqual(['help', 'list', '--disable-module=console-password-input']);
  await expect(page.getByText('Finished!', { exact: true })).toBeVisible();
  await expect(page.locator('app-commandline-result code')).toContainText('list');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(editor.locator('#arguments')).toHaveValue('list');
  expect(await (await api.get('/api/v1/backups')).json()).toEqual([]);
});
