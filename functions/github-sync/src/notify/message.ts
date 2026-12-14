export type SlackRule = 'new_finding' | 'merged_open' | 'no_reply';
/** What a notification may contain. Deliberately no comment text, PR title or PR description. */
export interface FindingItem {
  threadId: string;
  tool: string;
  repo: string;
  prNumber: number;
  severity: string;
  findingType: string;
  rules: SlackRule[];
}
export interface SlackMessage {
  text: string;
  blocks: unknown[];
}
const RULE_LABEL: Record<SlackRule, string> = {
  new_finding: 'New finding',
  merged_open: 'Merged with the finding still open',
  no_reply: 'No developer reply yet',
};
const MAX = 100;
/** Escapes the three characters Slack treats as control characters in mrkdwn and fallback text. */
export const escapeSlack = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Strips control characters and caps the length of a value that comes from GitHub or a scanner. */
const clean = (v: unknown): string =>
  // eslint-disable-next-line no-control-regex
  String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, MAX);
/** Link to the thread in the app, or null when the base URL is missing or not https. Only the id is encoded user data. */
export function threadLink(appUrl: string | undefined, threadId: string): string | null {
  if (!appUrl) return null;
  const base = appUrl.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/?#]+$/.test(base)) return null;
  return `${base}/#/thread/${encodeURIComponent(threadId)}`;
}
const field = (label: string, value: string) => ({ type: 'plain_text', text: `${label}: ${value}` });
const linkBlock = (url: string | null) =>
  url ? [{ type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open in FindingTrail' }, url }] }] : [];
export function buildFindingMessage(item: FindingItem, appUrl?: string): SlackMessage {
  const severity = clean(item.severity);
  const repo = clean(item.repo);
  const tool = clean(item.tool);
  const type = clean(item.findingType);
  const rules = item.rules.map((r) => RULE_LABEL[r]).join(', ');
  const title = `${severity.toUpperCase()} finding in ${repo} #${Number(item.prNumber)}`;
  return {
    text: escapeSlack(`${title} (${tool}, ${type}). ${rules}.`),
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title.slice(0, 150) } },
      {
        type: 'section',
        fields: [field('Scanner', tool), field('Repository', repo), field('Pull request', `#${Number(item.prNumber)}`), field('Severity', severity), field('Type', type), field('Rule', rules)],
      },
      ...linkBlock(threadLink(appUrl, item.threadId)),
    ],
  };
}
export function buildSummaryMessage(count: number, appUrl?: string): SlackMessage {
  const n = Math.max(0, Math.floor(count));
  const text = `${n} more finding${n === 1 ? '' : 's'} matched the notification rules and ${n === 1 ? 'was' : 'were'} not sent individually.`;
  const base = appUrl?.trim().replace(/\/+$/, '');
  const link = base && /^https:\/\/[^\s/?#]+$/.test(base) ? linkBlock(`${base}/`) : [];
  return { text: escapeSlack(text), blocks: [{ type: 'section', text: { type: 'plain_text', text } }, ...link] };
}
export function buildTestMessage(): SlackMessage {
  const text = 'FindingTrail test message. Slack notifications are connected.';
  return { text, blocks: [{ type: 'section', text: { type: 'plain_text', text } }] };
}
