import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from './fixture';

test('restores the exact contents of both generations selected from all-version search', async ({
  page,
  liveServer,
}) => {
  const { api, directory, password } = liveServer;
  const source = join(directory, 'version-search-source');
  const remote = join(directory, 'version-search-remote');
  const filename = 'version-search-report.txt';
  const sourceFile = join(source, filename);
  await mkdir(source);
  await mkdir(remote);

  async function json(method: 'get' | 'post', url: string, data?: unknown) {
    const response = await api[method](url, data === undefined ? {} : { data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  const { ID: id } = await json('post', '/api/v1/backups', {
    Backup: {
      Name: 'Live all-version search',
      TargetURL: pathToFileURL(remote).href,
      Sources: [source + sep],
      Settings: [
        { Name: '--no-encryption', Value: 'true' },
        { Name: '--snapshot-policy', Value: 'off' },
      ],
      Filters: [],
      Tags: [],
      Metadata: {},
    },
    Schedule: null,
  });
  expect(id).toBeTruthy();

  const contents = [
    Buffer.from('Original report\n日本語\n'),
    Buffer.from('Updated report with a longer body\nčeština\n'),
  ];
  const filesets: { Time: string; Version: number }[] = [];
  for (const [generation, content] of contents.entries()) {
    await writeFile(sourceFile, content);
    if (generation > 0) {
      // The server stores distinct filesets at second precision.
      await expect
        .poll(() => Math.floor(Date.now() / 1000))
        .toBeGreaterThan(Math.floor(Date.parse(filesets[0].Time) / 1000));
    }
    const started = await json('post', `/api/v1/backup/${id}/start`);
    expect(started.ID).toBeTruthy();
    await expect
      .poll(
        async () => {
          const task = await json('get', `/api/v1/task/${started.ID}`);
          expect(task.Status, task.ErrorMessage).not.toBe('Failed');
          return task.Status;
        },
        { timeout: 30_000 }
      )
      .toBe('Completed');
    const result = await json('post', '/api/v2/backup/list-filesets', { BackupId: id });
    expect(result.Success).toBe(true);
    expect(result.Data).toHaveLength(generation + 1);
    filesets.unshift(result.Data[0]);
  }

  // Neither restore can pass by copying the current source.
  await writeFile(sourceFile, 'Changed after both backups');
  await page.goto('/login');
  await page.getByPlaceholder('Enter your password').fill(password);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await expect(page).toHaveURL('/');
  const hits = page.locator('.version-results li');
  for (const [version, expected] of [
    [1, contents[0]],
    [0, contents[1]],
  ] as const) {
    const restored = join(directory, `version-search-restored-${version}`);
    await mkdir(restored);
    await page.goto(`/restore/${id}/select-files`);
    await page.getByLabel('Search all versions', { exact: true }).check();
    await page.getByLabel('Search files', { exact: true }).fill('*' + filename);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(hits).toHaveCount(2);
    await hits
      .filter({ hasText: `Version ${version}:` })
      .getByRole('button', { name: 'Select this version' })
      .click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.locator('sh-radio').filter({ hasText: 'Pick location' }).click();
    await page.getByRole('button', { name: 'Manually type path', exact: true }).click();
    await page.locator('app-advanced-options-settings input#path').fill(restored);
    const submitted = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/backup/${id}/restore`
    );
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    const response = await submitted;
    expect(response.ok(), await response.text()).toBe(true);
    const request = response.request().postDataJSON();
    expect(Date.parse(request.time)).toBe(Date.parse(filesets[version].Time));
    expect(request.paths).toEqual([sourceFile]);
    await expect(page.locator('sh-card').filter({ hasText: 'Restore completed' })).toBeVisible({ timeout: 30_000 });
    const files = (await readdir(restored, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    expect(files.map((file) => file.name)).toEqual([filename]);
    expect(await readFile(join(files[0].parentPath, files[0].name))).toEqual(expected);
  }
});
