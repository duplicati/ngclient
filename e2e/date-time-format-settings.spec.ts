import { expect, test } from './fixtures/authenticated';

test('formats stored log timestamps using the browser preference', async ({ authenticatedPage: page }) => {
  await page.route('**/api/v1/logdata/log**', (route) =>
    route.fulfill({
      json: [{ BackupID: 1, Timestamp: Date.parse('2026-07-09T23:06:05Z') / 1000, Message: 'Fixture log entry' }],
    })
  );

  async function openStoredLogs() {
    await page.evaluate(() => {
      history.pushState(null, '', '/about/logs/stored');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    return page.getByRole('row').filter({ hasText: 'Fixture log entry' }).first();
  }

  await expect(await openStoredLogs()).toContainText('Jul 9, 2026');
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const format = page.getByRole('combobox', { name: 'Date and time format' });
  await expect(format).toHaveValue('language');
  await format.selectOption('iso');
  await expect(await openStoredLogs()).toContainText('2026-07-09 23:06:05');

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(format).toHaveValue('iso');
  await format.selectOption('language');
  await expect(await openStoredLogs()).toContainText('Jul 9, 2026');
});
