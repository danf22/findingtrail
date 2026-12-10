const round1 = (n: number) => Math.round(n * 10) / 10;
/** Hours under 2 days, days under 2 months, then months under 2 years, then years. */
export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  const hours = ms / 3_600_000;
  if (hours < 48) return `${round1(hours)} h`;
  const days = hours / 24;
  if (days < 60) return `${round1(days)} d`;
  if (days < 730) return `${round1(days / 30.44)} mo`;
  return `${round1(days / 365.25)} y`;
}
