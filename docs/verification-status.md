# Verification status

What was checked, where. The README summarizes it.

Verified in production (https://findingtrail.app, also served at https://findingtrail.amplify.app):

- Deployments from `main`, all migrations applied, `/health` 200, demo seed loaded.
- Sign-in with mandatory TOTP in a browser and the admin role.
- Self sign-up: on the local stack, @gmail.com, a look-alike `@amazon.com.evil.io` and an unverified @amazon.com account read no rows; after its emailed link was opened, the @amazon.com account read data as an auditor. In production, a non-Amazon sign-up got `can_read: false`, no threads, and 403 from the chat Lambda. A full sign-up with a real @amazon.com mailbox in production is not verified yet.
- GitHub App install and webhook (`ping` delivered and accepted with a valid signature), repository list, public repositories outside the installation, backfill of real repositories (Aikido, Wiz, Snyk, SonarQube Cloud comments).
- Amazon Bedrock with Amazon Ergo 1.0: model access enabled, IAM simulated for the Lambda role, a successful insights run (11,286 input and 12,507 output tokens, 30 s) and a reply classification run (150 threads, 54 s). Measured cost: about $0.05 per insights run and $0.11 per 150 classified threads.

- Bedrock guardrails are covered by mocked-request tests and template tests only. The live test is pending (see [Guardrails](bedrock-ai.md#what-is-not-verified)).
- Cost of false positives, the executive report and its PDF (checked with a generated A4 PDF), the dashboard editor and the dashboard builder on Metrics: unit and UI tests, and screenshots of the demo build; the migrations for cost and GitLab are applied in production.
- Sign-in and the assistant on the custom domain https://findingtrail.app, and the app rendering in Safari, checked by the owner.
- GitLab: the connect, project and sync routes are deployed and answer in production, and the sync is covered by tests built on GitLab's documented API shapes. The owner then connected a live GitLab project in production and its sync runs without errors. In production, after an admin listed two Snyk accounts as GitLab scanner accounts (`snyk`, and the project service account `service_account_project_2090…` that posts Merge Risk comments), the public project gitlab.com/ternandsparrow/paratoo-fdcp holds 401 Snyk threads: 307 `scan_passed`/`info`, 88 `upgrade_risk`/`info`, 3 `dependencies`/`critical` and 3 `dependencies`/`medium`. The public project gitlab.com/snyk-fixtures/scm-ingress-blackbox-testing holds 1 `scan_error`/`info` thread (14 comments). So 6 real findings with a severity were read from GitLab, all Snyk dependency findings in one public project; the other 396 threads are non-findings. The scanner-accounts list for scanners that comment as a normal GitLab user is covered by unit and UI tests, and the Snyk parser was run on real public comments from two public GitLab projects (read-only, no token; table in [GitLab real comment check](#gitlab-real-comment-check)): `Snyk checks have passed` gives `scan_passed`/`info`, the Merge Risk badge gives `upgrade_risk`/`info`, and `Snyk checks are incomplete` gives `scan_error`/`info` (all 13 real comments list 0 issues in every engine row, so the branch for an incomplete scan that lists issues is covered by synthetic tests only; the real comments were re-parsed in memory after the change). The sync fix for large projects (cursor saved every 5 merge requests, waits and timeouts bound to the time budget, retries and waits reported in the result and in `sync_runs.progress`) is deployed and verified on a real large project: gitlab.com/ternandsparrow/paratoo-fdcp, a public project with hundreds of merge requests, went from 9 runs without moving its cursor to completing (`sync_state` done) in 34 scheduled runs of one invocation each (31 resumable `time_budget` stops and 3 `ok`), with the cursor advancing and no errors. Large-project changes after that (merge requests with zero notes skipped through `user_notes_count`, `skippedEmpty` in `sync_runs.progress`, automatic passes and visible progress in the setup guide, the admin `/rerole` route, and the cursor reset limited to scanner list changes) are covered by tests and not yet deployed or measured; no speedup is claimed, and the measurement plan is in [gitlab.md](gitlab.md#verification-status). Remaining limits: projects are still processed one after another in one invocation, a very large project still needs several passes, and a single merge request with an enormous number of notes can still exceed one run. Aikido and the other non-Snyk scanners are not verified on GitLab, and GitLab webhooks are not built.

- Slack notifications, checked by the owner on 2026-12-15: an admin pasted a Slack Incoming Webhook URL in Admin and the test message arrived in a channel. Later the scheduled sync sent a real alert for a critical SAST finding from SonarQube Cloud on a public repository: bold title `CRITICAL finding in <repo> #<PR>`, the fields Scanner, Repository, Pull request, Severity, Type and Rule (`New finding`), and an `Open in FindingTrail` button that links to the thread. A read-only query of `public.slack_notifications_sent` grouped by rule and outcome returned one row: `new_finding`, `sent`, 1. See [Slack notifications](slack-notifications.md).
- AWS Continuum, checked on 2026-12-14 against public repositories with read-only `gh` calls: 48 fix PRs in rohan-harness/user-service (1), rohan-harness/doc-ingest-service (8) and StockPilotProject/StockPilotBackend (39), all open and none merged. The parser read the severity of 11 of them correctly: Critical 6, High 2, Medium 1, Low 2. Not verified: a merged Continuum PR, so acceptance rate and time to merge have no real data; and the production sync of these repositories, which is not enabled.
Not verified: the Slack rules merged while open and no reply after N hours (no row for them in `slack_notifications_sent` yet), a Slack 429 answer and the message cap in production, GitLab scanners other than Snyk (Aikido, SonarQube Cloud, Wiz, Continuum, Dependabot), the weekly scheduled analysis (off by default), `verifyBackupCode` against the real backend, lockout and rate-limit messages, 360 px layouts on a phone, and `db lint` on the deployed database.

## GitLab real comment check
Read-only anonymous run against public GitLab projects with `curl` and no token. Comments came from each merge request page's `discussions.json` (the anonymous REST notes endpoint answers 401), then went through `parseToolComment('snyk', body)`. Raw bodies are not stored in this repository. Not an end-to-end sync: nothing was written to FindingTrail.

| Project | Merge requests read | Author | Comment kind | Parsed type / severity | Comments |
|---|---|---|---|---|---|
| snyk-fixtures/scm-ingress-blackbox-testing | !2 | `snyk` | conversation, "checks have passed" | `scan_passed` / `info` | 1 |
| snyk-fixtures/scm-ingress-blackbox-testing | !2 | `snyk` | conversation, "checks are incomplete" | `scan_error` / `info` (non-finding) | 13 |
| ternandsparrow/paratoo-fdcp | the 11 newest (!1915 to !1925) | project service account | conversation, Merge Risk badge | `upgrade_risk` / `info` | 5 |
| snyk/goof | !164 only | none | none | none | 0 |

No inline (diff) Snyk comments were found. Only MR !164 of snyk/goof was read, and it had no Snyk comment, so the single "checks have passed" comment mentioned for that project was not located. Author flags seen: `snyk` has `bot: false`, the service account has `bot: true`. Run date: 2026-12-14.

Production result, read-only query of `threads` and `sync_runs` on 2026-12-15, after two Snyk accounts were listed as GitLab scanner accounts:

| Project | Threads (tool snyk) | Notes |
|---|---|---|
| ternandsparrow/paratoo-fdcp | 401: 307 `scan_passed`/`info`, 88 `upgrade_risk`/`info`, 3 `dependencies`/`critical`, 3 `dependencies`/`medium` | 6 real findings with a severity. 34 sync runs since 03:00 UTC (31 resumable `time_budget` stops, 3 `ok`), `sync_state` done |
| snyk-fixtures/scm-ingress-blackbox-testing | 1: `scan_error`/`info` | 14 comments, a non-finding |

Listed accounts: `snyk` and the project service account `service_account_project_2090…`.
## Author roles and the re-role
Implemented and covered by unit and UI tests: the `other_bot` role for GitLab reserved names (`project_<id>_bot...`, `group_<id>_bot...`, `service_account_...`) and for logins in **Accounts that are not developers**, the `non_developer_accounts` migration, the `rerole` task and its idempotence, and the setup guide changes.
Earlier numbers counted some bots as developers: comments by GitLab project and group access-token bots, and by GitHub machine users that are not flagged `Bot`, were stored as `dev`. Reply counts, "with developer reply" and the Developers list shown before the re-role include them, and they change after it.
Not verified yet (pending steps, in order):
1. Apply the migration and deploy the function.
2. List the GitHub machine users in Admin → Advanced options → Accounts that are not developers.
3. Press **Apply to stored comments** on the Accounts that are not developers card (or invoke `rerole` until `status` is `ok`, [how](github-sync.md#re-role-stored-comments)). Only a changed scanner list triggers a GitLab re-read; removing an account from the non-developer list on GitLab needs a manual cursor reset (see [gitlab.md](gitlab.md#bots-and-machine-users-that-are-not-scanners)).
4. Run Classify replies until nothing is left, then Generate analysis.
5. Check: no `dev` comments by reserved GitLab names, `first_dev_reply_at` null for threads without `dev` comments, no bots in the Developers screen, and a second `rerole` run reporting `changed: 0`.
No new percentages are published here. They will be added after step 5, from the re-roled data. Limits: machine users on GitHub must be listed by an admin, the guardrail still blocks some text, and classification quality is unchanged.
