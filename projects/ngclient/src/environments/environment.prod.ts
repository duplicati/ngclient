export const environment = {
  production: true,
  baseUrl: '/api',
  machineServerUrl: '${WS_URL}',
  // The console origins that may show this interface in a frame and hand it a relay configuration
  consoleOrigins: ['https://app.duplicati.com'],
  // Replaces consoleOrigins when the build sets CONSOLE_ORIGINS, a comma separated list
  consoleOriginsOverride: '${CONSOLE_ORIGINS}',
  // The machine servers a relay configuration may name, besides machineServerUrl
  machineServerOrigins: ['wss://gateway.api.duplicati.com'],
  defaultTimeout: 60000,
};
