import { mkdir, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GetBackupResultDto } from '../../projects/ngclient/src/app/core/openapi';
import { test, expect } from './fixture';

const cases = [
  [
    'azure-size',
    'azure://archive?auth-username=fixture&auth-password=fixture-key&azure-upload-block-size=64MB&future=a+b&future=two&flag&empty=',
  ],
  ['file', 'file://C:/Backup%20Files?future=a+b&future=two&flag&empty='],
  [
    's3-boolean',
    's3://bucket/archive?s3-server-name=s3.example.invalid&use-ssl=false&future=a+b&future=two&flag&empty=',
  ],
  [
    'ssh',
    'ssh://fixture-user:fixture-secret@Example.COM:022/archive%2fpart?auth-password=p%2525&buffer-size=64MB&future=a+b&future=two&flag&empty=',
  ],
  [
    'webdav-password',
    'webdavs://Example.COM/archive?auth-username=fixture&auth-password=initial&future=a+b&future=two&flag&empty=',
  ],
  [
    'webdav',
    'webdavs://Example.COM/archive%2fpart?auth-username=fixture-user&auth-password=fixture%2525secret&future=a+b&future=two&flag&empty=',
  ],
  ['ssh-port', 'ssh://fixture@Example.COM:22/archive?future=a+b&future=two&flag&empty='],
  [
    's3',
    's3://BucketName/archive?s3-server-name=s3.example.invalid&auth-password=fixture-secret&future=a+b&future=two&flag&empty=',
  ],
  [
    'storage-id',
    'duplicati://?duplicati-backup-id=original&duplicati-auth-apiid=fixture-id&duplicati-auth-apikey=fixture-key&future=a+b',
  ],
  ['pcloud', 'pcloud://api.pcloud.com/Folder?authid=fixture-authid&future=a+b&future=two&flag&empty='],
  ['ssh-multiline', 'ssh://fixture@Example.COM/archive?ssh-key=initial&future=a+b&future=two&flag&empty='],
  ['unsupported', 'future-backend://example.invalid/archive?future=a+b&future=two&flag&empty='],
  ['ssh-keyfile', 'ssh://fixture@Example.COM/archive?ssh-keyfile=initial&future=a+b&future=two&flag&empty='],
  [
    'ftp-encoding',
    'ftp://Example.COM/a%2Fb%20c?auth-username=u&empty=&plus=a+b&space=a%20b&double=%2520&auth-password=x%26y%3D&flag&dup=1&dup=2&ftp-ssl-protocols=Tls12%2CTls13',
  ],
  ['interleaved-secrets', 's3://bucket/a%2Fb?AUTH-PASSWORD=one&keep=middle&auth-password=two&flag'],
  ['s3-path', 's3://bucket/original?s3-server-name=s3.example.invalid&future=a+b&future=two&flag&empty='],
  ['unparseable', 'ssh://undefined/path?future=a+b&future=two&empty=&flag'],
  [
    'sharepoint-time',
    'mssp://Example.COM/archive?auth-username=fixture&auth-password=fixture-key&web-timeout=2m&future=a+b&future=two&flag&empty=',
  ],
] as const;

const settings = [
  { Name: '--no-encryption', Value: 'true' },
  { Name: '--retry-delay', Value: '13s' },
  { Name: '--fixture-option', Value: ' preserve + % and spaces ' },
  { Name: '--fixture-empty', Value: '' },
  { Name: '--exclude-files-attributes', Value: 'Hidden,System' },
  { Name: '--dry-run', Value: 'false' },
];

function advancedOptions(job: GetBackupResultDto) {
  return job
    .Backup!.Settings!.filter(
      (option) => option.Name !== '--no-encryption' && settings.some(({ Name }) => Name === option.Name)
    )
    .map(({ Name, Value }) => ({ Name, Value }))
    .sort((a, b) => a.Name!.localeCompare(b.Name!));
}

