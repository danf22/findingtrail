/** Lets the data layer tell the auth layer that the backend refused the user's token (401). */
type Listener = () => void;
const listeners = new Set<Listener>();

export function onSessionExpired(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifySessionExpired(): void {
  listeners.forEach((l) => l());
}

/** True for a PostgREST/HTTP error that means the token is missing, invalid or expired. */
export function isExpiredSessionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: unknown; code?: unknown };
  return e.status === 401 || e.code === 'PGRST301' || e.code === 'PGRST303';
}
