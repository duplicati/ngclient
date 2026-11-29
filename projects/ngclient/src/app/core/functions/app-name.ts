/** The name shown when the build sets no branding name */
export const DEFAULT_APP_NAME = 'Duplicati';

/**
 * The name of the application for the texts of the UI. A build with its own name sets it in
 * `window.BRANDING_NAME`, which the logo also shows.
 */
export function getAppName(): string {
  const name = (window as { BRANDING_NAME?: unknown }).BRANDING_NAME;
  return typeof name === 'string' && name.trim() !== '' ? name : DEFAULT_APP_NAME;
}
