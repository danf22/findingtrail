import { describe, expect, it } from 'vitest';
import { APP_HELP, APP_HELP_TOPICS, isSafeAppHref } from './help';

describe('isSafeAppHref', () => {
  it('allows known in-app routes and GitHub', () => {
    for (const h of ['#/', '#/?severity=critical', '#/metrics', '#/metrics?repo=a%2Fb', '#/insights', '#/developers', '#/admin', '#/thread/a%2Fb%231%3At', 'https://github.com/acme/api/pull/3']) {
      expect(isSafeAppHref(h), h).toBe(true);
    }
  });
  it('rejects javascript:, other hosts and malformed links', () => {
    for (const h of ['javascript:alert(1)', 'JaVaScript:alert(1)', 'data:text/html,x', '//evil.com', 'https://evil.com', 'http://github.com/x', 'https://github.com.evil.com/x', 'https://user@github.com/x', '#/unknown', '#/thread/', '#/thread/a/b', '#/metrics evil', '', ' #/metrics', '/metrics', '#\\evil']) {
      expect(isSafeAppHref(h), h).toBe(false);
    }
  });
});

describe('APP_HELP', () => {
  it('has text for every topic', () => {
    for (const t of APP_HELP_TOPICS) expect(APP_HELP[t].text.length).toBeGreaterThan(20);
  });
});

describe('dashboards help', () => {
  it('documents saving, sharing and the limits', () => {
    expect(APP_HELP_TOPICS).toContain('dashboards');
    expect(APP_HELP.dashboards.text).toMatch(/Save to Metrics/);
    expect(APP_HELP.dashboards.text).toMatch(/only admins can publish/i);
    expect(APP_HELP.dashboards.text).toMatch(/20 dashboards.*12 widgets/);
  });
});
