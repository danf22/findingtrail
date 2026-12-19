<p align="center">
  <img src="docs/brand/findingtrail-logo.png" alt="FindingTrail logo" width="96">
</p>

<h1 align="center">FindingTrail</h1>

<p align="center"><strong>One place to see what security scanners found on your pull requests, what developers answered, and what the noise costs.</strong></p>

<p align="center">
  <a href="https://findingtrail.app">Live app</a> ·
  <a href="docs/demo-script.md">2 to 3 minute demo</a> ·
  <a href="#judge-access">Judge access</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#security">Security</a>
</p>

<p align="center">Built with AWS Amplify Gen 3 · Amazon Bedrock with a guardrail · GitHub and GitLab · AWS "Amplify Your Ideas" hackathon, category <code>#commercial-potential</code></p>

FindingTrail is a web app that collects the comments security scanner bots leave on GitHub pull requests and GitLab merge requests (gitlab.com or self-managed), groups them into threads with the developers' replies, classifies them by tool, finding type and severity, and shows resolution and response metrics. It can also post optional Slack alerts for critical findings (see [Slack notifications](docs/slack-notifications.md)). The UI is in English. Built in Kiro with the AWS Agent Toolkit Amplify skill: see [docs/agent-toolkit.md](docs/agent-toolkit.md). The app is also served at https://findingtrail.amplify.app.

![Thread explorer with summary cards, severity, tool and source filters and finding cards](docs/screenshots/explorer.png)

