/**
 * seasand — theme handling for the popup (light / dark / system).
 * @license MIT
 */

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function resolveTheme(settings) {
  if (settings.theme === 'light' || settings.theme === 'dark') return settings.theme;
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

export function applyTheme(settings) {
  document.documentElement.dataset.theme = resolveTheme(settings);
}

/** Re-apply the theme whenever the OS scheme changes while on "system". */
export function initThemeSystem(callback) {
  const mq = window.matchMedia(DARK_QUERY);
  mq.addEventListener('change', callback);
}
