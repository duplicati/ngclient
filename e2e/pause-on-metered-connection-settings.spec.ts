import { expect, test } from './fixtures/authenticated';

test.use({ initialServerSettings: { 'pause-on-metered-connection': 'True' } });

test('hides the pause on metered connections on a server without it', async ({ authenticatedPage: page }) => {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pause after startup or hibernation' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Pause on metered connections', exact: true })).toHaveCount(0);
});

test.describe('on a server that pauses on metered connections', () => {
  test.use({ extraApiExtensions: ['v1:server:pause-on-metered-connection'] });

  test('shows the saved value and switches it off and on', async ({ authenticatedPage: page, serverApi }) => {
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    const toggle = page.getByRole('checkbox', { name: 'Pause on metered connections', exact: true });
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveAccessibleDescription(/When the connection becomes metered/);

    await page.locator('label[for=pause-on-metered-connection]').click();
    await expect.poll(() => serverApi.settingsRequests.length).toBe(1);
    expect(serverApi.settingsRequests[0].request().postDataJSON()).toEqual({ 'pause-on-metered-connection': 'False' });
    await serverApi.settingsRequests[0].fulfill({ json: {} });
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeEnabled();

    await page.locator('label[for=pause-on-metered-connection]').click();
    await expect.poll(() => serverApi.settingsRequests.length).toBe(2);
    expect(serverApi.settingsRequests[1].request().postDataJSON()).toEqual({ 'pause-on-metered-connection': 'True' });
    await serverApi.settingsRequests[1].fulfill({ json: {} });
    await expect(toggle).toBeChecked();
  });
});
