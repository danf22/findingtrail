import { useEffect, useState } from 'react';
import { filtersFromSearch, filtersToSearch, type ThreadFilters } from '@findingtrail/domain';
export type Board = 'overview' | 'mine' | 'shared';
export type Route =
  | { name: 'list'; filters: ThreadFilters }
  | { name: 'thread'; id: string; back: string }
  /** `plain`: bare `#/metrics` (the nav link), where a chosen start dashboard may take over. */
  | { name: 'metrics'; filters: ThreadFilters; board: Board; dash?: string; plain?: boolean }
  | { name: 'insights'; filters: ThreadFilters }
  | { name: 'report'; filters: ThreadFilters }
  | { name: 'developers'; filters: ThreadFilters }
  | { name: 'admin' };
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, search = ''] = raw.split('?');
  if (path.startsWith('/thread/')) {
    return { name: 'thread', id: decodeURIComponent(path.slice('/thread/'.length)), back: search };
  }
  if (path === '/admin') return { name: 'admin' };
  if (path === '/insights') return { name: 'insights', filters: filtersFromSearch(search) };
  if (path === '/report') return { name: 'report', filters: filtersFromSearch(search) };
  if (path === '/developers') return { name: 'developers', filters: filtersFromSearch(search) };
  if (path === '/metrics') {
    const p = new URLSearchParams(search);
    const b = p.get('board');
    const board: Board = b === 'mine' || b === 'shared' ? b : 'overview';
    return { name: 'metrics', filters: filtersFromSearch(search), board, dash: board === 'overview' ? undefined : p.get('dash') || undefined, ...(search === '' ? { plain: true } : {}) };
  }
  return { name: 'list', filters: filtersFromSearch(search) };
}
const withSearch = (path: string, search: string) => `#${path}${search ? `?${search}` : ''}`;
export const listHref = (f: ThreadFilters = {}) => withSearch('/', filtersToSearch(f));
export const metricsHref = (f: ThreadFilters = {}) => withSearch('/metrics', filtersToSearch(f));
/** Saved dashboards: the tab (`mine` or `shared`) and optionally one dashboard. */
export const boardHref = (board: Board, dash?: string) =>
  board === 'overview' ? '#/metrics?board=overview' : `#/metrics?board=${board}${dash ? `&dash=${encodeURIComponent(dash)}` : ''}`;
export const insightsHref = (f: ThreadFilters = {}) => withSearch('/insights', filtersToSearch(f));
/** The printable executive report for a scope. */
export const reportHref = (f: ThreadFilters = {}) => withSearch('/report', filtersToSearch(f));
export const developersHref = (f: ThreadFilters = {}) => withSearch('/developers', filtersToSearch(f));
/** `back` keeps the explorer filters so you can return to the same list. */
export const threadHref = (id: string, back: ThreadFilters = {}) =>
  withSearch(`/thread/${encodeURIComponent(id)}`, filtersToSearch(back));
export const adminHref = () => '#/admin';
/** GitHub redirects here after the App install: the site root with `installation_id` and `state` in the query. */
export function hasInstallReturn(search: string): boolean {
  const p = new URLSearchParams(search);
  return p.has('installation_id') && p.has('state');
}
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
