import { parseGuardrailStats } from '@findingtrail/domain';

/** Label for the error code of an AI run; unknown codes are shown as they are. */
const ERROR_LABEL: Record<string, string> = {
  guardrail_intervened: 'Blocked by guardrail',
  invalid_model_output: 'Model answer was not a valid report',
  time_budget: 'Ran out of time',
};
export function runErrorLabel(code: string | null): string {
  return code ? (ERROR_LABEL[code] ?? code) : '';
}

/** Short counts from `stats.guardrail`, such as "2 blocked, 1 masked"; null when nothing happened. */
export function guardrailSummary(stats: Record<string, unknown> | null | undefined): string | null {
  const g = parseGuardrailStats(stats?.guardrail);
  if (!g) return null;
  const blocked = g.blockedInput + g.blockedOutput;
  const parts = [
    ...(blocked > 0 ? [`${blocked} blocked`] : []),
    ...(g.masked > 0 ? [`${g.masked} masked`] : []),
    ...(g.toolResultsWithheld > 0 ? [`${g.toolResultsWithheld} withheld`] : []),
  ];
  return parts.length > 0 ? parts.join(', ') : null;
}
