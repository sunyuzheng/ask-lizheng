// The app shells identify themselves, even when the underlying WebView looks like a browser.
// Preserve the same consent and purchase-link rules on an unrecognized native platform.
export function appClient(ua) {
  if (/miniProgram/i.test(ua)) return 'mini';
  if (!/AskLizhengApp\//i.test(ua)) return '';
  if (/Android/i.test(ua)) return 'android';
  return /iPhone|iPad|iPod|Macintosh/i.test(ua) ? 'ios' : 'unknown';
}
export const APP_CLIENT = appClient(typeof navigator === 'undefined' ? '' : navigator.userAgent);
export const IN_APP = !!APP_CLIENT;
