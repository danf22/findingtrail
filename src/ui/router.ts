import { useEffect, useState } from 'react';
import { filtersFromSearch, filtersToSearch, type ThreadFilters } from '@aikido-insights/domain';
export type Route =
  | { name: 'list'; filters: ThreadFilters }
  | { name: 'thread'; id: string; back: string }
  | { name: 'metrics'; filters: ThreadFilters };
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, search = ''] = raw.split('?');
  if (path.startsWith('/hilo/')) {
    return { name: 'thread', id: decodeURIComponent(path.slice('/hilo/'.length)), back: search };
  }
  if (path === '/metricas') return { name: 'metrics', filters: filtersFromSearch(search) };
  return { name: 'list', filters: filtersFromSearch(search) };
}
const withSearch = (path: string, search: string) => `#${path}${search ? `?${search}` : ''}`;
export const listHref = (f: ThreadFilters = {}) => withSearch('/', filtersToSearch(f));
export const metricsHref = (f: ThreadFilters = {}) => withSearch('/metricas', filtersToSearch(f));
/** `back` conserva los filtros del explorador para volver a la misma lista. */
export const threadHref = (id: string, back: ThreadFilters = {}) =>
  withSearch(`/hilo/${encodeURIComponent(id)}`, filtersToSearch(back));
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
