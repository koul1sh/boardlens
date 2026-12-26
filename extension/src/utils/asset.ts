/** Resolve a file packaged in `extension/public` for both extension pages and the Vite dev server. */
export function assetUrl(path: string): string {
  const clean = path.replace(/^\/+/, '');
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) return chrome.runtime.getURL(clean);
  return `/${clean}`;
}
