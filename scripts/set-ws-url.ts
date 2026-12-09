// Writes the WS_URL build argument into the Angular environment files.
// Run from the Dockerfile before the Angular build.
const value = JSON.stringify(Bun.env.WS_URL ?? '');

for (const file of ['environment.ts', 'environment.prod.ts']) {
  const path = `projects/ngclient/src/environments/${file}`;
  const source = await Bun.file(path).text();
  await Bun.write(
    path,
    source.replace("'${WS_URL}'", () => value)
  );
}
