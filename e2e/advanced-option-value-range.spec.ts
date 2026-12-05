import { expect, test } from './fixtures/authenticated';

for (const withRange of [true, false]) {
  test.describe(withRange ? 'with a server-provided range' : 'without range metadata', () => {
    test.use({ initialServerSettings: { '--backup-test-percentage': '50' } });

    test.beforeEach(({ serverApi }) => {
      serverApi.setSystemOptions([
        {
          Name: 'backup-test-percentage',
          Type: 'Decimal',
          ShortDescription: 'Backup test percentage',
          DefaultValue: '0.1',
          ...(withRange ? { ValueRange: { Minimum: '0', Maximum: '100' } } : {}),
        },
      ]);
    });

    test('uses the advertised bounds when saving an advanced setting', async ({
      authenticatedPage: page,
      serverApi,
    }) => {
      await page.getByRole('link', { name: 'Settings', exact: true }).click();
      const editor = page.locator('app-advanced-options-settings');
      await editor.scrollIntoViewIfNeeded();
      const field = editor.getByRole('textbox', { name: 'Backup test percentage', exact: true });
      const save = editor.getByRole('button', { name: 'Save settings', exact: true });

      await expect(field).toHaveValue('50');
      await field.fill('150');
      if (withRange) {
        await expect(editor.getByRole('alert').filter({ hasText: 'Value is out of range.' })).toBeVisible();
        await expect(save).toBeDisabled();
        expect(serverApi.settingsRequests).toHaveLength(0);
        await field.fill('100');
      }
      await save.click();
      await expect.poll(() => serverApi.settingsRequests.length).toBe(1);
      expect(serverApi.settingsRequests[0].request().postDataJSON()).toEqual({
        '--backup-test-percentage': withRange ? '100' : '150',
      });
      await serverApi.settingsRequests[0].fulfill({ json: {} });
      await expect(editor.getByText('Settings saved', { exact: true })).toBeVisible();
    });
  });
}
