# Slack notifications
FindingTrail can post a message to one Slack channel when a finding needs attention. It is off by default and optional. It is not real time: messages are sent after each scheduled sync (every 6 hours) and after a manual backfill. Webhook calls from GitHub never send messages.

## Set up
1. In Slack, create an app, turn on **Incoming Webhooks**, add a webhook to the channel you want, and copy the URL. It looks like `https://hooks.slack.com/services/T.../B.../...`.
2. In FindingTrail, open **Admin > Advanced options > Slack notifications**, paste the URL and press **Connect**. The URL is stored in AWS SSM Parameter Store (SecureString). It is never shown again; Admin shows only the last 4 characters of the token.
3. Press **Send test message**. One fixed message is posted, with no finding data.
4. Turn on **Send Slack notifications**, choose the rules and press **Save**. The switch stays disabled until a webhook is connected.

Only admins can connect, test, disconnect or change settings. Auditors can see the status.

## Rules
| Rule | Fires when | Default |
| --- | --- | --- |
| New finding | A thread created after notifications were turned on is open and has severity critical, or high and critical (setting **Minimum severity**, default high) | on |
| Merged with open finding | An open critical or high thread belongs to a pull request that was merged after notifications were turned on | on |
| No reply | An open critical thread created after notifications were turned on has no developer reply after N hours (1 to 720, default 48) | on |

Rules ignore threads that are resolved, that have no finding type, or whose type is not a finding (for example a scanner summary). Pull requests from AWS Continuum and Dependabot follow the same rules.

A thread that matches several rules in one run gets one message that lists the rules. Critical threads go first, then the oldest.

## When notifications start counting (`enabled_at`)
Turning the switch on records the time. The new finding and no reply rules only consider threads created at or after that time, so importing history or backfilling old repositories does not flood the channel. The merged rule only considers merges at or after that time. Turning the switch off and on again resets the time. Disconnecting Slack also turns the switch off.

## Dedupe and cap
- Each thread is notified once per rule. The sent rows are kept in a service-only table, `slack_notifications_sent`; a row is written only after Slack answers with success. If that write fails twice, the message is sent again at the next run, so delivery is at least once.
- At most 10 messages are sent per run. If more threads match, one summary message is sent and the rest are marked as summarized, so they are not sent in later runs. If the summary fails, they are retried at the next run.
- Messages are spaced about 1 second apart. On a 429 answer, the sender waits for `Retry-After` once, only if it is 10 seconds or less. Otherwise the run stops and the unsent threads are retried at the next run.
- Any other Slack error or a network error stops the run. The sync itself is never affected and logs only `slack_failed` with a status code.

## What a message contains
Scanner, repository, pull request number, severity, finding type, the rule, and a link to the thread in FindingTrail. It never contains comment text, the pull request title or description. The link uses the `APP_URL` environment variable (the custom origin if set, otherwise the Amplify origin); without a valid https `APP_URL`, messages are sent without a link.

## Security notes
- The URL is accepted only if it is `https://hooks.slack.com/services/T.../B.../<token>` with no port, user info, query or fragment. It is checked again before every send.
- Requests use a 5-second timeout and do not follow redirects.
- The Lambda role can read and write one SSM parameter, `<prefix>/slack-webhook`, and delete only that parameter.
- `app_config` columns for the settings are the only ones admins can update. `slack_enabled_at` and `slack_connected_at` are written by the Lambda and a trigger only. A database check prevents the switch from being on without a connected webhook.
- The URL, the token and Slack's answer text are never returned by the API or written to logs.

## Limits
- One webhook and one channel per deployment. No routing per user, team or repository.
- Not real time: at most one check every 6 hours, plus manual backfills.
- Slack only. No email or Microsoft Teams.
- Resolved findings and findings from before you turned notifications on are not announced.
## Verification
Checked in production by the owner on 2026-12-15: the test message, then a real `New finding` alert for a critical SonarQube Cloud finding sent by the scheduled sync. The merged-while-open and no-reply rules and a Slack 429 answer have not been observed in production; see [Verification status](verification-status.md).