for (const [label, fixtureUrl] of cases) {
  test(`${label}: API and untouched editor saves retain the exact destination and advanced options`, async ({
    page,
    liveServer,
  }, testInfo) => {
    const { api, directory, password } = liveServer;
    const source = join(directory, `source-${label}`);
    await mkdir(source);
    const initialKey = join(source, 'initial.key');
    const selectedKey = join(source, 'selected.key');
    const url =
      label === 'ssh-keyfile'
        ? fixtureUrl.replace('ssh-keyfile=initial', 'ssh-keyfile=' + encodeURIComponent(initialKey))
        : fixtureUrl;
    if (label === 'ssh-keyfile') {
      await writeFile(initialKey, 'fixture');
      await writeFile(selectedKey, 'fixture');
    }
    const created = await api.post('/api/v1/backups', {
      data: {
        Backup: {
          Name: `Destination preservation ${label}`,
          Description: 'Original description',
          TargetURL: url,
          Sources: [source + sep],
          Settings: settings,
          Filters: [],
          Tags: [],
          Metadata: {},
        },
        Schedule: null,
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { ID: id } = await created.json();
    expect(id).toBeTruthy();
    const endpoint = `/api/v1/backup/${id}`;
    // GET masks credentials; inspect only the disposable server's DB to prove
    // their values and the original URL spelling survive an unchanged PUT.
    const storedUrl = () => {
      const db = new DatabaseSync(join(directory, 'data', 'Duplicati-server.sqlite'), { readOnly: true });
      try {
        return db.prepare('SELECT TargetURL FROM Backup WHERE ID=?').get(Number(id))!.TargetURL;
      } finally {
        db.close();
      }
    };
    const get = async (): Promise<GetBackupResultDto> => {
      const response = await api.get(endpoint);
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    try {
      const initial = await get();
      const expectedOptions = advancedOptions(initial);
      expect(expectedOptions).toHaveLength(settings.length - 1);
      expect(storedUrl()).toBe(url);
      const saved = await api.put(endpoint, { data: initial });
      expect(saved.ok(), await saved.text()).toBe(true);
      expect(storedUrl()).toBe(url);
      expect(advancedOptions(await get())).toEqual(expectedOptions);

      const writes: GetBackupResultDto[] = [];
      const unexpected: string[] = [];
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (request.method() === 'PUT' && path === endpoint) writes.push(request.postDataJSON());
        if (request.method() === 'POST' && /\/(start|test)$/.test(path)) unexpected.push(path);
      });
      await page.goto('/login');
      await page.getByPlaceholder('Enter your password').fill(password);
      await page.getByRole('button', { name: 'Login', exact: true }).click();
      await expect(page).toHaveURL('/');
      if (label === 'storage-id') {
        await page.goto(`/backup/${id}/destination`);
        const editor = page.getByRole('textbox', { name: /Unique Backup ID/i });
        const edit = page.getByRole('button', { name: 'Edit backup ID', exact: true });
        await expect(editor).toHaveValue('original');
        await expect(editor).toBeDisabled();
        await edit.press('Enter');
        await expect(editor).toBeEnabled();
        await expect(edit).toHaveCount(0);
        const replacement = 'archive & 2026';
        await editor.fill(replacement);
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace('backup-id=original', 'backup-id=' + encodeURIComponent(replacement)));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(editor).toHaveValue(replacement);
        await expect(editor).toBeDisabled();
        await expect(edit).toBeEnabled();
        expect(writes).toHaveLength(1);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      await page.goto(`/backup/${id}/destination`);
      if (label === 'ssh-keyfile') {
        const picker = page
          .locator('app-single-destination app-file-tree')
          .filter({ hasText: /path to a private key/i });
        await expect(picker.getByRole('treeitem', { name: 'initial.key', exact: true })).toBeVisible();
        expect(writes).toHaveLength(0);
        await picker.getByRole('treeitem', { name: 'selected.key', exact: true }).click();
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace(encodeURIComponent(initialKey), encodeURIComponent(selectedKey)));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(picker.getByRole('treeitem', { name: 'selected.key', exact: true })).toHaveAttribute(
          'aria-selected',
          'true'
        );
        await picker.getByRole('button', { name: 'Manually type path', exact: true }).click();
        await expect(picker.getByRole('textbox')).toHaveValue(selectedKey);
        expect(writes).toHaveLength(1);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      const save = page.getByRole('button', { name: 'Save changes', exact: true });
      if (label === 's3-boolean') {
        const tls = page.getByRole('checkbox', { name: /Use TLS/ });
        await expect(tls).not.toBeChecked();
        expect(writes).toHaveLength(0);
        for (const enabled of [true, false]) {
          await tls.setChecked(enabled);
          const pending = page.waitForResponse(
            (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
          );
          await save.click();
          const response = await pending;
          expect(response.ok(), await response.text()).toBe(true);
          expect(storedUrl()).toBe(url.replace('use-ssl=false', `use-ssl=${enabled}`));
          expect(advancedOptions(await get())).toEqual(expectedOptions);
          await page.reload();
          await expect(tls).toBeChecked({ checked: enabled });
        }
        expect(writes).toHaveLength(2);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      await expect(save).toBeEnabled();
      if (label === 'webdav-password') {
        const passwordInput = page.locator('app-single-destination input[autocomplete="new-password"]');
        const secretFrom = (target: string) => new URL(target).searchParams.get('auth-password');
        const mask = secretFrom(initial.Backup!.TargetURL!);
        expect(mask).toMatch(/^\*+$/);
        await expect(passwordInput).toHaveValue(mask!);
        expect(writes).toHaveLength(0);
        const replacement = 'fixture + & % password';
        await passwordInput.fill(replacement);
        const saveDestination = async () => {
          const pending = page.waitForResponse(
            (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
          );
          await save.click();
          const response = await pending;
          expect(response.ok(), await response.text()).toBe(true);
          return response.request().postDataJSON() as GetBackupResultDto;
        };
        expect(secretFrom((await saveDestination()).Backup!.TargetURL!)).toBe(replacement);
        const expectedUrl = url.replace('auth-password=initial', 'auth-password=' + encodeURIComponent(replacement));
        expect(storedUrl()).toBe(expectedUrl);
        await page.reload();
        await expect(passwordInput).toHaveValue(mask!);
        expect(secretFrom((await saveDestination()).Backup!.TargetURL!)).toBe(mask);
        expect(storedUrl()).toBe(expectedUrl);
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        expect(writes).toHaveLength(2);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      await expect(page.locator('app-single-destination')).toBeVisible();
      if (label === 'ssh-port') {
        const port = page.getByRole('spinbutton', { name: 'Port', exact: true });
        await expect(port).toHaveValue('22');
        expect(writes).toHaveLength(0);
        await port.fill('2222');
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace(':22/', ':2222/'));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(port).toHaveValue('2222');
        expect(writes).toHaveLength(1);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      if (label === 'unparseable') {
        await expect(
          page.getByText('The destination URL could not be read into the fields below', { exact: false })
        ).toBeVisible();
      }
      if (label === 'ssh-multiline') {
        const textarea = page.locator('app-single-destination app-file-drop-textarea textarea');
        const text = 'fixture first line\n\nfixture second + & line\n';
        await expect(textarea).toBeVisible();
        expect(writes).toHaveLength(0);
        await textarea.fill(text);
        const saveDestination = async () => {
          const pending = page.waitForResponse(
            (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
          );
          await save.click();
          const response = await pending;
          expect(response.ok(), await response.text()).toBe(true);
        };
        await saveDestination();
        const saved = url.replace('ssh-key=initial', 'ssh-key=' + encodeURIComponent(text));
        expect(storedUrl()).toBe(saved);
        await page.reload();
        // The server may mask the key on GET. An untouched save must keep the original text.
        const reloadedUrl = (await get()).Backup!.TargetURL!;
        await expect(textarea).toHaveValue(new URL(reloadedUrl).searchParams.get('ssh-key')!);
        await saveDestination();
        expect(storedUrl()).toBe(saved);
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        expect(writes).toHaveLength(2);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      // Allow the form's initial render/effects to run, without editing anything.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(writes).toHaveLength(0);
      expect(storedUrl()).toBe(url);

      if (label === 'azure-size') {
        const size = page
          .locator('app-single-destination app-size')
          .filter({ hasText: /size of each uploaded block/i });
        const amount = size.getByRole('spinbutton');
        const unit = size.locator('sh-select .selected-value');
        await expect(amount).toHaveValue('64');
        await expect(unit).toHaveText('MB');
        await amount.fill('128');
        await unit.click();
        await page.getByRole('option', { name: 'KB', exact: true }).click();
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace('azure-upload-block-size=64MB', 'azure-upload-block-size=128KB'));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(amount).toHaveValue('128');
        await expect(unit).toHaveText('KB');
        expect(writes).toHaveLength(1);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      const actions: string[] = [];
      if (label === 'sharepoint-time') {
        const timespan = page
          .locator('app-single-destination app-timespan')
          .filter({ hasText: /SharePoint web operations/i });
        const amount = timespan.getByRole('spinbutton');
        const unit = timespan.locator('button.trigger');
        await expect(amount).toHaveValue('2');
        await expect(unit).toHaveText('Minutes');
        await amount.fill('7');
        await unit.click();
        await page.getByRole('button', { name: 'Hours', exact: true }).click();
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace('web-timeout=2m', 'web-timeout=7h'));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(amount).toHaveValue('7');
        await expect(unit).toHaveText('Hours');
        expect(writes).toHaveLength(1);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      for (const action of ['mouse', 'reload-keyboard', 'description-only']) {
        if (action === 'reload-keyboard') {
          await page.reload();
          await expect(save).toBeEnabled();
        } else if (action === 'description-only') {
          await page.getByRole('link', { name: 'General', exact: true }).click();
          await page.getByPlaceholder('Your backup description').fill('Changed without editing the destination');
        }
        expect(writes).toHaveLength(actions.length);
        const before = await get();
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        if (action === 'reload-keyboard') await save.press('Enter');
        else await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        const body: GetBackupResultDto = response.request().postDataJSON();
        expect(body.Backup!.TargetURL).toBe(before.Backup!.TargetURL);
        expect(advancedOptions(body)).toEqual(expectedOptions);
        expect(storedUrl()).toBe(url);
        const after = await get();
        expect(advancedOptions(after)).toEqual(expectedOptions);
        // The server may normalize the boolean's casing; preserve its meaning.
        for (const job of [body, after]) {
          expect(
            String(job.Backup!.Settings!.find(({ Name }) => Name === '--no-encryption')?.Value).toLowerCase()
          ).toBe('true');
        }
        await expect(page.getByRole('status').filter({ hasText: 'Backup settings saved.' })).toBeVisible();
        await expect(save).toBeEnabled();
        actions.push(action);
      }
      if (label === 's3-path') {
        const path = page.getByRole('textbox', { name: 'Folder path', exact: true });
        const savePath = async () => {
          const pending = page.waitForResponse(
            (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
          );
          await save.click();
          const response = await pending;
          expect(response.ok(), await response.text()).toBe(true);
          await page.reload();
        };
        await page.goto(`/backup/${id}/destination`);
        await expect(path).toHaveValue('original');
        expect(writes).toHaveLength(3);
        await path.fill('manual folder');
        await savePath();
        const manualUrl = url.replace('/original?', '/manual%20folder?');
        expect(storedUrl()).toBe(manualUrl);
        await expect(path).toHaveValue('manual folder');

        // Use the real server for persistence, with a deterministic remote folder listing.
        const listedUrls: string[] = [];
        await page.route('**/api/v2/destination/list', (route) => {
          listedUrls.push(route.request().postDataJSON().DestinationUrl);
          return route.fulfill({
            json: {
              Success: true,
              Data: { Items: [{ Path: '/picked/', Size: -1, Metadata: null }], HasMore: false, Offset: 0 },
            },
          });
        });
        await page.getByRole('button', { name: 'Browse ...', exact: true }).click();
        const dialog = page
          .getByRole('dialog')
          .filter({ has: page.getByRole('heading', { name: 'Select destination folder' }) });
        await dialog.getByRole('treeitem', { name: 'picked', exact: true }).click();
        await dialog.getByRole('button', { name: 'Use this folder', exact: true }).click();
        expect(listedUrls).toContain(manualUrl);
        await expect(path).toHaveValue('manual folder/picked/');
        await savePath();
        expect(storedUrl()).toBe(manualUrl.replace('/manual%20folder?', '/manual%20folder/picked/?'));
        await expect(path).toHaveValue('manual folder/picked/');
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        expect(writes).toHaveLength(5);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      await page.reload();
      await expect(page.getByPlaceholder('Your backup description')).toHaveValue(
        'Changed without editing the destination'
      );
      expect(storedUrl()).toBe(url);
      if (label === 'file') {
        await page.goto(`/backup/${id}/destination`);
        const openTextEditor = async () => {
          await page.getByRole('button', { name: 'Advanced option actions', exact: true }).click();
          await page.getByRole('button', { name: /Edit contents as text/ }).click();
        };
        await openTextEditor();
        const text = page.getByPlaceholder('Paste advanced options here, one per line.');
        const previous = await text.inputValue();
        const custom = 'one + two&x=3';
        const draft = `${previous}\n\n  fixture-extra = ${custom}  `;
        await text.fill(draft);
        await expect(text).toHaveValue(draft);
        expect(writes).toHaveLength(3);
        expect(storedUrl()).toBe(url);
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url + '&fixture-extra=' + encodeURIComponent(custom));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await openTextEditor();
        await expect(text).toHaveValue(`${previous}\nfixture-extra=${custom}`);
        expect(writes).toHaveLength(4);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
        return;
      }
      expect(writes).toHaveLength(3);
      if (label === 'ssh') {
        await page.goto(`/backup/${id}/destination`);
        const server = page.locator('app-single-destination').getByRole('textbox', { name: /^Server\b/ });
        await expect(server).toHaveValue('Example.COM');
        await server.fill('edited.example.invalid');
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace('Example.COM', 'edited.example.invalid'));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(server).toHaveValue('edited.example.invalid');
        expect(writes).toHaveLength(4);
        actions.push('edit-ssh-server-and-reload');
      }
      expect(unexpected).toEqual([]);
      expect(errors).toEqual([]);
      if (label === 's3') {
        const field = page.locator('app-single-destination sh-select').filter({
          has: page.locator('label', { hasText: /^\s*Server\b/ }),
        });
        const server = field.getByRole('combobox');
        await page.goto(`/backup/${id}/destination`);
        await expect(field.locator('.selected-value')).toHaveText('s3.example.invalid');

        for (const host of ['s3.wasabisys.com', 'custom-s3.example.invalid']) {
          await field.locator('.selected-value').click();
          if (host === 's3.wasabisys.com') {
            await page.getByRole('option', { name: /s3\.wasabisys\.com/ }).click();
          } else {
            await server.fill(host);
            await server.press('Tab');
          }
          const pending = page.waitForResponse(
            (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
          );
          await save.click();
          const response = await pending;
          expect(response.ok(), await response.text()).toBe(true);
          expect(new URL(String(storedUrl())).searchParams.get('s3-server-name')).toBe(host);
          expect(advancedOptions(await get())).toEqual(expectedOptions);
          await page.reload();
          await expect(field.locator('.selected-value')).toContainText(host);
        }
        expect(writes).toHaveLength(5);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
      }
      const info = await (await api.get('/api/v1/systeminfo')).json();
      if (label === 'ftp-encoding') {
        await page.goto(`/backup/${id}/destination`);
        const labelText = /^\s*Configure the SSL policy to use when encryption is enabled/;
        const field = page.locator('app-single-destination sh-select').filter({
          has: page.locator('label', { hasText: labelText }),
        });
        const chips = field.locator('.selected-value sh-chip');
        await expect(chips).toHaveCount(2);
        await expect(chips.filter({ hasText: 'Tls12' })).toBeVisible();
        await expect(chips.filter({ hasText: 'Tls13' })).toBeVisible();
        await field.locator('label', { hasText: labelText }).click();
        await page.getByRole('option', { name: 'Tls12', exact: true }).click();
        await page.getByRole('option', { name: 'Tls11', exact: true }).click();
        await field.getByRole('combobox', { includeHidden: true }).press('Tab');
        await expect(page.getByRole('listbox')).toBeHidden();

        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        const savedUrl = String(storedUrl());
        const previousParams = new URL(url).searchParams;
        const savedParams = new URL(savedUrl).searchParams;
        expect(savedParams.get('ftp-ssl-protocols')?.split(',').sort()).toEqual(['Tls11', 'Tls13']);
        savedParams.delete('ftp-ssl-protocols');
        previousParams.delete('ftp-ssl-protocols');
        expect([...savedParams]).toEqual([...previousParams]);
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(chips).toHaveCount(2);
        await expect(chips.filter({ hasText: 'Tls11' })).toBeVisible();
        await expect(chips.filter({ hasText: 'Tls13' })).toBeVisible();
        expect(writes).toHaveLength(4);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
      }
      await testInfo.attach('destination-preservation', {
        body: JSON.stringify(
          {
            label,
            actions,
            writes: writes.length,
            exactStoredUrlPreserved: true,
            advancedOptionsPreserved: true,
            unexpected,
            errors,
            serverVersion: info.ServerVersionName,
            runtime: info.CLRVersion,
          },
          null,
          2
        ),
        contentType: 'application/json',
      });
      if (label === 'pcloud') {
        await page.goto(`/backup/${id}/destination`);
        const regionSelect = page.locator('app-single-destination sh-select').filter({ hasText: 'Server' });
        const region = regionSelect.locator('input');
        await expect(region).toHaveValue('api.pcloud.com');
        await regionSelect.click();
        await regionSelect.getByRole('option', { name: /pCloud Europe/ }).click();
        const pending = page.waitForResponse(
          (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === endpoint
        );
        await save.click();
        const response = await pending;
        expect(response.ok(), await response.text()).toBe(true);
        expect(storedUrl()).toBe(url.replace('api.pcloud.com', 'eapi.pcloud.com'));
        expect(advancedOptions(await get())).toEqual(expectedOptions);
        await page.reload();
        await expect(region).toHaveValue('eapi.pcloud.com');
        expect(writes).toHaveLength(4);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
      }
    } finally {
      const deleted = await api.delete(endpoint, {
        params: { 'delete-local-db': 'false', 'delete-remote-files': 'false' },
      });
      expect(deleted.ok(), await deleted.text()).toBe(true);
    }
  });
}
