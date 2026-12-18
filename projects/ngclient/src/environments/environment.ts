export const environment = {
  production: false,
  baseUrl: '/api',
  machineServerUrl: '${WS_URL}',
  // The console origins that may show this interface in a frame and hand it a relay configuration
  consoleOrigins: ['https://dev-app.duplicati.com', 'https://localhost.duplicati.com:4202', 'https://localhost:4202'],
  // Replaces consoleOrigins when the build sets CONSOLE_ORIGINS, a comma separated list
  consoleOriginsOverride: '${CONSOLE_ORIGINS}',
  // The machine servers a relay configuration may name, besides machineServerUrl
  machineServerOrigins: ['wss://dev-gateway.api.duplicati.com', 'wss://localhost:5003'],
  defaultTimeout: 30000,
};
