const DAY = 86_400_000;
/** Clave de semana ISO (UTC), p. ej. 2025-W02. */
export function isoWeekKey(iso: string): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Lunes y domingo (YYYY-MM-DD) de una clave de semana ISO. */
export function weekRange(weekKey: string): { from: string; to: string } {
  const [y, w] = weekKey.split('-W').map(Number);
  const jan4 = Date.UTC(y, 0, 4);
  const jan4Dow = new Date(jan4).getUTCDay() || 7;
  const monday = jan4 - (jan4Dow - 1) * DAY + (w - 1) * 7 * DAY;
  return { from: ymd(monday), to: ymd(monday + 6 * DAY) };
}
