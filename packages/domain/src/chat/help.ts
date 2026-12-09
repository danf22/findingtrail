export const APP_HELP_TOPICS = [
  'overview',
  'threads',
  'metrics',
  'insights',
  'developers',
  'admin',
  'connect_github',
  'filters',
  'export',
  'theme',
  'assistant',
  'dashboards',
] as const;
export type AppHelpTopic = (typeof APP_HELP_TOPICS)[number];

export interface AppRoute {
  /** Hash path. */
  path: string;
  label: string;
  /** Who sees it. */
  access: 'everyone' | 'admin';
  purpose: string;
}

/** Navigation map of the app (hash router). Keep in sync with `src/ui/router.ts`. */
export const APP_ROUTES: readonly AppRoute[] = [
  { path: '/', label: 'Threads', access: 'everyone', purpose: 'Explorer: every review thread opened by a scanner, with filters, search and CSV export.' },
  { path: '/metrics', label: 'Metrics', access: 'everyone', purpose: 'Dashboards: the built-in one (reply and resolution rates, median times, distributions, weekly trend, backlog, merged-with-open-finding lists) plus My dashboards and Shared dashboards the assistant can draft.' },
  { path: '/insights', label: 'Insights', access: 'everyone', purpose: 'AI-written diagnosis per scanner tool, with numbers computed by the server. Admins generate it.' },
  { path: '/developers', label: 'Developers', access: 'everyone', purpose: 'Per engineer: open findings by severity, oldest open age, median first reply and median resolution.' },
  { path: '/thread/:id', label: 'Thread detail', access: 'everyone', purpose: 'One finding with its comments and a link to GitHub.' },
  { path: '/admin', label: 'Admin', access: 'admin', purpose: 'Connect GitHub, choose repositories, AI model and token budget, run analysis, set the assistant daily limit.' },
];

export const APP_HELP: Record<AppHelpTopic, { title: string; text: string }> = {
  overview: {
    title: 'What FindingTrail does',
    text: 'FindingTrail tracks security-scanner findings (Aikido, Snyk and others) that appear as review threads on GitHub pull requests. It shows how fast developers reply and resolve, which tools are noisy, which findings reached a merged PR still open, and who owns open findings. Pages: Threads, Metrics, Insights, Developers, and Admin for admins. The data is read-only.',
  },
  threads: {
    title: 'Threads (explorer)',
    text: 'The home page lists review threads. Use the filters (repo, tool, severity, type, resolved, replied, PR author, dates, text search) to narrow the list, open a thread for the full conversation, and use Export CSV to download the filtered list.',
  },
  metrics: {
    title: 'Metrics',
    text: 'The Metrics page shows the share of findings with a developer reply, the share resolved, median time to first reply and to resolution, distributions by severity, tool and repo, a weekly trend, the oldest open findings without a reply, and open findings in merged PRs. Clicking a number opens the matching threads. The tabs My dashboards and Shared hold custom dashboards.',
  },
  insights: {
    title: 'Insights',
    text: 'Insights shows an AI-written assessment of each scanner tool (effectiveness, noise, false-positive signals, AutoFix acceptance, recommendations). Numbers come from the server, not from the model. Only admins can generate a new report.',
  },
  developers: {
    title: 'Developers',
    text: 'Developers lists each engineer with open findings by severity, age of the oldest open one, median first reply and median resolution time, and how many findings they handled. Each number links to the threads behind it.',
  },
  admin: {
    title: 'Admin',
    text: 'Admins connect GitHub, pick repositories, add public repositories, choose the AI model and token budget, test the model, classify replies, generate insights, schedule the analysis, and set the daily message limit of the assistant. Viewers do not see this page.',
  },
  connect_github: {
    title: 'Connect GitHub',
    text: 'An admin opens Admin, chooses Connect GitHub, installs the read-only FindingTrail GitHub App on the organization or account and picks the repositories. GitHub redirects back to the app and the connection is completed. After that, Sync repositories and a backfill load existing pull requests, and webhooks keep the data current.',
  },
  filters: {
    title: 'Filters',
    text: 'Filters live in the page URL, so a filtered view can be bookmarked or shared. Dashboard numbers and tables link to the Threads page with the matching filters applied.',
  },
  export: {
    title: 'Export',
    text: 'On the Threads page, Export CSV downloads the currently filtered threads. In the connected app, each export is recorded in an audit log. Known credentials are masked in comments.',
  },
  theme: {
    title: 'Theme',
    text: 'The theme toggle in the top bar switches between light and dark.',
  },
  assistant: {
    title: 'Assistant',
    text: 'The assistant answers questions about the data and the app. It reads the same data you can see, never changes data, can propose dashboards that you save yourself, and has a daily message limit per user. Conversations are kept for 30 days.',
  },
  dashboards: {
    title: 'Custom dashboards',
    text: 'Ask the assistant to build a dashboard (for example "a dashboard of open critical findings by repo"). It shows a live preview in the chat; nothing is saved until you click Save to Metrics. Saved dashboards appear in Metrics under My dashboards, where you can rename, reorder, duplicate or delete them. Shared shows dashboards published by admins; only admins can publish. Limits: 20 dashboards per user and 12 widgets per dashboard.',
  },
};

const ROUTE_PATHS = ['/', '/metrics', '/insights', '/developers', '/admin'];

/**
 * True for in-app links (`#/` plus a known route) and `https://github.com/...`. Anything else, such as
 * `javascript:` URLs, other hosts and protocol-relative links, is rejected.
 */
export function isSafeAppHref(href: string): boolean {
  if (typeof href !== 'string' || href.length === 0 || href.length > 2000) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f\\]/.test(href)) return false;
  if (href.startsWith('#/')) {
    const path = href.slice(1).split('?')[0].split('#')[0];
    if (ROUTE_PATHS.includes(path)) return true;
    return path.startsWith('/thread/') && path.length > '/thread/'.length && !path.slice('/thread/'.length).includes('/');
  }
  try {
    const u = new URL(href);
    return u.protocol === 'https:' && u.hostname === 'github.com' && u.username === '' && u.password === '' && u.port === '';
  } catch {
    return false;
  }
}
