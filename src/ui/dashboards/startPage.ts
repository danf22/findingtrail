/** The dashboard a user opens Metrics on, kept per browser. Absent means the Overview tab. */
export interface StartPage {
  scope: 'mine' | 'shared';
  id: string;
}
const KEY = 'findingtrail-metrics-start';

export function readStartPage(): StartPage | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown;
    if (raw && typeof raw === 'object') {
      const { scope, id } = raw as Record<string, unknown>;
      if ((scope === 'mine' || scope === 'shared') && typeof id === 'string' && id) return { scope, id };
    }
  } catch {
    // unreadable or blocked storage: no start page
  }
  return null;
}
export function writeStartPage(page: StartPage | null): void {
  try {
    if (page) window.localStorage.setItem(KEY, JSON.stringify(page));
    else window.localStorage.removeItem(KEY);
  } catch {
    // storage unavailable: the choice is not kept
  }
}
/** A just-created dashboard opens in edit mode once; the flag survives the navigation to it. */
let editOnOpen: string | null = null;
export const openInEditMode = (id: string) => {
  editOnOpen = id;
};
/** Read during render (safe to repeat); cleared with `clearEditOnOpen` once the dashboard is shown. */
export const shouldEditOnOpen = (id: string) => editOnOpen === id;
export const clearEditOnOpen = () => {
  editOnOpen = null;
};
