import type { Severity } from '@aikido-insights/domain';
export const SEVERITY_LABEL: Record<Severity, string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Media',
  baja: 'Baja',
  desconocido: 'Desconocida',
};
export const SEVERITIES = Object.keys(SEVERITY_LABEL) as Severity[];
export const PR_STATE_LABEL = { open: 'Abierto', merged: 'Mergeado', closed: 'Cerrado' } as const;
export const TYPE_LABEL: Record<string, string> = {
  secretos: 'Secretos',
  sast: 'SAST',
  dependencias: 'Dependencias',
  iac: 'IaC',
  licencias: 'Licencias',
  desconocido: 'Desconocido',
};
export const typeLabel = (t: string) => TYPE_LABEL[t] ?? t;
export const formatDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString('es', { timeZone: 'UTC' }) : '');
export const formatDateTime = (iso: string) =>
  iso ? new Date(iso).toLocaleString('es', { timeZone: 'UTC' }) + ' UTC' : '';
/** Solo http(s): evita enlaces javascript: en datos externos. */
export const safeUrl = (u: string | undefined | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null);
