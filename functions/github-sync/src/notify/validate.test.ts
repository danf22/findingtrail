import { describe, expect, it } from 'vitest';
import { parseSlackWebhookUrl } from './validate';
const OK = 'https://hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX';
describe('parseSlackWebhookUrl', () => {
  it('accepts a services URL', () => expect(parseSlackWebhookUrl(OK)).toBe(OK));
  it.each([
    ['http', OK.replace('https', 'http')],
    ['other host', 'https://example.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['lookalike host', 'https://hooks.slack.com.evil.io/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['host in path', 'https://evil.io/hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['userinfo', 'https://user:pw@hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['userinfo host trick', 'https://hooks.slack.com@evil.io/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['port', 'https://hooks.slack.com:8443/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['query', `${OK}?x=1`],
    ['fragment', `${OK}#x`],
    ['trailing slash', `${OK}/`],
    ['encoded path', 'https://hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXX%58XXXXXXXX'],
    ['backslash', 'https://hooks.slack.com\\services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['whitespace', ` ${OK}`],
    ['short token', 'https://hooks.slack.com' + '/services/T00000000/B00000000/short'],
    ['wrong prefix', 'https://hooks.slack.com/workflows/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'],
    ['empty', ''],
  ])('rejects %s', (_n, v) => expect(parseSlackWebhookUrl(v)).toBeNull());
  it.each([undefined, null, 5, {}, ['x']])('rejects non-string %j', (v) => expect(parseSlackWebhookUrl(v)).toBeNull());
});
