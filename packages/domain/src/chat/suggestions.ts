/** Starters of the dashboard builder on Metrics: each one asks for a dashboard. */
export const DASHBOARD_STARTERS: readonly string[] = [
  'Build an executive dashboard for my CISO',
  'Create a dashboard of open critical findings by repository with a weekly trend',
  'Compare our scanners: volume, false positives and response time',
  'Show how fast developers reply to and resolve findings',
  'Track the cost of false positives per scanner',
  'Make a backlog dashboard: open findings by age and severity',
];
/** Starter questions of the empty chat, phrased the way CISOs, AppSec leads and engineering managers ask them. */
export const STARTER_QUESTIONS: readonly string[] = [
  'Which critical findings were merged and are still unresolved?',
  'What does our backlog look like by severity and age?',
  'Which scanner is the noisiest, and how many false positives does it produce?',
  'How often do developers accept AutoFix suggestions?',
  'What are our response and resolution times, and which teams are slowest?',
  'Which repositories carry the most open risk?',
  'Is the number of findings going up or down over time?',
  'Give me an executive summary of our security findings posture.',
  'What evidence can I show an auditor for SOC 2 or ISO 27001 about finding remediation?',
  'How do I connect GitHub?',
];
