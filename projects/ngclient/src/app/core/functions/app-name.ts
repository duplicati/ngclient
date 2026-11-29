/** The name shown when the build sets no branding name */
export const DEFAULT_APP_NAME = 'Duplicati';

/**
 * The name a build with its own name sets in `window.BRANDING_NAME`, or null when it sets none.
 * An empty or non-text value counts as not set.
 */
export function getBrandingName(): string | null {
  const name = (window as { BRANDING_NAME?: unknown }).BRANDING_NAME;
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null;
}

/** The name of the application for the texts of the UI: the branding name, or Duplicati without one */
export function getAppName(): string {
  return getBrandingName() ?? DEFAULT_APP_NAME;
}
