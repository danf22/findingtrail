import { useEffect, useState } from 'react';
import { filtersFromSearch, filtersToSearch, type ThreadFilters } from '@aikido-insights/domain';
export type Route =
  | { name: 'list'; filters: ThreadFilters }
  | { name: 'thread'; id: string; back: string }
  | { name: 'metrics'; filters: ThreadFilters };
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, search = ''] = raw.split('?');
  if (path.startsWith('/thread/')) {
    return { name: 'thread', id: decodeURIComponent(path.slice('/thread/'.length)), back: search };
  }
  if (path === '/metrics') return { name: 'metrics', filters: filtersFromSearch(search) };
  return { name: 'list', filters: filtersFromSearch(search) };
}
const withSearch = (path: string, search: string) => `#${path}${search ? `?${search}` : ''}`;
export const listHref = (f: ThreadFilters = {}) => withSearch('/', filtersToSearch(f));
export const metricsHref = (f: ThreadFilters = {}) => withSearch('/metrics', filtersToSearch(f));
/** `back` keeps the explorer filters so you can return to the same list. */
export const threadHref = (id: string, back: ThreadFilters = {}) =>
  withSearch(`/thread/${encodeURIComponent(id)}`, filtersToSearch(back));
export function navigate(href: string, replace = false) {
  if (replace) window.history.replaceState(null, '', href);
  else window.location.hash = href;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
export function useRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return parseHash(hash);
}
