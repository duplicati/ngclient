import { expect, test } from '@playwright/test';

test('hands control between two tabs without closing or reloading either one', async ({ page, context }) => {
  await page.goto('/login');
  await expect(page).toHaveTitle(/\u2063$/);
  await page.evaluate(() => {
    document.documentElement.dataset['tabState'] = 'preserved';
  });

  const second = await context.newPage();
  await second.goto('/login');
  await expect(second).toHaveTitle(/\u2063$/);
  await expect(page).not.toHaveTitle(/\u2063$/);
  await expect(page.getByRole('heading', { name: 'Open in another tab' })).toBeVisible();

  await page.getByRole('button', { name: 'Use here' }).click();
  await expect(page).toHaveTitle(/\u2063$/);
  await expect(page.locator('html')).toHaveAttribute('data-tab-state', 'preserved');
  await expect(page.getByRole('heading', { name: 'Open in another tab' })).toBeHidden();
  await expect(second).not.toHaveTitle(/\u2063$/);
  await expect(second.getByRole('heading', { name: 'Open in another tab' })).toBeVisible();
});
