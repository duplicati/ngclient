import { type Page } from '@playwright/test';
import { expect, test } from './fixtures/authenticated';

test('formats stored log timestamps using the browser preference', async ({ authenticatedPage: page, serverApi }) => {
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

  async function openFormatSetting(page: Page) {
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    return page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Date and time format' }) })
      .locator('sh-select');
  }

  await expect(await openStoredLogs()).toContainText('Jul 9, 2026');

  let select = await openFormatSetting(page);
  await expect(select.locator('input')).toHaveValue('language');
  await select.click();
  await page.getByRole('option', { name: 'ISO 8601', exact: true }).click();
  await expect(select.locator('input')).toHaveValue('iso');
  expect(await page.evaluate(() => localStorage.getItem('v1:duplicati:dateTimeFormat'))).toBe('"iso"');
  expect(serverApi.settingsRequests).toHaveLength(0);
  await expect(await openStoredLogs()).toContainText('2026-07-09 23:06:05');

  select = await openFormatSetting(page);
  await expect(select.locator('input')).toHaveValue('iso');
  await select.click();
  await page.getByRole('option', { name: 'Language default', exact: true }).click();
  await expect(await openStoredLogs()).toContainText('Jul 9, 2026');
});