**Contents:** [The problem](#the-problem) · [What FindingTrail does](#what-findingtrail-does) · [Judge access](#judge-access) · [Screenshots](#screenshots) · [Supported tools](#supported-tools) · [Architecture](#architecture) · [How we measure false positives and resolution time](#how-we-measure-false-positives-and-resolution-time) · [Where FindingTrail fits](#where-findingtrail-fits) · [Business model](#business-model) · [Security](#security) · [Run it yourself](#run-it-yourself) · [Verification status](#verification-status) · [Roadmap](#roadmap) · [More documentation](#more-documentation)

## The problem

Teams that run several security scanners get findings in several places. Each scanner console shows only its own findings, so nobody sees what developers did about them, which scanner is noisy, or how much time false positives take.

The people who feel this are AppSec leads and engineering managers at small and mid-size software teams that run two or more of Aikido, Snyk, Wiz Code, SonarQube Cloud, Dependabot and AWS Continuum, on GitHub, GitLab or both.

The record of what happened to a finding is in the pull request: the scanner comment, the developer's reply ("false positive", "fixed", "we accept the risk"), and whether the thread was resolved. FindingTrail reads that record.

## What FindingTrail does

- **One thread per finding, across tools and code hosts.** Aikido, Wiz Code, Snyk, SonarQube Cloud and Dependabot comments, and AWS Continuum fix pull requests, on GitHub and GitLab, with the developers' replies ([Supported tools](#supported-tools), [GitLab](docs/gitlab.md)). For Continuum it tracks whether each fix pull request is merged, closed or left open.
- **Thread explorer.** Filter by source, repo, dates, tool, type, severity, resolved or not, reply, PR author, PR state and reply label; open the conversation in order.
- **Metrics that drill down.** Reply and resolution rates, median time to first reply and to resolution, open backlog, merged PRs with open findings. Every number opens the threads behind it.
- **AI reply labels.** Amazon Bedrock labels each developer reply (`false_positive`, `fixed`, `risk_accepted`, `question`, `other`); admins can correct it ([Bedrock AI analysis](docs/bedrock-ai.md)).
- **Cost of false positives.** An estimate per scanner from false positives, minutes and an hourly rate ([how it is measured](#how-we-measure-false-positives-and-resolution-time)).
- **Scanner comparison.** Per-scanner insights with response, resolution and noise, so a team can decide which tools to keep paying for.
- **Executive report and CSV.** A one-page PDF built in the browser, and a CSV export of the active filters with an audit row.
- **Assistant.** A chat panel that answers questions about the findings and links into the app ([Chat assistant](docs/chat-assistant.md)).
- **Dashboards.** Build your own with a visual editor, or describe one to the Dashboard builder ([Dashboards](docs/dashboards.md)).
- **Slack notifications.** Optional, off by default: a message to one Slack channel for new critical or high findings, merged pull requests with open findings and critical findings without a reply. Sent after each scheduled sync, not in real time ([Slack notifications](docs/slack-notifications.md)).
- **Access control.** Email and password with mandatory TOTP; roles `admin`, `auditor` (read-only admin) and `viewer`.
- **Demo mode.** The whole app runs in the browser on synthetic data, with no sign-in and no model calls.

The full list is in [docs/features.md](docs/features.md).

**Try it:** open https://findingtrail.app and choose **Explore the live demo** (no account), or follow the [demo script](docs/demo-script.md). Judges can also [create an account](#judge-access) to use the assistant and the Dashboard builder live.

![Insights with the cost of false positives, a per-tool table and the AI report](docs/screenshots/insights.png)

## Judge access
Judges create their own account with an @amazon.com email:
1. Open https://findingtrail.app and choose **Create an account with your @amazon.com email** (or **Sign in**, then the same link).
2. Enter a name, your @amazon.com address and a password of at least 12 characters.
3. Open the confirmation link that arrives by email (check the spam folder). It signs you in.
4. Set up an authenticator app (TOTP) and save the backup codes: two-step verification is required for every account.

Until the address is confirmed, the account sees a "Check your inbox" screen and no data. The backend sends at most 100 auth emails per day from a shared no-reply address; **Send the link again** is enabled after 60 seconds.

A verified @amazon.com account is a read-only admin (`auditor`). It can browse threads, metrics, Insights and Developers, export CSV, and open the Admin screen to see the GitHub connection and installations, repositories (access, last sync, included state), sync state, scanner tools and patterns, the demo data setting, AI model, max tokens, schedule and run history, the guardrail id and version, and the assistant quota and usage. The Admin screen shows a "Read-only access" banner and has no action buttons: no include toggles, Remove, add public repository, Connect GitHub, sync, backfill, saves, Test model, Classify replies or Generate analysis, and no label corrections or quota changes. The database and the Lambda enforce it too: `is_admin()` is unchanged, so every write policy and admin RPC still refuses the account, and the Lambda answers 403 to every POST route for it. Every account, judges and admins included, must use TOTP. The rules are in `private.can_read()`, `private.is_auditor()` and `public.whoami()` (migration `20260114000000_amazon_signup.sql`); the client gate is in `src/auth/authClient.ts` and the policy note in `src/config/auth.ts`.

Without an @amazon.com address, the **Live demo** button on the product page opens the whole app on synthetic data in the browser, with no account.

## Screenshots

<details>
<summary>Gallery (11 screens)</summary>

All screenshots use the built-in demo data (synthetic repositories and developers).

| | |
| --- | --- |
| ![Public product page with the hero, live demo and sign-in buttons](docs/screenshots/landing.png) | ![Thread explorer with summary cards, severity, tool and source filters and finding cards](docs/screenshots/explorer.png) |
| **Product page.** The public landing page with the live demo. | **Thread explorer.** Every finding with its severity, tool, type, code host and reply state. |
| ![Thread detail: the scanner comment, developer replies and the AI reply label](docs/screenshots/thread.png) | ![Metrics overview with KPI cards and breakdowns by tool, type, severity and repository](docs/screenshots/metrics.png) |
| **Thread detail.** The conversation in order, with the AI label of the reply. | **Metrics.** Reply and resolution rates and breakdowns; every number drills down. |
| ![Customized dashboard with colored KPI sparklines, a donut, a pie chart and a column trend](docs/screenshots/dashboard.png) | ![Dashboard edit mode: widget editor with style, color, size and filters and a live preview](docs/screenshots/dashboard-edit.png) |
| **Custom dashboard.** Colors, sparklines, donut, pie and column charts. | **Dashboard editor.** Style, color, size and filters, with a live preview. |
| ![Insights with the cost of false positives, a per-tool table and the AI report](docs/screenshots/insights.png) | ![Assistant panel answering which critical findings were merged while still open, with links](docs/screenshots/chat.png) |
| **Insights.** Time lost to false positives, and Amazon Bedrock rates each scanner. | **Assistant.** Answers questions about the findings with links into the app. |
| ![Executive report with KPI cards, the AI summary and a scanner scorecard, ready to save as PDF](docs/screenshots/report.png) | ![Dashboard builder on Metrics previewing a generated dashboard with Save to Metrics](docs/screenshots/builder.png) |
| **Executive report.** A one-page summary to save as PDF. | **Dashboard builder.** Describe a dashboard and the assistant builds it. |

![Thread explorer in the dark theme](docs/screenshots/explorer-dark.png)

**Dark theme.** Every screen also comes in a dark theme.

</details>

## Supported tools

| Tool | Status | What is parsed |
| --- | --- | --- |
| Aikido | Verified | Inline findings (type, severity) and conversation comments |
| Wiz Code | Verified | Inline findings and the summary comment; bot logins are per tenant, so set the login pattern in Admin |
| Snyk | Verified | Summary comment with counts per engine; Merge Risk reviews are stored as upgrade risk, outside the finding metrics |
| SonarQube Cloud | Verified | Quality Gate summary only: type and severity from the failed conditions |
| Dependabot | Verified | The bumps listed in the PR description, matched against the GitHub Advisory Database. Off by default |
| AWS Continuum | Verified against public personal repositories, with outcomes (81 merged, 51 closed unmerged, 142 open) | One thread per Continuum fix pull request. The severity comes from the PR description (`## Risk assessment`, then `**Severity: High**`); type SAST. Resolved when the PR is merged. The outcomes come from eight personal test repositories and arrived in batches, so they show that acceptance is measurable, not how Continuum performs for teams, and time to merge is not reliable on this data |

"Verified" means checked against the public GitHub repositories tracked in production today. The repository list for each tool is in [docs/supported-tools.md](docs/supported-tools.md). The same parsers read GitLab merge request comments. Scanners that comment on GitLab as a normal user, such as the Snyk integration (user `snyk`), are not bots for GitLab: an admin lists their exact usernames under Admin → Advanced options → **GitLab scanner accounts** (see [docs/gitlab.md](docs/gitlab.md#scanners-that-comment-as-a-normal-user)). The parser was run on real public Snyk comments from GitLab. In production, after an admin listed two Snyk accounts as GitLab scanner accounts (`snyk`, and the project service account `service_account_project_2090…` that posts Merge Risk comments), the public project gitlab.com/ternandsparrow/paratoo-fdcp holds 401 Snyk threads: 307 `scan_passed`/`info`, 88 `upgrade_risk`/`info`, 3 `dependencies`/`critical` and 3 `dependencies`/`medium`. The public project gitlab.com/snyk-fixtures/scm-ingress-blackbox-testing holds 1 `scan_error`/`info` thread (14 comments). So 6 real findings with a severity were read from GitLab, all Snyk dependency findings in one public project; the other 396 threads are non-findings. The sync fix for large projects (cursor saved every 5 merge requests, waits and timeouts bound to the time budget, retries and waits reported in the result and in `sync_runs.progress`) is deployed and verified on a real large project: gitlab.com/ternandsparrow/paratoo-fdcp, a public project with hundreds of merge requests, went from 9 runs without moving its cursor to completing (`sync_state` done) in 34 scheduled runs of one invocation each (31 resumable `time_budget` stops and 3 `ok`), with the cursor advancing and no errors. Aikido on GitLab is not yet verified. Not verified on GitLab: scanners other than Snyk (Aikido, SonarQube Cloud, Wiz, Continuum and Dependabot have no verified GitLab sample), GitLab webhooks (not built; sync runs every 6 hours), and a single merge request with an enormous number of notes can still exceed one run. Later changes for large projects (merge requests without notes are skipped using GitLab's note counter, **Import history** repeats up to 8 passes per click and shows how far each paused repository got, a changed scanner list re-reads GitLab history while the non-developer list does not) are tested but not yet measured on production data; a very large project can still need several clicks.

Only the comment formats observed in those repositories are parsed. Summary comments from Snyk, SonarQube Cloud and Wiz carry counts, not individual findings.

How severity is derived when a comment has no severity label, and how tools are handled (tool filter, CSV column, threading, thread ids, `scan_passed`, Admin, stored values), are in [docs/supported-tools.md](docs/supported-tools.md#how-tools-are-handled).

## Architecture


![FindingTrail architecture on AWS: Amplify Gen 3 hosting on findingtrail.app and findingtrail.amplify.app, backend, two SAM Lambda functions reading GitHub and GitLab and sending Slack alerts through an Incoming Webhook, with CloudWatch logs and alarms, EventBridge Scheduler, SSM Parameter Store and Amazon Bedrock with a guardrail](docs/architecture/findingtrail-architecture.png)

The diagram is drawn with the official AWS architecture icons; edit [`docs/architecture/findingtrail-architecture.drawio`](docs/architecture/findingtrail-architecture.drawio) in draw.io and export it again to update the image.

- Frontend: React 19 + Vite + TypeScript single-page app on Amplify Hosting.
- Backend: the new AWS Amplify backend (`aws amplifygen3`): PostgreSQL 17, a PostgREST-style data API (`<url>/rest/<table>`) and Better Auth with the `twoFactor` plugin (`<url>/auth`). It is defined by `amplify.jsonc`, `migrations/*.sql` (tables, grants, row-level security) and `seed.sql`.
- Data access: `src/data` has a swappable `DataSource` (in-memory demo source or the PostgREST source). The app calls the backend with `@aws-amplifygen3/backend-client-js`; the URL and publishable key are inlined at build time from `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, which each deployment sets.
- Sync: the `GithubSyncFunction` Lambda (SAM) reads GitHub through the GitHub App (webhooks plus REST and GraphQL) and GitLab through its REST API with a `read_api` token, on demand and every 6 hours (EventBridge Scheduler). The GitHub App secrets and the GitLab token are SecureString parameters in SSM Parameter Store; the browser never sees them. The `ChatFunction` Lambda streams the assistant answers. Both call Amazon Bedrock through one guardrail.
- Pure domain logic: `packages/domain` (parser, threads, masking, filters, metrics, CSV) with no AWS dependencies and Vitest tests.
- Authorization: every table is read through RLS with `private.can_read()`, which allows two kinds of signed-in users: the rows of `public.members` (accounts an admin created) and a verified @amazon.com address (`auth.email()` ends in `@amazon.com` and the JWT's `email_verified` is true). Admins are the rows of `public.admins`; nothing is granted to `anon`. Sign-up is open (`disableSignUp: false`) because the platform has no setting that limits sign-up to a domain: the read gate enforces it (migration `20260114000000_amazon_signup.sql`). An account at another domain, or an unverified @amazon.com one, signs in but reads nothing, and the chat Lambda refuses it with 403 before calling a model.

### Known limitation: MFA is enforced in the client

Better Auth's two-factor is opt-in per user, and this environment found no setting that requires it. The backend also does not expose the two-factor flag to SQL (`permission denied for column twoFactorEnabled` on `auth."user"`) and the session JWT has no MFA claim. So MFA is enforced by the app: after sign-in the user must pass a TOTP or backup-code challenge, and a user without two-factor is blocked on an enrollment screen. The Data API alone does not stop a signed-in user whose two-factor is disabled; this was confirmed locally. Mitigations: admin-created accounts must enroll TOTP, and self sign-up reads data only after the @amazon.com address is verified. The setting lives in `src/config/auth.ts` (`MFA_POLICY`). The only exemption is an account an admin lists in `public.mfa_exempt_users`; `whoami` never reports an admin as exempt, and self sign-ups are not exempt (migration `20260116000000_mfa_for_signups.sql`).

## How we measure false positives and resolution time

This section describes what the code does today. Nothing here is a measurement of developer effort. The full rules, with file names, are in [docs/measurement.md](docs/measurement.md).

| Question | Answer today |
| --- | --- |
| What is a false positive? | A thread whose reply label is `false_positive`. Amazon Bedrock labels the masked developer replies (`false_positive`, `fixed`, `risk_accepted`, `question` or `other`) with a confidence, and an admin can overwrite a label. The AI never overwrites a correction. |
| What is a developer reply? | A comment by an author who is not a scanner and not a bot. Bots are GitHub `[bot]` logins, GitLab bot-flagged users, GitLab reserved names (`project_<id>_bot...`, `group_<id>_bot...`, `service_account_...`) and any login an admin lists under Admin → Advanced options → **Accounts that are not developers**. Earlier numbers counted some bots as developers; metrics change after the `rerole` task is run on stored comments (the **Apply to stored comments** button on that card, or [direct invocation](docs/github-sync.md#re-role-stored-comments)). New percentages are not published until verified. |
| What if nobody replied? | A thread with no developer reply is never a false positive in the numbers, even if the finding is wrong. A developer who fixes the code without replying is not counted either. |
| What is resolved? | Only inline review threads can be resolved. The state comes from the code host: GitHub `isResolved` and `resolvedBy` through GraphQL, GitLab `resolved` and `resolved_by`. Conversation threads, such as the single summary comments of Snyk or SonarQube Cloud, stay out of the resolution rate and the resolution time. |
| How is time to resolve measured? | `resolved_at` minus the creation time of the thread's first comment; the dashboard shows the median. GitHub does not say when a thread was resolved, so `resolved_at` is the time of the sync or webhook that first saw it resolved, and the time is equal to or later than the real one. Time to first reply is measured the same way, up to the first developer reply. |
| What is the cost of false positives? | `false positives × minutes per false positive ÷ 60 × hourly rate`, per scanner and in total. An admin sets the minutes (1 to 480, default 15), the hourly rate (0 to 2000, default 75) and the currency. These are estimates an admin enters, not measurements: nothing in GitHub or GitLab records how long anyone spent, and the app has no per-finding effort data. |

**Known limits.**

- Classification is based only on what developers wrote in the thread. The model can be wrong, especially on short replies; the confidence is stored, and admins correct individual threads. Classification quality is unchanged by the author rules.
- Machine users on GitHub must be listed by an admin (Accounts that are not developers) unless GitHub flags them as bots. The Bedrock guardrail still blocks some reply text; the Classify guide repeats its passes and reports those replies as skipped.
- The scanner side of the prompt is the first non-deleted scanner comment of the thread, cut to 600 characters. Later scanner comments in the thread are not read.
- One minutes value applies to every false positive: a trivial one and a day of investigation cost the same in the estimate.
- Several scanner comments about one underlying issue count as several findings; there is no deduplication across scanners.

**Other cost-benefit metrics.**

| Metric | Status | Where |
| --- | --- | --- |
| Reply rate, median time to first reply, resolution rate, median time to resolve | Built | `packages/domain/src/metrics/aggregate.ts` |
| Open backlog, oldest open critical and high findings, merged PRs with open findings | Built | `packages/domain/src/metrics/lists.ts` |
| False-positive rate and effectiveness rating per scanner (high, medium, low) from reply labels and merged versus closed PRs | Built | `packages/domain/src/ai/aggregates.ts`, `types.ts` |
| Open findings, reply and resolution times per developer | Built | `buildDevTracking` in `aggregates.ts` |
| Cost of false positives per scanner | Built, estimate | `metrics/cost.ts` |
| Tokens and latency of every Bedrock run, and a daily cap on assistant messages | Built, for this app's own AI use only | `ai_runs` and `chat_messages` tables |
| Scanner license cost against findings handled | Not built | needs the price of each license, which the app does not hold |
| Enterprise LLM license seats against active users (the mentor's example) | Not built | needs seat and usage data from the LLM vendor, which the app does not read |
| Cost of fixing a finding, or risk avoided | Not built | no effort or exploit data |

## Where FindingTrail fits

FindingTrail does one narrow thing: it reads the comments that scanners leave on pull and merge requests, and tracks what developers answered and how each finding ended. It is not a scanner and not a monitoring platform, so it sits next to the tools below. The facts about other products come from their public pages listed under the table; anything I could not confirm is marked unverified.

| Category | Example | Good at | Not covered that FindingTrail covers | Where FindingTrail is weaker |
| --- | --- | --- | --- | --- |
| Observability platform with security products | Datadog | Alerting on metrics and logs ([Monitors](https://docs.datadoghq.com/monitors/)). Its [Code Security](https://docs.datadoghq.com/security/code_security/) product scans code and libraries itself, comments on pull requests with suggested fixes, opens fix pull requests, syncs tickets with Jira, and sends notifications | Reading the findings of other scanners from PR comments and the developers' replies to them (unverified: I found no page saying Datadog does this); the cost of false positives; a scanner comparison | No scanning, no fix generation, no runtime context; Slack notifications only, after each sync, not real time |
| Console of one scanner | Aikido, Snyk | Full detail for its own findings, [fix pull requests and Slack or Teams alerts](https://help.aikido.dev/) in Aikido, [reports with time to resolve and SLA](https://docs.snyk.io/scan-fix-and-prevent/prevent/analytics/reports-tab/remediation-reports.md) in Snyk (Enterprise plans) | One view across several scanners and across GitHub and GitLab; the developer's reply and its label; a false-positive rate and cost per scanner side by side | Only reads comments, so it sees less than the scanner's own data; Slack only, after each sync; no fixes |
| ASPM and vulnerability management | [ASPM as described by Wiz](https://www.wiz.io/academy/application-security/application-security-posture-management-aspm), [Amazon Inspector](https://docs.aws.amazon.com/inspector/latest/user/what-is-inspector.html), [AWS Security Hub](https://docs.aws.amazon.com/securityhub/latest/userguide/what-is-securityhub.html) | Deduplicating findings, adding runtime, exposure and ownership context to rank them, policies and SLAs. Inspector scans EC2, ECR images and Lambda; Security Hub gathers findings from AWS services and partners | What developers said about a finding in the pull request, and a cost figure for the ones they rejected | No context on reachability or exposure, no cloud findings (AWS sources are on the [Roadmap](#roadmap)), no policy enforcement |
| Homegrown "metrics for PR security" scripts | Scripts over the GitHub API | Cheap, fitted to one team's question | Already-built parsers for six scanners, thread grouping, an AI label with admin override, a UI, an assistant and PDF/CSV | A script can be changed in an afternoon; FindingTrail has one deployment and one workspace |

Datadog pricing and Aikido's own false-positive triage features were not checked (the one Aikido page I tried returned 404), so this README makes no claim about them.

**Where it is different.** The unit is the finding's conversation: the scanner comment, the developer's reply, whether the thread was resolved, by whom and how long it took, across scanners and across GitHub and GitLab. On top of that sit three things I did not find described together in the pages above: a reply-based false-positive label with an admin override, a per-scanner cost of false positives, and an assistant (Bedrock) that answers questions over this data. It targets the people who decide which scanners to keep paying for.

**Where it is not a substitute.** It does not scan, has only optional Slack notifications (after each 6-hour sync, not real time; see [Slack notifications](docs/slack-notifications.md)), has one workspace per deployment (see [Roadmap](#roadmap)), and does not generate fixes. The AI classifies replies and summarizes; it does not write patches. AWS Continuum, the security service AWS announced for code vulnerabilities, is complementary: it finds and validates vulnerabilities and proposes the fix as a pull request that a person approves, and FindingTrail measures what happens to that pull request (merged, closed or left open) and compares it with the other scanners. The Continuum outcomes seen so far come from eight public personal repositories, so they show that this can be measured, not how Continuum performs for teams.
Sources (public pages read for this section): [Datadog Code Security docs](https://docs.datadoghq.com/security/code_security/), [Datadog Code Security product page](https://www.datadoghq.com/product/code-security/), [Datadog Monitors docs](https://docs.datadoghq.com/monitors/), [Aikido docs index](https://help.aikido.dev/), [Snyk remediation reports](https://docs.snyk.io/scan-fix-and-prevent/prevent/analytics/reports-tab/remediation-reports.md), [Wiz on ASPM](https://www.wiz.io/academy/application-security/application-security-posture-management-aspm), [Amazon Inspector](https://docs.aws.amazon.com/inspector/latest/user/what-is-inspector.html), [AWS Security Hub CSPM](https://docs.aws.amazon.com/securityhub/latest/userguide/what-is-securityhub.html), [AWS Continuum for code vulnerabilities is now generally available](https://aws.amazon.com/blogs/aws/aws-continuum-for-code-vulnerabilities-is-now-generally-available/).

## Business model

**The problem and who has it.** See [The problem](#the-problem).

**What is bought.** The value metric is time and money lost to noise, plus proof of how findings were handled:

- **Cost of false positives**: false positives × minutes × hourly rate per scanner (defaults 15 minutes, USD 75), so a team can see what each scanner's noise costs.
- **Scanner comparison**: a per-scanner rating from reply, resolution and false-positive rates, to decide which tools to keep paying for.
- **Evidence**: every finding thread with the developer's reply, the reply label (fixed, false positive, risk accepted), who resolved it and when, plus an executive PDF report and CSV export for audits and board reviews.

**How it differs from a scanner console.** A scanner console shows that scanner's findings. FindingTrail reads the comments the scanners leave on pull and merge requests, so it works across tools and across GitHub and GitLab in one view, and it tracks what happened after the finding: the replies, the outcome and the time to respond. It also prices the false positives. It does not scan code and does not replace a scanner.

**Pricing hypothesis (not validated).** No customer has paid for this and no pricing has been tested. These numbers are proposals to test in interviews:

| Tier | Proposed price | Scope |
| --- | --- | --- |
| Free | USD 0 | Up to 3 repositories, one code host, thread explorer and metrics, no AI features |
| Team | USD 8 per repository per month, minimum 10 repositories | GitHub and GitLab, AI report, assistant and Dashboard builder, executive PDF, CSV export |
| Business | USD 15 per repository per month, or a flat annual price above 100 repositories | Team plus a dedicated workspace and priority support (needs multi-tenancy, see [Roadmap](#roadmap)) |

A per-seat alternative (for example USD 12 per user per month for the people who read the dashboards) is also worth testing, because the readers are few compared with repositories.

**Cost to serve (from the architecture, not from production billing).** The app runs on Amplify Gen 3 hosting and backend (PostgreSQL, auth) and two Lambda functions: one syncs GitHub and GitLab on demand and every 6 hours, one streams the assistant. Sync is mostly API calls and database writes. The executive report is built in the browser and costs nothing to serve. Bedrock is the main variable cost and it is capped: 30 assistant messages per user per UTC day and 1,000 messages per day for all users together (both adjustable by an admin), plus one guardrail on every call. With the default model, one assistant turn is about 18k input and 4.5k output tokens, roughly USD 0.035, so the daily ceiling bounds assistant spend at about USD 35 per day and an active user at about USD 1 per day. These are estimates; the real figures come from `ai_runs` and `chat_messages`. Hosting, database and Lambda costs have not been measured under real customer load. Today the app serves one workspace, so every customer would need its own deployment until multi-tenancy exists.

## Security

FindingTrail went through an application security assessment on 2026-12-14. Trivy 0.77.0 (vulnerabilities, secrets, misconfigurations), Semgrep 1.189.0, `npm audit`, CLOC and Lizard were run on the repository, and an OWASP API Security Top 10 review was done on the code.

- **Scanners:** no secrets found. Semgrep reported nothing in non-test code (its 4 findings are test fixtures). Trivy reports 5 dependency findings (2 Critical, 3 Medium) and `npm audit` reports 3 advisories (2 Critical, 1 Medium) for the same lockfile, all in vitest and its dependencies (dev-only, not shipped). They stay open until a major vitest upgrade. Trivy also reports 2 Low findings for missing X-Ray tracing on the Lambda functions.
- **OWASP API review:** no Critical or High findings and no object-level authorization (BOLA) issue. It lists 18 findings. 5 are fixed, 1 is partly fixed and 12 are open, including server-side MFA enforcement (F1), the auditor scope (F6) and open sign-up (F15).
- **Supply chain:** a Dependency Review workflow and a Dependabot configuration are in `.github/`.
- **Code metrics:** 38,876 lines of code in 307 files, build output excluded. Lizard finds 2,171 functions with an average cyclomatic complexity of 2.9, and 68 of them are above CCN 15 or 100 lines (CLOC and Lizard run on 2026-12-14, commands in `docs/security/code-metrics.md`).
- **Slack alerts:** the Incoming Webhook URL is kept in SSM Parameter Store as a SecureString and is never returned to the browser or logged. Only `https://hooks.slack.com/services/...` URLs are accepted, on connect and again before every send, and redirects are refused. Messages carry structured fields only (never scanner comment or pull request text) with Slack control characters escaped. The feature is off until an admin turns it on, runs after scheduled syncs and manual backfills, and sends at most 10 messages per run (see [Slack notifications](docs/slack-notifications.md)).

Details: [security assessment](docs/security/assessment.md), [OWASP API review](docs/security/owasp-api-review.md), [code metrics](docs/security/code-metrics.md).


## Run it yourself

**1. Demo mode, no backend.** Needs Node >= 22.12 (see `.nvmrc`).

```bash
npm install
npm run dev
```

With no `AMPLIFY_BACKEND_*` variables the app opens in demo mode: synthetic data in memory (6 repos including 2 synthetic GitLab projects, 88 PRs and merge requests, about 450 threads), no sign-in, and a "Demo mode: synthetic data" banner. To force it when a backend is configured, set `VITE_DATA_MODE=demo`. `npm run build && npx vite preview` serves the production bundle locally. Demo mode does not exercise sign-in, MFA, the database or the export audit.

| Command | What it does |
| --- | --- |
| `npm test` | Vitest tests |
| `npm run typecheck` | Type-checks `src`, `packages` and `scripts` |
| `npm run build` | Type-checks and produces `dist/` |
| `npm run perf` | Measures the listing with 50,000+ synthetic comments (see [docs/performance.md](docs/performance.md)) |

All scripts, including `npx tsx scripts/gen-seed.ts > seed.sql`, are in [docs/local-development.md](docs/local-development.md).

**2. Real backend, locally.** Needs Docker running and an AWS CLI that includes `aws amplifygen3` (AWS CLI 2.43.4 or newer).

```bash
aws amplifygen3 local run
```

This starts a local PostgreSQL, applies `migrations/`, serves the backend at `http://localhost:3001` and runs the app on port 5173. Seeding, creating a user, local origins and known quirks are in [docs/local-development.md](docs/local-development.md).

**3. Deploy your own.** Production is the Amplify app `findingtrail` in `us-east-1`; a push to `main` applies the migrations and publishes the SPA. The sync and chat Lambdas are deployed separately with SAM. Follow these in order:

| Step | Guide |
| --- | --- |
| Create the Amplify app, deploy, seed demo data, verify | [docs/deployment.md](docs/deployment.md) |
| Create the GitHub App, store the secrets in SSM, deploy the sync Lambda, abuse limits, re-parse stored threads | [docs/github-sync.md](docs/github-sync.md) |
| Connect GitLab | [docs/gitlab.md](docs/gitlab.md) |
| Create users, admins, auditors and MFA exemptions | [docs/admin-users.md](docs/admin-users.md) |
| Bedrock model access, guardrail and cost | [docs/bedrock-ai.md](docs/bedrock-ai.md) |
| The assistant function and `VITE_CHAT_URL` | [docs/chat-assistant.md](docs/chat-assistant.md) |

## Verification status

Verified in production (https://findingtrail.app): deployments from `main` with all migrations applied, sign-in with mandatory TOTP and the admin role, GitHub App install and webhook, backfill of real repositories (Aikido, Wiz, Snyk, SonarQube Cloud comments), Slack notifications (a test message and a real critical SonarQube Cloud alert from the scheduled sync, checked by the owner), and Amazon Bedrock with Amazon Ergo 1.0 (a successful insights run and a reply classification run of 150 threads; measured cost about $0.05 per insights run and $0.11 per 150 classified threads). The full list, with what each check covered, is in [docs/verification-status.md](docs/verification-status.md).

### What is not verified
- Slack notifications: only the new finding rule has fired in production. The merged-while-open and no-reply rules, the spacing of several messages and a Slack 429 answer have not been observed there (tests only).

- AWS Continuum in team or customer settings, the beta bot `continuum-beta-iad[bot]` (read in one forked repository only), and severity for Continuum PRs without a risk block (shown as unknown).
- GitLab scanners other than Snyk (Aikido, SonarQube Cloud, Wiz, Continuum, Dependabot), the weekly scheduled analysis (off by default), `verifyBackupCode` against the real backend, lockout and rate-limit messages, 360 px layouts on a phone, and `db lint` on the deployed database.
- A full sign-up with a real @amazon.com mailbox in production.
- Bedrock guardrails are covered by mocked-request tests and template tests only. The live test is pending; the open questions are listed in [docs/bedrock-ai.md](docs/bedrock-ai.md#what-is-not-verified).
- Hosting, database and Lambda costs under real customer load, and the pricing hypothesis (see [Business model](#business-model)).

## Roadmap
Not built yet, in no particular order:

- Multi-tenancy, so one deployment can serve several customers as a SaaS.
- GitLab webhooks. Today GitLab syncs every 6 hours.
- Report delivery by email (the executive report is a PDF you save from the browser).
- Server-side MFA enforcement (today it is enforced in the app, see [Known limitation](#known-limitation-mfa-is-enforced-in-the-client)) and narrower auditor access. Both come from an internal security review.
- More scanners.
- More alert channels and faster alerts. Slack notifications exist, sent after each scheduled sync; email, Microsoft Teams and near-instant alerts are not built.
- AWS Continuum on GitLab, and a check of Continuum fixes in team or customer repositories: the 274 public Continuum pull requests tracked so far (81 merged, 51 closed unmerged, 142 open) come from eight personal repositories and outcomes came in batches, so time to merge is not reliable on them. Not built.
- AWS security sources (Amazon Inspector and Amazon GuardDuty findings, read through AWS Security Hub) as optional scanners. Not built.
- License-versus-usage metrics (for example enterprise LLM seats against active users). Not built.

## More documentation

| Topic | File |
| --- | --- |
| Demo script (2 to 3 minutes) | [docs/demo-script.md](docs/demo-script.md) |
| Full feature list | [docs/features.md](docs/features.md) |
| Supported tools: repositories, severity rules, threading | [docs/supported-tools.md](docs/supported-tools.md) |
| False positives and resolution time, in full | [docs/measurement.md](docs/measurement.md) |
| Bedrock AI analysis and guardrail | [docs/bedrock-ai.md](docs/bedrock-ai.md) |
| Chat assistant | [docs/chat-assistant.md](docs/chat-assistant.md) |
| Slack notifications | [docs/slack-notifications.md](docs/slack-notifications.md) |
| Dashboards and widget catalog | [docs/dashboards.md](docs/dashboards.md) |
| Local development and scripts | [docs/local-development.md](docs/local-development.md) |
| Deployment, seed data, verify, names kept until after the hackathon | [docs/deployment.md](docs/deployment.md) |
| GitHub sync, GitLab, users and roles | [docs/github-sync.md](docs/github-sync.md), [docs/gitlab.md](docs/gitlab.md), [docs/admin-users.md](docs/admin-users.md) |
| Verification status | [docs/verification-status.md](docs/verification-status.md) |
| Security assessment, OWASP API review, code metrics | [docs/security/assessment.md](docs/security/assessment.md), [docs/security/owasp-api-review.md](docs/security/owasp-api-review.md), [docs/security/code-metrics.md](docs/security/code-metrics.md) |
| Performance | [docs/performance.md](docs/performance.md) |
| Agent Toolkit and the Amplify skill | [docs/agent-toolkit.md](docs/agent-toolkit.md) |

## License

FindingTrail is released under the [MIT License](LICENSE).
