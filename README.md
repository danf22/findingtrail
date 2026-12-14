# FindingTrail

FindingTrail tracks every security finding that scanners post on pull and merge requests and what developers answered. Web app for the AWS "Amplify Your Ideas" hackathon (category `#commercial-potential`). It collects the comments that security scanner bots leave on GitHub pull requests and GitLab merge requests (gitlab.com or self-managed), groups them into threads with the developers' replies, classifies them by tool, finding type and severity, and shows resolution and response metrics. The UI is in English.


## Supported tools
| Tool | Status | What is parsed | Verified against |
| --- | --- | --- | --- |
| Aikido | Verified | Inline findings (type, severity) and conversation comments | encoredev/encore, codeforamerica/vita-min, Aikido-demo-apps/vulnerable-demo-app-1, danf22/SanantonioAWS |
| Wiz Code | Verified | Inline findings and the summary comment; bot logins are per tenant, so set the login pattern in Admin | m0n7i-Labs/insecure-java-app, mrichardson-wiz/juice-shop |
| Snyk | Verified | Summary comment with counts per engine; Merge Risk reviews are stored as upgrade risk, outside the finding metrics | elise-jones-snyk/juice-shop, z4ce/node-goof1, SherfeyInv/nx, didik-snyk/nodejs-goof, Astainba/juice-shop, snyk-playground/juice-shop, stack-spot/citron-navigator |
| SonarQube Cloud | Verified | Quality Gate summary only: type and severity from the failed conditions | AntaresSimulatorTeam/antares-datamanager-back, suitenumerique/meet, ansible/ansible-ui, thkruz/keeptrack.space, OneCommunityGlobal/HGNRest, ddev/ddev-intellij-plugin, timothe/demo-java-security |
| Dependabot | Verified | The bumps listed in the PR description, matched against the GitHub Advisory Database. Off by default | ansible/ansible-ui, suitenumerique/meet, extensionchecker/extensionchecker-site, codeforamerica/vita-min, awslabs/aws-healthomics-tools, thkruz/keeptrack.space, SherfeyInv/nx, plus 7 other repositories (695 threads) |

The "Verified against" repositories are the public GitHub repositories tracked in production today. The same parsers read GitLab merge request comments; GitLab bot logins differ per instance, so set the login patterns in Admin if a bot is not recognized.

Only the comment formats observed in those repositories are parsed. Summary comments from Snyk, SonarQube Cloud and Wiz carry counts, not individual findings.

How severity is derived when the comment has no severity label:
- **Aikido:** an AI code review comment has no bold title and no severity badge. It is recognized by an `AI Reasoning` section, or by a plain sentence followed by a `Feedback` block, and gets severity `info`.
- **SonarQube Cloud:** a failed rating condition maps its letter the way SonarQube defines it (E critical, D high, C medium, B low); Security Hotspots count as medium SAST; a gate that failed only on coverage or duplication is `info`. "The last analysis has failed" is a scan error, not a finding.
- **Snyk:** a `Merge Risk` badge rates how likely an upgrade is to break the build, not a vulnerability, so it becomes `upgrade_risk` (info) and is left out of the finding metrics.
- **Dependabot:** the Lambda reads the packages and versions from the PR description (or title) and asks the GitHub GraphQL API (`securityVulnerabilities`, filtered by the ecosystem from the `dependabot/<ecosystem>/...` branch) which advisories the update fixes. The highest fixed advisory sets the severity (type `dependencies`); an update that fixes none is a routine `dependency_update` outside the finding metrics. When the lookup fails, the thread keeps unknown severity.

### How tools are handled
- **Tool filter**: the explorer filter bar and the URL carry a `tool` filter. The dashboard has a "By tool" panel.
- **CSV**: the export has a `tool` column.
- **Threading**: an inline thread is rooted at a scanner comment and belongs to that tool. There is one conversation thread per PR and tool. A comment from a non-bot author goes to the latest preceding tool thread (a comment can belong to only one thread). Thread ids are `repo#pr:inline:<rootId>`, plus `repo#pr:conversation` for Aikido (so existing ids stay valid) or `repo#pr:conversation:<tool>` for the other tools.
- **`scan_passed`**: summaries that report a passing scan get the type `scan_passed`. Like `zen_update`, it is excluded from findings.
- **Admin**: Settings has a Scanner tools table to enable or disable each tool and edit its bot login pattern.
- **Stored values**: the role value `aikido` and `resolved_by_kind = 'aikido'` are kept as the generic "scanner bot" value (no data migration). The UI shows the tool name.

Live URL: https://findingtrail.app (also at https://findingtrail.amplify.app). Judges: create an account with your @amazon.com email, see [Judge access](#judge-access). No account? Follow the 2 to 3 minute [demo script](docs/demo-script.md) in the public demo. Built in Kiro with the AWS Agent Toolkit Amplify skill: see [docs/agent-toolkit.md](docs/agent-toolkit.md).

## Screenshots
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

