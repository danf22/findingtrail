# GitHub sync

Connecting the GitHub App, storing secrets, deploying the sync Lambda and operating it.

The admin connects the app to GitHub through a read-only GitHub App, then chooses in the **Admin** screen which repositories to track. Nothing is read from a repository until it is included. Demo data keeps working: the seeded repos are marked `source='demo'`, are shown by default, and are hidden with the **Show demo data** switch once real data exists.

Architecture: the SPA calls the `github-sync` Lambda (`functions/github-sync`, deployed with SAM, Function URL) with the signed-in user's token. The Lambda checks `whoami().is_admin`, then talks to GitHub as the App and writes to the backend as `service_role`. GitHub webhooks hit the same URL at `/webhook` and are authenticated only by the `X-Hub-Signature-256` HMAC. A scheduled run (`rate(6 hours)`) reconciles included repos. Amplify has no documented way to give a backend secret to a SAM Lambda, so the three App secrets live in SSM Parameter Store as SecureString parameters (standard tier, no fixed monthly cost; do not use Secrets Manager). `aws amplifygen3 var set --secret` does not apply to them.

## 1. Create the GitHub App
In GitHub, go to Settings > Developer settings > GitHub Apps > New GitHub App (use the organization's settings if the repos belong to an organization):

- GitHub App name: for example `FindingTrail <your-org>` (an existing app may keep its old name and slug). The URL slug (`github.com/apps/<slug>`) becomes `GithubAppSlug` below.
- Homepage URL: `https://findingtrail.app`
- Callback URL: leave empty. Expire user authorization tokens and Request user authorization: off.
- Setup URL: `https://findingtrail.app/` (the site root, not a `#/` route). Enable **Redirect on update**. The app detects `installation_id` in the query string on load and moves to `#/admin`.
- Webhook: Active. Webhook URL: the Lambda `FunctionUrl` followed by `webhook` (known after step 3; edit it then). Webhook secret: a long random string you generate and keep for step 2.
- Repository permissions (all Read-only): Pull requests, Issues, Metadata. Contents is not needed.
- Subscribe to events: Pull request, Pull request review comment, Pull request review thread, Issue comment. The `installation` and `installation_repositories` events are delivered to every App.
- Where can this GitHub App be installed: Only on this account.

After creating it, note the App ID and generate a private key (a `.pem` file downloads).

## 2. Store the secrets in SSM
You run these (they write to AWS). Use the region of the Lambda:

```bash
export AWS_REGION=us-east-1
PREFIX=/aikido-pr-insights/production/github
aws ssm put-parameter --type SecureString --name $PREFIX/app-id --value "<app id>"
aws ssm put-parameter --type SecureString --name $PREFIX/private-key --value file://key.pem
aws ssm put-parameter --type SecureString --name $PREFIX/webhook-secret --value "<webhook secret>"
```
Delete `key.pem` locally afterwards. Add `--overwrite` to rotate a value.

## 3. Deploy order

```bash
aws amplifygen3 deploy --env production                 # backend and migrations (includes the AI migration)
aws amplifygen3 backend info --env production           # BackendUrl, PublishableKey, BranchArn
npm run build:function                                  # bundles functions/github-sync/dist/index.mjs
sam deploy --template-file functions/template.yaml --stack-name aikido-github-sync --capabilities CAPABILITY_IAM \
  --parameter-overrides BackendUrl=<url> PublishableKey=<key> BranchArn=<arn> GithubAppSlug=findingtrail
aws amplifygen3 var set VITE_GITHUB_SYNC_URL <FunctionUrl> --env production   # FunctionUrl is a stack output
aws amplifygen3 deploy --env production                 # rebuild the SPA so it knows the Function URL
```
The chat assistant adds `ChatFunction` to the same stack and needs `VITE_CHAT_URL` (see [Chat assistant](chat-assistant.md#chat-assistant)). Order for the AI analysis: deploy the backend first so the migration is applied, then `npm run build:function`, then `sam deploy` reusing the existing parameter values (pass the same `--parameter-overrides`; `AnalysisScheduleExpression` has a default), then enable model access in the Bedrock console and press **Test model** in Admin.
Then set the GitHub App webhook URL to `<FunctionUrl>webhook`. Pass `AppOrigin=https://findingtrail.amplify.app` and `CustomOrigin=https://findingtrail.app` (the defaults) so the Function URL CORS allows the SPA. These commands were run for production. If the backend was paused (free plan, 7 days idle), resume it with `aws amplifygen3 backend resume` before using Admin.

## Slack notifications after a sync
At the end of each scheduled reconcile and each `/sync/backfill`, the Lambda can post Slack messages for new or stalled findings. It is skipped when no webhook is stored, when the switch is off, or when less than 20 seconds remain. A Slack failure never changes the sync reply. Webhook events from GitHub do not send messages. See [Slack notifications](slack-notifications.md).

## Abuse limits on the Function URLs
Both Function URLs are `AuthType: NONE`, so anyone can send requests. A webhook with a bad signature is answered 401 and only logged (`webhook_rejected`); it writes nothing to the database. `functions/template.yaml` adds CloudWatch alarms per function (5-minute window): an invocation spike (`SyncInvocationAlarmThreshold`, default 500, and `ChatInvocationAlarmThreshold`, default 200), any throttle, and 5 or more errors. Set `AlarmTopicArn` to an SNS topic to be notified of throttles and errors; the invocation spike alarms only change state in the console and do not notify. Without a topic, no alarm notifies.
`SyncReservedConcurrency` and `ChatReservedConcurrency` set reserved concurrency (empty by default, meaning none; a value must be 1 to 9999, because 0 would throttle the function entirely). Lambda requires the account to keep at least 10 unreserved executions, so the account quota must exceed 10 plus the sum of the reserved values (Service Quotas, Lambda, "Concurrent executions"). Production runs with `SyncReservedConcurrency=20` and `ChatReservedConcurrency=50` on an account quota of 1,000.

## 4. Use it
Admin opens with the guides and a **Latest AI runs** card (status, time, model and outcome of the latest analysis and reply classification); every detailed panel below (GitHub connection, repository table, sync, scanner tools, AI analysis and assistant settings) sits under **Advanced options**, closed by default and remembered per browser. First-time setup can follow the **Set up your repositories** guide at the top of Admin (connect, choose repositories, import history, classify replies, generate analysis). **Add repositories** opens a guided flow to track more repositories later, from the installation or any public repository (several at once, by name or URL), and imports only the new ones; its last step, **Classify and analyze**, classifies the new replies and generates a fresh analysis. The setup guide reopens its Classify replies step while replies are unclassified (replies the guardrail refused do not count) and asks for a new analysis after a classification. The manual steps: sign in as an admin, open **Admin**, press **Connect GitHub**, install the App on the account and return to the app. Press **Sync repository list**, tick the repositories to track, then **Run backfill**. Repos the App can no longer see show "No access" and cannot be included. A public repository that GitHub answers 404 for (deleted or made private) is marked "No longer public" on its next sync (`access_state='not_public'`): it is no longer synced, its stored data stays, and adding it again as a public repo once it is public turns sync back on. Under Settings, the **Scanner tools** table lets you enable or disable each tool (Aikido, Snyk, Wiz Code, SonarQube Cloud, Dependabot) and edit its bot login pattern (a regular expression). Dependabot is off by default. Parser rules stay per tool in the stored config (`app_config.tools`) and are not edited in the UI. Without `VITE_GITHUB_SYNC_URL` the Connect button is disabled and the rest of the app, including demo data, is unaffected. Under **AI analysis** (admin only) you choose the model and max tokens, test it, classify replies, generate insights and toggle the scheduled analysis. **Import history** and **Run backfill** repeat passes automatically (up to 8 per click) and stop when every repository is done or a pass moves no repository. A large repository can still pause after that: the guide then says how many repositories are still reading and how far each got ("read up to <date>"), and you press the button again. GitLab merge requests without notes are skipped using GitLab's note counter, see [gitlab.md](gitlab.md#verification-status).

## Multi-tool migration and production backfill
`migrations/20260104000000_multi_tool.sql` adds `threads.tool` (`not null default 'aikido'`) and `app_config.tools` (jsonb; null means the code defaults, and the legacy `bot_pattern` and `parser_rules` still feed the Aikido tool). The column default already tags every existing production row as `aikido`, so no data migration is needed. To re-derive threads for other tools from comments already stored, run a backfill from the Admin screen.

## AWS Continuum discovery
Continuum fix PRs carry no comments, so no comment feed lists them. Each run, for every repository, the sync also reads `GET /repos/{repo}/pulls?state=all&sort=updated&direction=desc` (100 per page) until it reaches the repository cursor, and keeps the PRs opened by the Continuum bot. This is one extra list call per repository per run. A first sync reads at most 1000 PRs per repository (10 pages). A merged PR costs one extra `GET /pulls/{n}` when the list does not say who merged it. If discovery fails, the run logs `continuum_discovery_failed` and the rest of the sync continues. The Continuum tool is enabled by default. The webhook also handles `pull_request` events; a review without comments is seen at the next reconcile.

## Re-parse stored threads
After a parser change, recompute `finding_type` and `severity` of stored SonarQube, Snyk, Wiz, Dependabot and AWS Continuum threads with a direct invocation (IAM only; the Function URL does not expose it). SonarQube, Snyk, Wiz and Continuum are parsed from the stored comments (for Continuum, the stored PR description); Dependabot reads each PR from GitHub. A run near the Lambda deadline answers `partial` with a `next` cursor; pass it back until `next` is null:

```bash
FN=$(aws cloudformation describe-stacks --stack-name aikido-github-sync --query "Stacks[0].Outputs[?OutputKey=='FunctionName'].OutputValue" --output text)
aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out --cli-read-timeout 0 \
  --payload '{"source":"findingtrail.admin","task":"reparse","input":{}}' /tmp/reparse.json && cat /tmp/reparse.json
# then: "input":{"next":{"tool":"dependabot","offset":200}} with the cursor from the answer
```
`input.tools` limits the run, for example `["dependabot"]`.
## Re-role stored comments
The role of a comment (`dev`, `aikido` for scanners, `other_bot`) is set when the comment is stored. After the rules change, the stored comments keep their old role until the `rerole` task runs. Run it:
- after an admin changes **Accounts that are not developers** (the button above; a changed list no longer re-reads GitLab) or **GitLab scanner accounts** (that list re-reads GitLab history, see [gitlab.md](gitlab.md#after-adding-an-account)), and
- after deploying new GitLab bot patterns (`project_<id>_bot...`, `group_<id>_bot...`, `service_account_...`).
Admins can run it from the browser: **Apply to stored comments** on the **Accounts that are not developers** card calls `POST /rerole` (admin only; auditors get 403), which repeats the task up to 10 times per click. It can also be invoked directly (IAM), like `reparse`. A run near the Lambda deadline answers `partial` with a `next` cursor; pass it back until `status` is `ok`:
```bash
FN=$(aws cloudformation describe-stacks --stack-name aikido-github-sync --query "Stacks[0].Outputs[?OutputKey=='FunctionName'].OutputValue" --output text)
aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out --cli-read-timeout 0 \
  --payload '{"source":"findingtrail.admin","task":"rerole","input":{}}' /tmp/rerole.json && cat /tmp/rerole.json
# while "status" is "partial": "input":{"next":<the next value from the answer>}
```
The answer is `{"status":"ok"|"partial","checked":N,"changed":N,"removed":N,"next":...}`. A bad `next` returns `400 invalid_request`. Three phases, each paged by key so a resumed run is stable:
1. `comments`: recomputes the role from the author. Scanner roles stay. A `dev` comment by a reserved GitLab name or a listed login becomes `other_bot`. A GitHub `other_bot` comment whose login does not end in `[bot]` and is no longer listed goes back to `dev`.
2. `threads`: recomputes `first_dev_reply_at` from the non-deleted `dev` comments (null when none) and moves `resolved_by_kind` from `person` to `aikido` for a resolver that is a bot or listed.
3. `classifications`: deletes AI labels (`source = 'ai'`) of threads left without a developer reply. Labels an admin corrected (`source = 'admin'`) are never touched.
It is idempotent: a second run reports `changed: 0` and `removed: 0`. After it, run **Classify replies** and then **Generate analysis** from the Admin guide so labels and Insights follow the new roles. Classify now repeats its passes until nothing is left or a pass makes no progress, and reports how many replies were skipped on purpose (the guardrail refused them); skipped threads are tried last on the next run.
Limits:
- GitLab `other_bot` comments are not demoted by the task (the bot flag is not stored); a removed list entry on GitLab needs a re-read, which is a manual cursor reset by the operator (see [gitlab.md](gitlab.md#bots-and-machine-users-that-are-not-scanners)); the cursor no longer resets when this list changes.
- `resolved_by_kind` is only promoted from `person` to `aikido`, never back, because the author type of a stored resolver is unknown.
- Machine users on GitHub that are not flagged `Bot` and do not end in `[bot]` are only recognised after an admin lists them.
- The task changes who counts as a developer. It does not change classification quality, and the guardrail still blocks some text.
