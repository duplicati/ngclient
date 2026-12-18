// Writes the WS_URL and CONSOLE_ORIGINS build arguments into the Angular environment files.
// Run from the Dockerfile before the Angular build.
const replacements = [
  { placeholder: "'${WS_URL}'", value: JSON.stringify(Bun.env.WS_URL ?? '') },
  { placeholder: "'${CONSOLE_ORIGINS}'", value: JSON.stringify(Bun.env.CONSOLE_ORIGINS ?? '') },
];

for (const file of ['environment.ts', 'environment.prod.ts']) {
  const path = `projects/ngclient/src/environments/${file}`;
  let source = await Bun.file(path).text();
  for (const { placeholder, value } of replacements) source = source.replace(placeholder, () => value);
  await Bun.write(path, source);
}