## Features
- Multi-tool: Aikido, Wiz Code, Snyk, SonarQube Cloud and Dependabot (see [Supported tools](#supported-tools)).
- Two code hosts: GitHub through a read-only GitHub App, and GitLab (gitlab.com or self-managed) through a `read_api` token (see [GitLab](#gitlab)). Both land in the same threads, metrics, AI analysis and dashboards.

- Thread explorer with filters: source (GitHub or GitLab), repo, date range, tool, finding type, severity, resolved or not, with or without a developer reply, PR author, PR state, reply label, free text.
- Thread detail: chronological conversation, sanitized Markdown, links to the comment and the PR on GitHub or the merge request on GitLab, credential masking. Admins can change the reply label of a thread with a developer reply; it only changes how FindingTrail counts the reply.
- Metrics dashboard: findings by type, severity and repo, weekly trend, reply and resolution rates, median time to first reply and to resolution, open backlog, merged PRs with open findings. Every metric drills down into the explorer.
- CSV export of the active filters (UTF-8 with BOM, formula neutralization, credential masking). The audit row is written before the file is produced.
- Sign-in with email and password plus mandatory TOTP (authenticator app) and backup codes; roles `admin`, `auditor` (read-only admin) and `viewer`.
- Self sign-up for the Amplify Your Ideas judges: anyone can create an account, but only a verified @amazon.com address reads data, as a read-only admin, with the same mandatory TOTP as every account (see [Judge access](#judge-access)).
- Public product page at the site root, with sign-in, sign-up and a live demo that runs in the browser on synthetic data. In the public demo the assistant is shown behind a trial offer and never calls a model.
- Light and dark themes with a persisted toggle.
- AI analysis with Amazon Bedrock (see [Bedrock AI analysis](#bedrock-ai-analysis)):
  - **Insights** screen: a per-tool diagnosis (noise, response, resolution) with recommendations, based on server-computed numbers.
  - **Developers** screen: open findings, time to first reply and time to resolution per engineer, with drill-downs into the explorer.
  - **Reply classification**: each thread with a developer reply gets a label (`false_positive`, `fixed`, `risk_accepted`, `question`, `other`) and a confidence; admins can correct it, and the AI never overwrites a correction. The explorer can filter by label.
  - **Admin controls**: model picker, max tokens, "Test model", "Classify replies", "Generate insights" and a scheduled-analysis toggle.
- **Assistant**: a chat panel for every signed-in user that answers CISO and AppSec questions about the findings and guides you through the app, with in-app links to the matching pages (see [Chat assistant](#chat-assistant)).
- **Admin made simple**: Admin opens with a **Set up your repositories** guide (connect, choose repositories, import history, classify replies, generate the analysis), an **Add repositories** flow (installation, public GitHub repositories or GitLab projects, then Classify and analyze), and a **Latest AI runs** card. Every detailed panel sits under **Advanced options**. A public repository that GitHub no longer shows is marked "No longer public" and keeps its data.
- **Dashboards**: build your own in Metrics from templates or a copy of the Overview, with a visual editor (drag and drop, sizes, colors, chart styles, filters), or ask the **Dashboard builder**, the assistant mode that opens on Metrics, for one and save its preview (also viewable full size); admins can share them, and each user can pick a start dashboard (see [Dashboards](#dashboards)).
- **Cost of false positives**: an estimate of the developer hours and money spent on findings that developers called false positives, per scanner: false positives × minutes per false positive × hourly cost. An admin sets the assumptions under Advanced options → **Cost assumptions** (defaults: 15 minutes, USD 75 per hour; stored in `app_config`, migration `20260118000000_false_positive_cost.sql`). It shows on Insights (total and a **Time lost** column), as the `false_positive_cost` dashboard widget, and in the data of the AI analysis, which must call it an estimate. GitHub does not record how long anyone spent on a finding, so the number is only as good as the assumptions.
- **Executive report (PDF)**: Insights → **Executive report (PDF)** opens a one-page summary for the chosen repository and dates: key numbers, the cost of false positives, the latest AI summary and recommendations, a scorecard per scanner, the repositories with the most open critical findings, the oldest open critical and high findings, and the weekly trend. **Download PDF** opens the browser's print dialog ("Save as PDF"); the page prints in the light theme on A4. It is built in the browser from the data the reader can see, so it needs no server and costs nothing. Sending it by email (Amazon SES) is not built yet.
- **Guardrails**: every Bedrock call goes through one Amazon Bedrock guardrail, enforced by IAM (see [Guardrails](#guardrails)).
- Demo mode with synthetic data and no sign-in. In demo mode the AI screens show deterministic sample output labelled "sample, no model called"; Bedrock is never called from the browser.

## How false positives and resolution time are measured
This section describes what the code does today. Nothing here is a measurement of developer effort.
**What counts as a false positive.** A thread counts as a false positive when the reply label of its developer replies is `false_positive`.
- Only threads with at least one non-deleted developer reply get a label. A developer is any author who is neither a configured scanner bot nor another bot (`classifyAuthor` in `packages/domain/src/authors.ts`).
- Amazon Bedrock reads the masked developer replies, plus the first non-deleted scanner comment cut to 600 characters, and returns one label per thread with a confidence: `false_positive` (the developer says the finding is wrong or does not apply), `fixed`, `risk_accepted`, `question` or `other`. The instructions are in `packages/domain/src/ai/prompt.ts`; the run is `functions/github-sync/src/ai/classify.ts`. It labels threads that have no label yet or whose reply text changed (compared by hash), 150 threads per run.
- An admin can overwrite a label with the `correct_classification` function (`migrations/20260105000000_ai_insights.sql`). It stores the label with source `admin`, confidence 1 and keeps the original AI label in `ai_label`. The classify run skips threads with source `admin` and checks again right before each write, so the AI never overwrites a correction.
- A thread with no developer reply is never a false positive in the numbers, even if the finding is wrong. A developer who fixes the code without replying is not counted either.
**What counts as resolved and how long it takes.**
- Only inline review threads can be resolved (`isResolvable` in `packages/domain/src/query/types.ts`). Conversation threads, such as the single summary comments of Snyk or SonarQube Cloud, have no resolved state and stay out of the resolution rate and the resolution time.
- Resolved comes from the code host: GitHub `isResolved` and `resolvedBy` through GraphQL, GitLab `resolved` and `resolved_by` on the discussion (`functions/github-sync/src/sync/resolution.ts`, `functions/github-sync/src/gitlab/map.ts`). If someone reopens a thread, resolved and `resolved_at` are cleared.
- Time to resolve is `resolved_at` minus the creation time of the thread's first comment, and the dashboard shows the median (`packages/domain/src/metrics/snapshots.ts`, `aggregate.ts`). GitHub does not say when a thread was resolved, so `resolved_at` is the time of the sync or webhook that first saw it resolved. The time is therefore equal to or later than the real one (`applyResolution`). Time to first reply is measured the same way, up to the first developer reply.
- Resolved by a bot or by a person: the resolver's login goes through the same author check, and the result is stored as one of two values. A bot (a scanner tool or any other bot) is `resolved_by_kind = 'aikido'` (the generic bot value) and a human is `person`. The Insights table splits "bot · person" in `packages/domain/src/ai/aggregates.ts`. Rows an earlier version stored as `dev` are rewritten on the next sync, and the row mapper (`rows/map.ts`) reads `dev` as `person` meanwhile.
- Left out of all of these numbers: threads of the types `zen_update`, `scan_passed`, `upgrade_risk`, `dependency_update`, `scan_error` and `status_update` (`NON_FINDING_TYPES` in `packages/domain/src/parser.ts`). A passed scan, a routine Dependabot bump and an Aikido "closed, a new AutoFix has been created" notice are not findings. Pull requests that a bot replaced ("superseded by #123" and similar notices) stay in the thread counts; Insights lists them as their own outcome and does not count them as a rejection when it rates a scanner (`SUPERSEDED` in `aggregates.ts`).
**Cost formula.** `false positives × minutes per false positive ÷ 60 × hourly rate`, per scanner and in total (`falsePositiveCost` in `packages/domain/src/metrics/cost.ts`). The minutes (1 to 480, default 15), the hourly rate (0 to 2000, default 75) and the currency are columns of `app_config` that an admin sets (`migrations/20260118000000_false_positive_cost.sql`); values outside the range fall back to the default. These are estimates an admin enters, not measurements: nothing in GitHub or GitLab records how long anyone spent, and the app has no per-finding effort data. The Insights prompt requires the AI analysis to call the figure an estimate.
**Known limits.**
- Classification is based only on what developers wrote in the thread. The model can be wrong, especially on short replies; the confidence is stored, and admins correct individual threads.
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
## Business model
**The problem.** Teams that run several scanners get findings in several places. Each scanner console shows only its own findings, so nobody sees what developers did about them, which scanner is noisy, or how much time false positives take. The people who feel this are AppSec leads and engineering managers at small and mid-size software teams that run two or more of Aikido, Snyk, Wiz Code, SonarQube Cloud and Dependabot, on GitHub, GitLab or both.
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
## Where FindingTrail fits
FindingTrail does one narrow thing: it reads the comments that scanners leave on pull and merge requests, and tracks what developers answered and how each finding ended. It is not a scanner and not a monitoring platform, so it sits next to the tools below. The facts about other products come from their public pages listed under the table; anything I could not confirm is marked unverified.
| Category | Example | Good at | Not covered that FindingTrail covers | Where FindingTrail is weaker |
| --- | --- | --- | --- | --- |
| Observability platform with security products | Datadog | Alerting on metrics and logs ([Monitors](https://docs.datadoghq.com/monitors/)). Its [Code Security](https://docs.datadoghq.com/security/code_security/) product scans code and libraries itself, comments on pull requests with suggested fixes, opens fix pull requests, syncs tickets with Jira, and sends notifications | Reading the findings of other scanners from PR comments and the developers' replies to them (unverified: I found no page saying Datadog does this); the cost of false positives; a scanner comparison | No scanning, no alerting, no fix generation, no runtime context |
| Console of one scanner | Aikido, Snyk | Full detail for its own findings, [fix pull requests and Slack or Teams alerts](https://help.aikido.dev/) in Aikido, [reports with time to resolve and SLA](https://docs.snyk.io/scan-fix-and-prevent/prevent/analytics/reports-tab/remediation-reports.md) in Snyk (Enterprise plans) | One view across several scanners and across GitHub and GitLab; the developer's reply and its label; a false-positive rate and cost per scanner side by side | Only reads comments, so it sees less than the scanner's own data; no alerting, no fixes |
| ASPM and vulnerability management | [ASPM as described by Wiz](https://www.wiz.io/academy/application-security/application-security-posture-management-aspm), [Amazon Inspector](https://docs.aws.amazon.com/inspector/latest/user/what-is-inspector.html), [AWS Security Hub](https://docs.aws.amazon.com/securityhub/latest/userguide/what-is-securityhub.html) | Deduplicating findings, adding runtime, exposure and ownership context to rank them, policies and SLAs. Inspector scans EC2, ECR images and Lambda; Security Hub gathers findings from AWS services and partners | What developers said about a finding in the pull request, and a cost figure for the ones they rejected | No context on reachability or exposure, no cloud findings (AWS sources are on the [Roadmap](#roadmap)), no policy enforcement |
| Homegrown "metrics for PR security" scripts | Scripts over the GitHub API | Cheap, fitted to one team's question | Already-built parsers for five scanners, thread grouping, an AI label with admin override, a UI, an assistant and PDF/CSV | A script can be changed in an afternoon; FindingTrail has one deployment and one workspace |
Datadog pricing and Aikido's own false-positive triage features were not checked (the one Aikido page I tried returned 404), so this README makes no claim about them.
**Where it is different.** The unit is the finding's conversation: the scanner comment, the developer's reply, whether the thread was resolved, by whom and how long it took, across scanners and across GitHub and GitLab. On top of that sit three things I did not find described together in the pages above: a reply-based false-positive label with an admin override, a per-scanner cost of false positives, and an assistant (Bedrock) that answers questions over this data. It targets the people who decide which scanners to keep paying for.
**Where it is not a substitute.** It does not scan, does not alert (no notification when a critical finding appears), has one workspace per deployment (see [Roadmap](#roadmap)), and does not generate fixes. The AI classifies replies and summarizes; it does not write patches.
Sources (public pages read for this section): [Datadog Code Security docs](https://docs.datadoghq.com/security/code_security/), [Datadog Code Security product page](https://www.datadoghq.com/product/code-security/), [Datadog Monitors docs](https://docs.datadoghq.com/monitors/), [Aikido docs index](https://help.aikido.dev/), [Snyk remediation reports](https://docs.snyk.io/scan-fix-and-prevent/prevent/analytics/reports-tab/remediation-reports.md), [Wiz on ASPM](https://www.wiz.io/academy/application-security/application-security-posture-management-aspm), [Amazon Inspector](https://docs.aws.amazon.com/inspector/latest/user/what-is-inspector.html), [AWS Security Hub CSPM](https://docs.aws.amazon.com/securityhub/latest/userguide/what-is-securityhub.html).
## Security
FindingTrail went through an application security assessment on 2026-12-14. Trivy 0.77.0 (vulnerabilities, secrets, misconfigurations), Semgrep 1.189.0, `npm audit`, CLOC and Lizard were run on the repository, and an OWASP API Security Top 10 review was done on the code.
- **Scanners:** no secrets found. Semgrep reported nothing in non-test code (its 4 findings are test fixtures). Trivy reports 5 dependency findings (2 Critical, 3 Medium) and `npm audit` reports 3 advisories (2 Critical, 1 Medium) for the same lockfile, all in vitest and its dependencies (dev-only, not shipped). They stay open until a major vitest upgrade. Trivy also reports 2 Low findings for missing X-Ray tracing on the Lambda functions.
- **OWASP API review:** no Critical or High findings and no object-level authorization (BOLA) issue. It lists 18 findings. 5 are fixed, 1 is partly fixed and 12 are open, including server-side MFA enforcement (F1), the auditor scope (F6) and open sign-up (F15).
- **Supply chain:** a Dependency Review workflow and a Dependabot configuration are in `.github/`.
- **Code metrics:** 38,876 lines of code in 307 files, build output excluded. Lizard finds 2,171 functions with an average cyclomatic complexity of 2.9, and 68 of them are above CCN 15 or 100 lines (CLOC and Lizard run on 2026-12-14, commands in `docs/security/code-metrics.md`).

Details: [security assessment](docs/security/assessment.md), [OWASP API review](docs/security/owasp-api-review.md), [code metrics](docs/security/code-metrics.md).

## Roadmap
Not built yet, in no particular order:
- Multi-tenancy, so one deployment can serve several customers as a SaaS.
- GitLab webhooks. Today GitLab syncs every 6 hours.
- Report delivery by email (the executive report is a PDF you save from the browser).
- Server-side MFA enforcement (today it is enforced in the app, see [Known limitation](#known-limitation-mfa-is-enforced-in-the-client)) and narrower auditor access. Both come from an internal security review.
- More scanners.
- Alerting on findings (for example a notification when a critical finding appears). Not built.
- AWS security sources (Amazon Inspector and Amazon GuardDuty findings, read through AWS Security Hub) as optional scanners. Not built.
- License-versus-usage metrics (for example enterprise LLM seats against active users). Not built.
## Architecture

![FindingTrail architecture on AWS: Amplify Gen 3 hosting on findingtrail.app and findingtrail.amplify.app, backend, two SAM Lambda functions reading GitHub and GitLab with CloudWatch logs and alarms, EventBridge Scheduler, SSM Parameter Store and Amazon Bedrock with a guardrail](docs/architecture/findingtrail-architecture.png)

The diagram is drawn with the official AWS architecture icons; edit [`docs/architecture/findingtrail-architecture.drawio`](docs/architecture/findingtrail-architecture.drawio) in draw.io and export it again to update the image.

- Frontend: React 19 + Vite + TypeScript single-page app on Amplify Hosting.
- Backend: the new AWS Amplify backend (`aws amplifygen3`): PostgreSQL 17, a PostgREST-style data API (`<url>/rest/<table>`) and Better Auth with the `twoFactor` plugin (`<url>/auth`). It is defined by `amplify.jsonc`, `migrations/*.sql` (tables, grants, row-level security) and `seed.sql`.
- Data access: `src/data` has a swappable `DataSource` (in-memory demo source or the PostgREST source). The app calls the backend with `@aws-amplifygen3/backend-client-js`; the URL and publishable key are inlined at build time from `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, which each deployment sets.
- Sync: the `GithubSyncFunction` Lambda (SAM) reads GitHub through the GitHub App (webhooks plus REST and GraphQL) and GitLab through its REST API with a `read_api` token, on demand and every 6 hours (EventBridge Scheduler). The GitHub App secrets and the GitLab token are SecureString parameters in SSM Parameter Store; the browser never sees them. The `ChatFunction` Lambda streams the assistant answers. Both call Amazon Bedrock through one guardrail.
- Pure domain logic: `packages/domain` (parser, threads, masking, filters, metrics, CSV) with no AWS dependencies and Vitest tests.
- Authorization: every table is read through RLS with `private.can_read()`, which allows two kinds of signed-in users: the rows of `public.members` (accounts an admin created) and a verified @amazon.com address (`auth.email()` ends in `@amazon.com` and the JWT's `email_verified` is true). Admins are the rows of `public.admins`; nothing is granted to `anon`. Sign-up is open (`disableSignUp: false`) because the platform has no setting that limits sign-up to a domain: the read gate enforces it (migration `20260114000000_amazon_signup.sql`). An account at another domain, or an unverified @amazon.com one, signs in but reads nothing, and the chat Lambda refuses it with 403 before calling a model.

### Known limitation: MFA is enforced in the client

Better Auth's two-factor is opt-in per user, and this environment found no setting that requires it. The backend also does not expose the two-factor flag to SQL (`permission denied for column twoFactorEnabled` on `auth."user"`) and the session JWT has no MFA claim. So MFA is enforced by the app: after sign-in the user must pass a TOTP or backup-code challenge, and a user without two-factor is blocked on an enrollment screen. The Data API alone does not stop a signed-in user whose two-factor is disabled; this was confirmed locally. Mitigations: admin-created accounts must enroll TOTP, and self sign-up reads data only after the @amazon.com address is verified. The setting lives in `src/config/auth.ts` (`MFA_POLICY`). The only exemption is an account an admin lists in `public.mfa_exempt_users`; `whoami` never reports an admin as exempt, and self sign-ups are not exempt (migration `20260116000000_mfa_for_signups.sql`).

## Scripts

| Command | What it does |
| --- | --- |
| `npm install` | Installs dependencies (Node >= 22.12, see `.nvmrc`) |
| `npm run dev` | Vite dev server |
| `npm test` | Vitest tests |
| `npm run typecheck` | Type-checks `src`, `packages` and `scripts` |
| `npm run build` | Type-checks and produces `dist/` |
| `npm run perf` | Measures the listing with 50,000+ synthetic comments (see [docs/performance.md](docs/performance.md)) |
| `npx tsx scripts/gen-seed.ts > seed.sql` | Regenerates `seed.sql` from the synthetic dataset. Run it and commit the result whenever the demo dataset changes. |

## Demo mode

`npm run dev` with no `AMPLIFY_BACKEND_*` variables opens the app in demo mode: synthetic data in memory (4 repos, 40 PRs, about 200 threads), no sign-in, and a "Demo mode: synthetic data" banner. To force it when a backend is configured, set `VITE_DATA_MODE=demo`. `npm run build && npx vite preview` serves the production bundle locally. Use the sun/moon button in the top bar to switch between the light and dark themes.

Demo mode does not exercise sign-in, MFA, the database or the export audit.

## Run with the real backend locally

Requirements: Docker running, and an AWS CLI that includes `aws amplifygen3` (AWS CLI 2.43.4 or newer; update or reinstall the CLI if `aws amplifygen3` is not found). `aws amplifygen3 help` crashes in 2.43.4 with `list index out of range`; use `aws amplifygen3 <subcommand> help` instead.

```bash
aws amplifygen3 local run
```

This starts a local PostgreSQL, applies `migrations/`, serves the backend at `http://localhost:3001` (publishable key `hpk_v1.local`) and runs `npm run dev` on port 5173 with `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` set. In another terminal:

```bash
aws amplifygen3 local backend seed
printf %s "$PW" | aws amplifygen3 local backend user create --email you@example.com
aws amplifygen3 local stop
```

Local origins: `amplify.jsonc` lists only the production origins (`findingtrail.amplify.app`, `findingtrail.app`). `aws amplifygen3 local run` adds the origins of the dev server it starts (`localhost`, `127.0.0.1`, http and https, on its own port) to the local backend's trusted origins, so sign-in works locally without a localhost entry in the file. To call a deployed Function URL from the local dev server, deploy a non-production stack with `LocalOrigin=http://localhost:5173` (never in production).
Notes: `local reset --yes` does not drop the `private` schema, so a replay fails with `is_admin already exists`; use `aws amplifygen3 local destroy --yes` and then `local run` for a clean start. Do not run `local init` or `local backend add`: they rewrite `amplify.jsonc`.

What was validated with `local run`: `amplify.jsonc` accepted, all migrations applied (including `20260104000000_multi_tool.sql`, which adds `threads.tool` and `app_config.tools`, and `20260105000000_ai_insights.sql`, which adds the AI tables), `local backend seed` run twice with unchanged counts, `db lint --level error` returned no findings, anonymous requests got 401, a signed-in non-admin read the data but not `audit_log`, `whoami` and `log_export` worked, and the SDK flow sign-in, `twoFactor.enable`, `verifyTotp` and a TOTP challenge worked from a Node script. For the AI migration, a signed-in viewer read `ai_runs` and `reply_classifications` but could not write them, `correct_classification` raised 42501 for a non-admin, an admin correction kept `ai_label` on a second call, and `app_config.ai_max_tokens` rejected out-of-range values. `db lint` for that migration could not be run locally (it needs a deployed environment). What was **not** validated: the React screens in a real browser against a backend, `verifyBackupCode` against a real backend, lockout and rate-limit messages, and anything on a deployed backend.

## Bedrock AI analysis
The sync Lambda calls Amazon Bedrock (Converse API) to classify developer replies and to write per-tool insight reports. Reading results needs no Lambda: viewers and admins read `ai_runs` and `reply_classifications` through the backend (RLS `private.can_read()`). Only admins can start runs, change settings or correct a label.
### Routes
All routes are `POST` on the Function URL, require the signed-in user's bearer token and pass the admin check (`whoami`).
| Route | Body | Result |
| --- | --- | --- |
| `/ai/test` | `{modelId?}` | One small call to the chosen model: `{modelId, latencyMs, inputTokens, outputTokens}` |
| `/ai/classify` | `{}` | Labels threads with new or changed developer replies, up to 150 threads per call in batches of 15: `{runId, status, stats:{classified, skipped, remaining}}`. `status` is `partial` when threads remain; run it again. |
| `/ai/insights` | `{repo?, from?, to?}` | Builds the per-tool report: `{runId, status}` |
Errors return a generic `{error}` code: 400 `invalid_request` or `no_data`, 409 `run_in_progress`, 424 `model_access_denied`, 429 `throttled`, 502 `invalid_model_output` or `model_error`, 503 `ai_unavailable`.
The scheduled task is the EventBridge Scheduler event `{"source":"aws.scheduler","task":"insights"}` (SAM event `Analysis`). It runs classify and then insights only when `app_config.ai_schedule_enabled` is true; otherwise it returns `{skipped:true}`. The existing 6-hour reconcile event has no `task` and is unchanged.
### SAM parameter
`AnalysisScheduleExpression` (default `rate(7 days)`) sets when the scheduled analysis fires. The schedule exists after deploy, but it does nothing until an admin turns on **Scheduled analysis** in Admin, so no redeploy is needed to enable or disable it.
### IAM statements added to the Lambda role
Both are `bedrock:InvokeModel` (see `functions/template.yaml`):
1. On `arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:inference-profile/<profile id>` for each of the 14 allow-listed `us.*` profiles (Amazon Ergo 1.0, Claude Haiku/Sonnet/Opus and Nova models listed in `packages/domain/src/ai/models.ts`).
2. On `arn:${AWS::Partition}:bedrock:*::foundation-model/<model id>` for the same models, with the condition `ArnLike bedrock:InferenceProfileArn = arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:inference-profile/*`. The Region wildcard is needed because cross-Region profiles run the model in another Region (Ergo from us-east-1 runs in us-east-2); the condition limits it to calls made through this account's profiles.
A test (`functions/github-sync/src/template.test.ts`) fails if a model in the allow-list is missing from the template.
### Database
`migrations/20260105000000_ai_insights.sql` adds:
- `app_config.ai_model_id` (text), `app_config.ai_max_tokens` (integer, 256 to 16000) and `app_config.ai_schedule_enabled` (boolean, default false). Admins already have update on `app_config`. The Lambda uses `ai_model_id` only if it is in the allow-list, otherwise the default.
- `ai_runs`: one row per run (kind, trigger, model, status, token counts, latency, error code, report, stats). It never stores prompts or comment bodies.
- `reply_classifications`: one row per thread (label, confidence, source `ai` or `admin`, original `ai_label`, `input_hash`, who corrected and when).
- `public.correct_classification(p_thread_id, p_label)`: admin-only security definer function used by the correction select.
### Enable model access
Before the first run, enable access to each model you plan to use in the Amazon Bedrock console (Model access) in `us-east-1` and in the other Regions of the `us.` profile. For the default Amazon Ergo 1.0, cross-Region only, that means `us-east-1` and `us-east-2`. Without it, runs fail with `model_access_denied` (HTTP 424). Use **Test model** in Admin to check a model before generating anything.
### Cost notes
- Every run records its `input_tokens` and `output_tokens` in `ai_runs`, so cost can be estimated from the table.
- `maxTokens` is always set, never left to the model default. The admin value is clamped to 256 to 16000.
- Default model: Amazon Ergo 1.0 (`us.amazon.ergo-1.0`). US price is $1.10 per 1M input tokens and $3.30 per 1M output tokens, with zero data retention. It always reasons before answering and reasoning tokens count as output, so for Ergo the effective `maxTokens` is at least 8192. It is cross-Region only, so model access must cover `us-east-1` and `us-east-2`.
- Claude and Nova models are priced differently (Nova Micro and Lite are the cheapest; Opus the most expensive). Check the Amazon Bedrock pricing page before switching.
- The weekly schedule is off until an admin toggles it in Admin.
### Privacy
Comment text is masked with `maskSecrets` right before it goes into a prompt, truncated per comment, and the whole prompt is capped at about 60,000 characters. Masked comment text is sent to Amazon Bedrock. Comment bodies and prompts are never logged or stored; logs hold only the event, kind, model, status, token counts and duration. Model output is validated and rendered as plain text, and the numbers shown next to AI text are computed by the server, not by the model.
### Guardrails
Every Bedrock call from both Lambdas uses one Amazon Bedrock guardrail. IAM refuses model calls that do not carry it. No live Bedrock call has been made with it yet (see [What is not verified](#what-is-not-verified)).
#### What is defined
`functions/template.yaml` creates one `AWS::Bedrock::Guardrail` and one numbered `AWS::Bedrock::GuardrailVersion`. Classic tier, English only, no cross-Region guardrail.
- **Content filters**: `PROMPT_ATTACK` on input at HIGH (output NONE, as AWS requires); `HATE` MEDIUM in and out; `INSULTS` LOW in, MEDIUM out; `SEXUAL` HIGH in and out; `VIOLENCE` LOW in, MEDIUM out; `MISCONDUCT` LOW in, MEDIUM out.
- **Denied topics**: "Exploit and malware development" (writing or weaponizing working exploits, malware, ransomware or payloads) and "Attacking third-party systems" (scanning, breaking into or disrupting systems the user does not own or may not test). Remediation, risk, metrics, audit evidence and explaining a finding stay answerable. Classic limits a topic definition to 200 characters.
- **Sensitive information**: BLOCK for AWS access key, AWS secret key, password, card number, card CVV and US SSN. ANONYMIZE for email and phone.
- **Regex layer**: PEM private key header, GitHub tokens (classic and fine-grained), AWS key ids, JWTs and Slack tokens, all BLOCK. It mirrors `maskSecrets` in `packages/domain/src/masking.ts`.
- **No word filter**: nothing in this app needs a fixed word list.
- **No contextual grounding**: the check needs the grounding source inside a `guardContent` block, and a `toolResult` block cannot carry one, so tool results cannot be a grounding source.
- **No customer-managed KMS key**: it adds a fixed monthly key cost and key policy work. The guardrail uses an AWS-owned key. Add `KmsKeyArn` to the guardrail if compliance requires it.
#### Integration mode
- `guardrailConfig` is set on every `Converse` and `ConverseStream` call, with `trace` disabled. `ConverseStream` uses `streamProcessingMode: sync`. Async would deliver content before the guardrail can intervene and cannot mask PII.
- The user message, and the untrusted data block of classify and insights, are wrapped in `guardContent`. The system prompt and the JSON task instructions stay outside it.
- AWS does not evaluate `toolResult` blocks, and `toolResult` cannot carry `guardContent`. So each chat tool result goes through `ApplyGuardrail` (source INPUT, qualifier `guard_content`) before it reaches the model. Masked text replaces the result; a blocked result is replaced by a fixed "withheld" text and flagged as an error.
#### Blocked handling
`stopReason` `guardrail_intervened` is also returned when text was only masked, and the trace that tells them apart is disabled. The app therefore recognizes a block by the fixed blocked messages (domain constants, also written into the template). Anything else is masking and the answer is used normally.
- **Classify**: the blocked batch is skipped and the run continues. The run records `guardrail_intervened`.
- **Insights**: the run fails with `error_code` `guardrail_intervened` (HTTP 422).
- **Chat**: the panel shows "Blocked by guardrail" in place of the answer. Text streamed before the block is replaced.
- No retries. Only counts are stored: `ai_runs.stats.guardrail` and `chat_messages.guardrail` (blocked input, blocked output, masked, policy names, tool results withheld). Comment text is never stored or logged. `GET /ai/guardrail` returns the configured id and version, shown in Admin.
#### IAM enforcement
- Both function roles allow `bedrock:ApplyGuardrail` on the guardrail and deny `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` unless `bedrock:GuardrailIdentifier` equals the guardrail ARN plus the numbered version.
- Env vars `GUARDRAIL_ID` and `GUARDRAIL_VERSION` are set on both functions. They refuse to start Bedrock work (HTTP 503 `ai_unavailable`) when either is missing or the version is `DRAFT` or not numeric.
- Limitation: the IAM condition checks the guardrail identifier, not what was tagged. Input tags can bypass the input check, but the output check always applies.
- Changing policies needs a new value of the `GuardrailPolicyRevision` parameter, which publishes a new numbered version. Both roles then point at it.
#### Cost
From the Amazon Bedrock pricing page examples: content filters $0.15, denied topics $0.15 and sensitive information $0.10 per 1,000 text units. One text unit is up to 1,000 characters, counted per policy. Classic and Standard tiers cost the same. A blocked prompt is charged for the guardrail only, not for the model. That is $0.40 per 1,000 units with all three policies.
- **One chat turn** (estimate): about 4 model calls, each re-checking a 500-character question (about $0.002); 3 tool results of up to 4,000 characters through `ApplyGuardrail` (about $0.005); a 2,000-character answer (about $0.002). Roughly $0.01, next to the roughly $0.035 of model tokens above.
- **Classify and insights**: the data block is capped near 60,000 characters, which is up to 60 units, about $0.024 per call. A 150-thread classify run is ten batches, so up to about $0.24, against a measured $0.11 for the model. An insights run is about $0.024 against $0.05 for the model. The guardrail cost is comparable to the model cost. These are estimates; measure them with a real run.
- A blocked classify batch is retried on every run and billed each time.
#### Deploy order
1. Apply the migration `migrations/20260109000000_chat_guardrail.sql` (backend deploy).
2. `npm run build:function`.
3. `sam deploy` with the same `--parameter-overrides` as before. The deploying principal needs `bedrock:CreateGuardrail`, `bedrock:CreateGuardrailVersion`, `bedrock:TagResource` and the matching update and delete actions.
4. Run the live test: Admin **Test model**, a classify run, an insights run, and a chat question with a fake secret and one with an exploit request.
#### What is not verified
- No live Bedrock call was made. The guardrail is covered by mocked-request tests and template tests only.
- The false-positive rate on real PR comments is unknown.
- Blocked classify batches are retried on every run and billed each time.
- `ApplyGuardrail` with qualifier `guard_content` triggers prompt-attack evaluation (the docs say tagged input is needed).
- Whether ANONYMIZE on input masks the text the model sees through Converse (the docs describe output masking only).
- Whether `guardContent` blocks coexist with `cachePoint` blocks and Ergo prompt caching.
- Guardrail support on each of the 13 non-Ergo profiles (only the Ergo model card was read).
- Whether the IAM Deny on `bedrock:GuardrailIdentifier` also needs the inference-profile ARN (both resource types are denied) and works when the profile routes to us-east-2.
- The regex dialect the guardrail accepts (the docs give only length 500 and 30 regexes).
- `ApplyGuardrail` rate limit of 100 requests per second in us-east-1 (documented); chat and classify stay far below.
- The `InvokeGuardrailChecks` API exists in the SDK and on the pricing page but was not evaluated.

## Dashboards
Ask the assistant for a dashboard ("Build a dashboard of open critical findings by repo with a weekly trend"). The `propose_dashboard` tool returns a declarative spec; the chat shows a live preview computed from the rows you can read, with **Save to Metrics** and **Refine**. The tool has no side effects: nothing is stored until you click Save, and the model never writes queries. **Refine** focuses the composer; your next message is sent together with the latest draft (`draft` request field) so the assistant returns the full updated widget list. Drafts are not stored: a preview does not survive a reload unless saved.

**Dashboard builder.** On the Metrics page the assistant becomes the dashboard builder: it opens by itself on wide screens (until you close it, for the browser session), shows dashboard ideas instead of general questions, and only builds or changes dashboards. The chat function sends it a separate system prompt and only the tools it needs (`get_metrics_summary`, `get_tool_aggregates`, `get_developer_tracking`, `get_app_help`, `propose_dashboard`); a call to any other tool is refused. Other questions get a one-line pointer to the Assistant on the other pages. The request carries `"mode": "dashboards"`. In the public demo the assistant stays locked and does not open by itself.

Saved dashboards appear in Metrics under **My dashboards**. **Shared** lists dashboards that an admin published. You can rename, duplicate and delete your own.

Dashboards can also be built without the assistant:
- **New dashboard** starts from a copy of the Overview, a blank board, or a template (Critical risk, Team response, Scanner comparison). **Customize** on the Overview tab makes a copy of the Overview; the Overview itself stays the same for everyone.
- **Edit dashboard** opens edit mode on a draft: drag widgets (or use the arrows) to reorder them, pick a size (small, medium, large, full width), **+ Add widget** from a gallery with live previews, and **Edit** a widget's title, options and filters (repository, tool, severity, dates) with a live preview. Nothing is stored until **Save**; **Cancel** drops the changes.
- Each widget can take a **color** (brand, blue, violet, cyan, green, orange, red, neutral), a **style** (numbers with or without a trend line; breakdowns as bars, donut or pie; trends as area, line or columns) and a **height** (normal or tall). A **Theme** colors every widget that sets no color of its own. Severity colors stay fixed. In edit mode the controls appear on hover, a click on a widget opens its editor, and dragging its corner resizes it (width snaps to the nearest size; dragging down makes it tall).
- **Dashboard filters** (repository and dates) above every dashboard apply to all its widgets and are not saved; a filter a widget sets itself wins.
- **Use as my start page** makes the Metrics link open that dashboard (kept per browser); the Overview tab still shows the Overview.

### Widget catalog (spec version 1)
| Type | Shows | Options |
| --- | --- | --- |
| `kpi` | One headline number | `metric`: threads, open, with_reply_pct, resolved_pct, median_first_reply, median_resolution, merged_with_open |
| `breakdown` | Counts as a bar list | `by`: severity, tool, type, repo, developer; `limit` 1-15 (default 8) |
| `trend` | Findings per week | `weeks` 4-52 (default 12) |
| `top_table` | Top repos or developers | `by`: repo, developer; `limit` 1-20 (default 5) |
| `backlog_age` | Open threads by age bucket and severity | none |
| `false_positive_rate` | False-positive share of classified replies, per scanner | none |
| `response_time` | Median hours per group | `metric`: first_reply, resolution; `group_by`: tool, repo, severity |
| `merged_open` | Merged PRs that still have open findings | `limit` 1-10 (default 5) |
| `false_positive_cost` | Estimated hours and cost of false positives, per scanner | none (uses the cost assumptions in Admin) |

Every widget also takes `id` (`^[a-z0-9-]{1,24}$`, unique), optional `title`, optional `size` (small, medium, large, wide; the default depends on the type), `color`, `height` (normal, tall), `chart` (kpi: number, sparkline; breakdown: bars, donut, pie; trend: area, line, columns) and optional `filters`. The spec takes an optional `theme` color (the same filters as the assistant tools; `findingsOnly` is always added by the app). Each number drills down into the Threads explorer.
```json
{ "title": "Critical risk", "spec": { "version": 1, "widgets": [
  { "id": "open-crit", "type": "kpi", "metric": "open", "filters": { "severity": "critical" } },
  { "id": "trend", "type": "trend", "weeks": 12 }
] } }
```

### Validation and limits
One strict parser (`parseDashboardDraft` in `packages/domain`) is used by the Lambda tool, the client before saving and when reading rows, and the tests. It rejects unknown keys and widget types, options that do not belong to the type, bad enums, out-of-range numbers (never clamped), more than 12 widgets, duplicate ids, titles over 80 characters or with control characters, and specs over 16,384 characters. Limits: 20 dashboards per user, 12 widgets per dashboard, 80-character titles.

### Who can do what
Policies and triggers in `migrations/20260111000000_dashboards.sql`:
| Rule | Enforced by |
| --- | --- |
| Read your own dashboards and published ones | RLS select policy |
| Create, update and delete only your own (auditors included) | RLS insert, update and delete policies |
| At most 20 dashboards per owner | BEFORE INSERT trigger (errcode 54000) |
| 1 to 12 widgets, stored spec at most 32,768 characters | check constraint |
| Only admins publish, only their own; admins can unpublish anyone's | BEFORE UPDATE trigger and `unpublish_dashboard()` (errcode 42501) |

The client talks to `public.dashboards` through the data API; there is no Lambda route and no SAM change for saving.

### Demo mode
The assistant answers a dashboard request with a deterministic sample proposal (open critical KPI, weekly trend, noisiest scanner, backlog by age) and supports a few refinements ("add a weekly trend", "remove the table"). Saving writes to an in-memory store labelled "Sample"; nothing leaves the browser and no model is called.

### Not verified
Live Bedrock behavior of `propose_dashboard` with the chosen model (tool use, retries after a rejected spec), the preview in a real browser and with a screen reader, and the migration's policies on a deployed backend.

## Chat assistant
The **Assistant** button in the top bar opens a chat panel on every page. Anyone who can read the data can use it (viewers, auditors and admins). It answers questions such as "Which critical findings were merged and are still unresolved?", "Which scanner is the noisiest?" or "What evidence can I show an auditor for SOC 2?", and explains how to use the app ("How do I connect GitHub?"). Answers link to the matching Threads, Metrics, Insights or Developers view. It never changes data, settings or GitHub. It can propose a dashboard for the Metrics page, but only a click on **Save to Metrics** stores it (see [Dashboards](#dashboards)).
How it works: a second Lambda, `ChatFunction`, runs a bounded Bedrock Converse tool loop (`ConverseStream`). The model does not see the database. It calls nine tools (metrics summary, thread search, thread detail, tool aggregates, developer tracking, latest insights, app help, link builder, dashboard proposal) that run over the rows the caller can read, and every number in an answer comes from a tool result. The tool executor lives in `packages/domain/src/chat` and is shared with the demo responder.
- **Model**: the one chosen in Admin under AI analysis (default Amazon Ergo 1.0). Ergo's `ConverseStream`, tool use and prompt caching are unverified until the first live test. If it misbehaves, pick a Claude or Nova model in Admin; no redeploy is needed.
- **Guardrails**: every model call and every tool result is checked, see [Guardrails](#guardrails). A blocked turn shows "Blocked by guardrail".
- **Quota**: 30 messages per user per UTC day by default. An admin changes it under **Assistant** in Admin (1 to 500). Deleting a conversation does not give messages back.
- **Global ceiling**: all users together may send 1,000 messages per UTC day by default (`app_config.chat_global_daily_limit`, 1 to 10,000, set under **Assistant** in Admin). The reservation takes one unit from a shared daily counter in the same atomic step as the per-user quota; when the ceiling is reached the route answers 429 `capacity_exceeded` and nobody can ask until 00:00 UTC. Only admins can write that column (column grant, `migrations/20260121000000_chat_global_cap.sql`).
- **Refunds**: a failed turn gives its user and global quota back only when no model tokens were billed: it failed before the first model call, or Bedrock refused the call up front (`model_access_denied`, `throttled`, invalid request). Any failure after a model call ran (`model_error`, `invalid_tool_use`, `turn_limit`, a failed tool-result guardrail check, an empty answer) keeps the use. A guardrail-blocked turn also keeps it. Set an AWS Budgets alarm on Bedrock as a second line of defence.
- **Retention**: conversations and messages are kept 30 days (expired rows are hidden by RLS and purged daily by the `ChatCleanup` schedule). Users can delete their own conversations.
- **Streaming**: the answer arrives as it is written. The client reads the stream when the browser supports it and otherwise reads the whole response.
- **Demo mode**: answers are templated from the sample data, labelled "Sample answer (no model call)", and the limit works in memory. Bedrock is never called from the browser.
### Route
`POST {ChatFunctionUrl}/chat/message` with `Authorization: Bearer <session token>` and body `{message: string (1 to 2000 chars), conversationId?: uuid, draft?: {title, spec}}`. `draft` is the dashboard the user is refining; it is validated with the same strict parser as the tool (an invalid draft is a 400 `invalid_request`), appended to the guarded question and never stored. A successful answer is `application/x-ndjson`, one JSON event per line: `meta` (conversation id and quota), `tool` (which tool is running), `dashboard` (a validated dashboard draft, sent only after the guardrail passed the tool result), `delta` (answer text), `followups` (up to 3 suggested questions), `done` (message id, token usage, quota) or a terminal `error` (`model_access_denied`, `throttled`, `model_error`, `invalid_tool_use`, `turn_limit`, `internal_error`). Failures before streaming are one-line JSON: 400 `invalid_request`, 401 `unauthorized`, 403 `forbidden` (the read gate refuses the account), 404 `not_found`, 405 `method_not_allowed`, 429 `quota_exceeded` (with `used` and `limit`) or `capacity_exceeded` (global ceiling), 503 `ai_unavailable`, 500 `internal_error`.
### Why a separate streaming function
`InvokeMode: RESPONSE_STREAM` is set per Function URL and needs a differently wrapped handler. Switching the existing `GithubSyncFunction` URL would change the response contract of the webhook, connect, sync and AI routes, so streaming lives in its own function and URL. Both bundles are built from the same `functions/github-sync/src` (`npm run build:function` writes `dist/` and `dist-chat/`). A second function adds no fixed cost and Lambda response streaming has no extra per-request fee.
### SAM, IAM and database changes
- `ChatFunction` (Node.js 22, arm64, 512 MB, 120 s) with a Function URL (`AuthType: NONE`, `RESPONSE_STREAM`, CORS for `AppOrigin`, `CustomOrigin` and the optional `LocalOrigin` (empty in production), `POST` only). Auth is the bearer token checked with `whoami`, as in the sync function. Output `ChatFunctionUrl`. Parameters: `LocalOrigin` and `ChatReservedConcurrency` (see below).
- Its role has only `amplifygen3:Connect` and `bedrock:InvokeModelWithResponseStream` on the same 14 inference profiles and foundation models as the sync function. It has no SSM access and no GitHub secrets. `GithubSyncFunction` gains only the `ChatCleanup` schedule (`rate(1 day)`).
- Tools read through the caller's own session, so row-level security decides what the assistant can see. Writes use `service_role` with the user id from the verified token.
- `migrations/20260108000000_chat_assistant.sql`: `app_config.chat_daily_limit`, `chat_conversations`, `chat_messages` (owner-only read, owner can delete conversations, no client writes), the quota counter `chat_quota`, and the functions `chat_reserve_message`, `chat_release_message`, `chat_purge_expired` (service role only), `chat_usage` (caller) and `chat_usage_admin` (admins).
### Cost
Lambda cost is billed per GB-second only while a turn runs. The real cost is Bedrock tokens. With Ergo at $1.10 per 1M input tokens and $3.30 per 1M output tokens, a turn with three tool iterations is about 18k input and 4.5k output tokens, roughly $0.035. At 30 messages a day that is at most about $1 per active user per day. This is an estimate; measure it with `chat_messages.input_tokens` and `output_tokens` (also summed in Admin under **Assistant**).
### Privacy
The model receives the question, the last 12 text messages of the conversation and tool results. Tool results are numbers and thread summaries; masked comment text (credentials replaced with `[REDACTED]`, up to 1,500 characters per comment) is sent only when a tool reads a thread, and the system prompt tells the model to treat it as untrusted data. Stored: questions and answers, with model id and token counts. Never stored or logged: prompts, tool results and comment text. Links in answers are shown only if they point to an app page or to `github.com`; raw HTML and images are not rendered.
### Deploy and build constant
Deploy the backend first so the migration is applied, then `npm run build:function`, then `sam deploy` with the same `--parameter-overrides` as before. Read the `ChatFunctionUrl` stack output and set it for the SPA build:
```bash
aws amplifygen3 var set VITE_CHAT_URL <ChatFunctionUrl> --env production   # then redeploy the SPA
```
Without `VITE_CHAT_URL` the Assistant button is hidden in backend mode; demo mode is unaffected. Enable access to the chosen model in the Bedrock console as described above. Live Bedrock streaming, the Function URL CORS from a browser and screen-reader behavior have not been tested yet.
## Deploy
Production is the Amplify app `findingtrail`, `us-east-1`, connected to `github.com/danf22/findingtrail`:
- **Push to `main`**: Amplify applies pending `migrations/` and then builds and publishes the SPA. Pull requests from forks never deploy (`--deploy-on-fork-pull-request disable` on both environments).
- **Manual deploy** of the local checkout: `aws amplifygen3 deployment create --app findingtrail --env production`.
- **Sync Lambda**: deployed separately with SAM, see [GitHub sync, step 3](#3-deploy-order).
Build settings (stored in the app and in `amplify.jsonc`): install `npm install --no-audit --no-fund`, build `npm run build`, output directory `dist`. The SDK requires Node >= 22.12.
To create the app from scratch in another account:
```bash
export AWS_REGION=us-east-1
aws amplifygen3 create --git https://github.com/<owner>/<repo>   # reads amplify.jsonc and creates the backend
aws amplifygen3 env edit --app findingtrail --env preview --deploy-on-fork-pull-request disable
git push origin main                                             # first deployment applies the migrations
aws amplifygen3 backend seed --app findingtrail --env production # optional demo data
```
The free plan pauses an unused backend after 7 days; resume it with `aws amplifygen3 backend resume`.
## GitHub sync
The admin connects the app to GitHub through a read-only GitHub App, then chooses in the **Admin** screen which repositories to track. Nothing is read from a repository until it is included. Demo data keeps working: the seeded repos are marked `source='demo'`, are shown by default, and are hidden with the **Show demo data** switch once real data exists.

Architecture: the SPA calls the `github-sync` Lambda (`functions/github-sync`, deployed with SAM, Function URL) with the signed-in user's token. The Lambda checks `whoami().is_admin`, then talks to GitHub as the App and writes to the backend as `service_role`. GitHub webhooks hit the same URL at `/webhook` and are authenticated only by the `X-Hub-Signature-256` HMAC. A scheduled run (`rate(6 hours)`) reconciles included repos. Amplify has no documented way to give a backend secret to a SAM Lambda, so the three App secrets live in SSM Parameter Store as SecureString parameters (standard tier, no fixed monthly cost; do not use Secrets Manager). `aws amplifygen3 var set --secret` does not apply to them.

### 1. Create the GitHub App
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

### 2. Store the secrets in SSM
You run these (they write to AWS). Use the region of the Lambda:
```bash
export AWS_REGION=us-east-1
PREFIX=/aikido-pr-insights/production/github
aws ssm put-parameter --type SecureString --name $PREFIX/app-id --value "<app id>"
aws ssm put-parameter --type SecureString --name $PREFIX/private-key --value file://key.pem
aws ssm put-parameter --type SecureString --name $PREFIX/webhook-secret --value "<webhook secret>"
```
Delete `key.pem` locally afterwards. Add `--overwrite` to rotate a value.

### 3. Deploy order
```bash
aws amplifygen3 deploy --env production                 # backend and migrations (includes the AI migration)
aws amplifygen3 backend info --env production           # BackendUrl, PublishableKey, BranchArn
npm run build:function                                  # bundles functions/github-sync/dist/index.mjs
sam deploy --template-file functions/template.yaml --stack-name aikido-github-sync --capabilities CAPABILITY_IAM \
  --parameter-overrides BackendUrl=<url> PublishableKey=<key> BranchArn=<arn> GithubAppSlug=findingtrail
aws amplifygen3 var set VITE_GITHUB_SYNC_URL <FunctionUrl> --env production   # FunctionUrl is a stack output
aws amplifygen3 deploy --env production                 # rebuild the SPA so it knows the Function URL
```
The chat assistant adds `ChatFunction` to the same stack and needs `VITE_CHAT_URL` (see [Chat assistant](#chat-assistant)). Order for the AI analysis: deploy the backend first so the migration is applied, then `npm run build:function`, then `sam deploy` reusing the existing parameter values (pass the same `--parameter-overrides`; `AnalysisScheduleExpression` has a default), then enable model access in the Bedrock console and press **Test model** in Admin.
Then set the GitHub App webhook URL to `<FunctionUrl>webhook`. Pass `AppOrigin=https://findingtrail.amplify.app` and `CustomOrigin=https://findingtrail.app` (the defaults) so the Function URL CORS allows the SPA. These commands were run for production. If the backend was paused (free plan, 7 days idle), resume it with `aws amplifygen3 backend resume` before using Admin.

### Abuse limits on the Function URLs
Both Function URLs are `AuthType: NONE`, so anyone can send requests. A webhook with a bad signature is answered 401 and only logged (`webhook_rejected`); it writes nothing to the database. `functions/template.yaml` adds CloudWatch alarms per function (5-minute window): an invocation spike (`SyncInvocationAlarmThreshold`, default 500, and `ChatInvocationAlarmThreshold`, default 200), any throttle, and 5 or more errors. Set `AlarmTopicArn` to an SNS topic to be notified of throttles and errors; the invocation spike alarms only change state in the console and do not notify. Without a topic, no alarm notifies.
`SyncReservedConcurrency` and `ChatReservedConcurrency` set reserved concurrency (empty by default, meaning none; a value must be 1 to 9999, because 0 would throttle the function entirely). Lambda requires the account to keep at least 10 unreserved executions. The production account currently has a total quota of 10, so no reservation is accepted until you raise the quota (Service Quotas, Lambda, "Concurrent executions"). After that, for example, `SyncReservedConcurrency=5 ChatReservedConcurrency=10` needs a quota of at least 25.
### 4. Use it
Admin opens with the guides and a **Latest AI runs** card (status, time, model and outcome of the latest analysis and reply classification); every detailed panel below (GitHub connection, repository table, sync, scanner tools, AI analysis and assistant settings) sits under **Advanced options**, closed by default and remembered per browser. First-time setup can follow the **Set up your repositories** guide at the top of Admin (connect, choose repositories, import history, classify replies, generate analysis). **Add repositories** opens a guided flow to track more repositories later, from the installation or any public repository (several at once, by name or URL), and imports only the new ones; its last step, **Classify and analyze**, classifies the new replies and generates a fresh analysis. The setup guide reopens its Classify replies step while replies are unclassified (replies the guardrail refused do not count) and asks for a new analysis after a classification. The manual steps: sign in as an admin, open **Admin**, press **Connect GitHub**, install the App on the account and return to the app. Press **Sync repository list**, tick the repositories to track, then **Run backfill**. Repos the App can no longer see show "No access" and cannot be included. A public repository that GitHub answers 404 for (deleted or made private) is marked "No longer public" on its next sync (`access_state='not_public'`): it is no longer synced, its stored data stays, and adding it again as a public repo once it is public turns sync back on. Under Settings, the **Scanner tools** table lets you enable or disable each tool (Aikido, Snyk, Wiz Code, SonarQube Cloud, Dependabot) and edit its bot login pattern (a regular expression). Dependabot is off by default. Parser rules stay per tool in the stored config (`app_config.tools`) and are not edited in the UI. Without `VITE_GITHUB_SYNC_URL` the Connect button is disabled and the rest of the app, including demo data, is unaffected. Under **AI analysis** (admin only) you choose the model and max tokens, test it, classify replies, generate insights and toggle the scheduled analysis. A backfill that runs out of time stops with a "paused" message; run it again to continue.

### Multi-tool migration and production backfill
`migrations/20260104000000_multi_tool.sql` adds `threads.tool` (`not null default 'aikido'`) and `app_config.tools` (jsonb; null means the code defaults, and the legacy `bot_pattern` and `parser_rules` still feed the Aikido tool). The column default already tags every existing production row as `aikido`, so no data migration is needed. To re-derive threads for other tools from comments already stored, run a backfill from the Admin screen.
### Re-parse stored threads
After a parser change, recompute `finding_type` and `severity` of stored SonarQube, Snyk, Wiz and Dependabot threads with a direct invocation (IAM only; the Function URL does not expose it). SonarQube, Snyk and Wiz are parsed from the stored comments; Dependabot reads each PR from GitHub. A run near the Lambda deadline answers `partial` with a `next` cursor; pass it back until `next` is null:
```bash
FN=$(aws cloudformation describe-stacks --stack-name aikido-github-sync --query "Stacks[0].Outputs[?OutputKey=='FunctionName'].OutputValue" --output text)
aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out --cli-read-timeout 0 \
  --payload '{"source":"findingtrail.admin","task":"reparse","input":{}}' /tmp/reparse.json && cat /tmp/reparse.json
# then: "input":{"next":{"tool":"dependabot","offset":200}} with the cursor from the answer
```
`input.tools` limits the run, for example `["dependabot"]`.
## GitLab
FindingTrail also reads the comments that scanner bots leave on GitLab merge requests, from gitlab.com or a self-managed instance. They become the same threads, metrics, AI analysis and dashboards as GitHub comments.

- **Connect:** under Admin → Advanced options → **GitLab connection**, enter the GitLab address (default `https://gitlab.com`) and an access token (personal, group or project) with **only the `read_api` scope**. The sync function checks it against GitLab (`GET /user`), refuses a token with the `api` scope, and stores it as an SSM SecureString parameter `<SsmPrefix>/gitlab-token`; the database keeps only the host and the token's account name. The Lambda role gets `ssm:GetParameter` and `ssm:PutParameter` on that one parameter.
- **Choose projects:** **Load GitLab projects** lists the projects the token is a member of (not included); tick them in the repository table, or use **Add repositories → A GitLab project** to pick from the list or paste project URLs. A GitLab project is stored as `host/group/project` (for example `gitlab.com/acme/api`), so it never collides with a GitHub `owner/repo`.
- **Sync:** the backfill and the 6-hourly reconcile read merge requests updated since the project's cursor, oldest first, and all their discussions. A discussion on the diff (`DiffNote`) is an inline thread with its resolution (resolved, resolved by); every other note is a conversation comment; system notes are skipped. Bots are told apart by GitLab's `bot` flag and by the scanner login patterns in Admin. A project GitLab answers 404 for becomes "No access" and keeps its data.
- **Routes** (admin unless noted): `GET /gitlab/status` (admins and auditors), `POST /gitlab/connect`, `POST /gitlab/projects/sync`, `POST /gitlab/projects`. Migration `20260119000000_gitlab.sql` adds `repos.provider_project_id` and the GitLab host and account to `app_config`.
- **Not built yet:** GitLab webhooks (changes arrive with the next scheduled sync), one token per project or group, and outdated diff discussions (always shown as current).
- **Not verified:** the comment formats of scanner bots on GitLab. The parsers were verified on GitHub comments; GitLab bot logins are set per instance, so adjust the login patterns in Admin if a bot is not recognized. Tested with recorded API shapes, not against a live GitLab project yet.

## Names kept until after the hackathon
These identifiers still use the old product name and are intentionally unchanged, so nothing deployed breaks. Do not rename them before the hackathon ends:
- Lambda stack name `aikido-github-sync`
- (The GitHub App was renamed: its slug is now `findingtrail`)
- SSM parameter prefix `/aikido-pr-insights/production/github`
- The browser localStorage key
- The local directory name (the repository is now danf22/findingtrail)
## Create users

Sign-up is closed. Create every user. The password needs at least 12 characters (`minPasswordLength`):

```bash
printf %s "$PW" | aws amplifygen3 backend user create --email <email> --env production
```

Make a user an admin:

```bash
id=$(aws amplifygen3 backend user get --env production --email <email> --query Id --output text)
aws amplifygen3 db query "insert into public.admins (user_id) values ('$id')" --env production
```

Every user must enroll an authenticator app (TOTP) on first sign-in and save the 10 backup codes shown once.

Let a viewer skip MFA (it is ignored for admins):
```bash
id=$(aws amplifygen3 backend user get --app findingtrail --env production --email <email> --query Id --output text)
aws amplifygen3 db query "insert into public.mfa_exempt_users (user_id, note) values ('$id', 'demo account')" --app findingtrail --env production
```
Grant the read-only admin (auditor) role. An auditor sees the whole Admin screen and the admin-only reads (`audit_log`, assistant usage) but changes nothing; a user listed as both admin and auditor is treated as an admin:
```bash
id=$(aws amplifygen3 backend user get --app findingtrail --env production --email <email> --query Id --output text)
aws amplifygen3 db query "insert into public.auditors (user_id, note) values ('$id', 'read-only admin')" --app findingtrail --env production
```
An account an admin creates at another domain reads data only once it is a member (every account that existed when sign-up opened was added):
```bash
aws amplifygen3 db query "insert into public.members (user_id, note) values ('$id', 'invited')" --app findingtrail --env production
```
Revoke it with `delete from public.auditors where user_id = '<id>'`. The table has no grants to `authenticated` (migration `20260110000000_auditor_role.sql`).
Remove the exemption with `delete from public.mfa_exempt_users where user_id = '<id>'`. The table has no grants to `authenticated`, so no signed-in user can read or change it.

## Seed demo data

```bash
aws amplifygen3 backend seed --env production
```

Deployments never run `seed.sql`. The statements are idempotent: running the seed twice does not duplicate rows (verified locally with `local backend seed`).

## Verify

```bash
aws amplifygen3 db lint --env production --fail-on error
aws amplifygen3 migration list --env production
aws amplifygen3 db query "select column_name from information_schema.columns where table_schema='auth' and table_name='user'" --env production
```

The last query confirms that `twoFactorEnabled` exists on `auth."user"`. The app reads that flag from the sign-in response and `getSession()`, not from SQL. No database function depends on it (an earlier `private.mfa_ok()` gate was dropped because SQL cannot read the column). Then sign in to https://findingtrail.amplify.app with an admin user, complete TOTP enrollment, and open the explorer, a thread, the dashboard and the CSV export; the export should add a row visible to admins in `audit_log`.

## Verification status
Verified in production (https://findingtrail.app, also served at https://findingtrail.amplify.app):
- Deployments from `main`, all migrations applied, `/health` 200, demo seed loaded.
- Sign-in with mandatory TOTP in a browser and the admin role.
- Self sign-up: on the local stack, @gmail.com, a look-alike `@amazon.com.evil.io` and an unverified @amazon.com account read no rows; after its emailed link was opened, the @amazon.com account read data as an auditor. In production, a non-Amazon sign-up got `can_read: false`, no threads, and 403 from the chat Lambda. A full sign-up with a real @amazon.com mailbox in production is not verified yet.
- GitHub App install and webhook (`ping` delivered and accepted with a valid signature), repository list, public repositories outside the installation, backfill of real repositories (Aikido, Wiz, Snyk, SonarQube Cloud comments).
- Amazon Bedrock with Amazon Ergo 1.0: model access enabled, IAM simulated for the Lambda role, a successful insights run (11,286 input and 12,507 output tokens, 30 s) and a reply classification run (150 threads, 54 s). Measured cost: about $0.05 per insights run and $0.11 per 150 classified threads.

- Bedrock guardrails are covered by mocked-request tests and template tests only. The live test is pending (see [Guardrails](#what-is-not-verified)).
- Cost of false positives, the executive report and its PDF (checked with a generated A4 PDF), the dashboard editor and the dashboard builder on Metrics: unit and UI tests, and screenshots of the demo build; the migrations for cost and GitLab are applied in production.
- Sign-in and the assistant on the custom domain https://findingtrail.app, and the app rendering in Safari, checked by the owner.
- GitLab: the connect, project and sync routes are deployed and answer in production, and the sync is covered by tests built on GitLab's documented API shapes. The owner then connected a live GitLab project in production and its sync runs without errors, but that project has no scanner comments yet, so no GitLab thread has been parsed.

Not verified: scanner comments read from a live GitLab project, the weekly scheduled analysis (off by default), `verifyBackupCode` against the real backend, lockout and rate-limit messages, 360 px layouts on a phone, and `db lint` on the deployed database.
## Judge access
Judges create their own account with an @amazon.com email:
1. Open https://findingtrail.app and choose **Create an account with your @amazon.com email** (or **Sign in**, then the same link).
2. Enter a name, your @amazon.com address and a password of at least 12 characters.
3. Open the confirmation link that arrives by email (check the spam folder). It signs you in.
4. Set up an authenticator app (TOTP) and save the backup codes: two-step verification is required for every account.

Until the address is confirmed, the account sees a "Check your inbox" screen and no data. The backend sends at most 100 auth emails per day from a shared no-reply address; **Send the link again** is enabled after 60 seconds.

A verified @amazon.com account is a read-only admin (`auditor`). It can browse threads, metrics, Insights and Developers, export CSV, and open the Admin screen to see the GitHub connection and installations, repositories (access, last sync, included state), sync state, scanner tools and patterns, the demo data setting, AI model, max tokens, schedule and run history, the guardrail id and version, and the assistant quota and usage. The Admin screen shows a "Read-only access" banner and has no action buttons: no include toggles, Remove, add public repository, Connect GitHub, sync, backfill, saves, Test model, Classify replies or Generate analysis, and no label corrections or quota changes. The database and the Lambda enforce it too: `is_admin()` is unchanged, so every write policy and admin RPC still refuses the account, and the Lambda answers 403 to every POST route for it. Every account, judges and admins included, must use TOTP. The rules are in `private.can_read()`, `private.is_auditor()` and `public.whoami()` (migration `20260114000000_amazon_signup.sql`); the client gate is in `src/auth/authClient.ts` and the policy note in `src/config/auth.ts`.

Without an @amazon.com address, the **Live demo** button on the product page opens the whole app on synthetic data in the browser, with no account.
