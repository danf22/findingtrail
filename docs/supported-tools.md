# Supported tools: details

The full tool table (with the repositories each parser was verified against), the severity rules and how tools are handled. The README has the short table.

| Tool | Status | What is parsed | Verified against |
| --- | --- | --- | --- |
| Aikido | Verified | Inline findings (type, severity) and conversation comments | encoredev/encore, codeforamerica/vita-min, Aikido-demo-apps/vulnerable-demo-app-1, danf22/SanantonioAWS, and 19 more public repositories added on 2026-12-16 whose pull requests carry comments by `aikido-pr-checks[bot]` (findings) or `aikido-autofix[bot]` (AutoFix PRs, stored as type `autofix`), for example StackOneHQ/defender, XTM-One-Platform/xtm-one, VisioLab/cash-register-api, honestbank/terraform-aws-subnet and quiltt/quiltt-sdks |
| Wiz Code | Verified | Inline findings and the summary comment; bot logins are per tenant, so set the login pattern in Admin | m0n7i-Labs/insecure-java-app, mrichardson-wiz/juice-shop |
| Snyk | Verified | Summary comment with counts per engine; Merge Risk reviews are stored as upgrade risk, outside the finding metrics | elise-jones-snyk/juice-shop, z4ce/node-goof1, SherfeyInv/nx, didik-snyk/nodejs-goof, Astainba/juice-shop, snyk-playground/juice-shop, stack-spot/citron-navigator |
| SonarQube Cloud | Verified | Quality Gate summary only: type and severity from the failed conditions | AntaresSimulatorTeam/antares-datamanager-back, suitenumerique/meet, ansible/ansible-ui, thkruz/keeptrack.space, OneCommunityGlobal/HGNRest, ddev/ddev-intellij-plugin, timothe/demo-java-security |
| Dependabot | Verified | The bumps listed in the PR description, matched against the GitHub Advisory Database. Off by default | ansible/ansible-ui, suitenumerique/meet, extensionchecker/extensionchecker-site, codeforamerica/vita-min, awslabs/aws-healthomics-tools, thkruz/keeptrack.space, SherfeyInv/nx, plus 7 other repositories (695 threads) |
| AWS Continuum | Verified against public personal repositories, with outcomes | One thread per fix PR: severity from the PR description, type SAST. Resolved when the PR is merged | ashwin-pc/pi-web, joyanta79/miso-food-classifier-pipeline, zenttic-aws/sample-host-openclaw-on-amazon-bedrock-agentcore, StockPilotProject/StockPilotBackend, rohan-harness/doc-ingest-service, rohan-harness/user-service, dennisasilva/iam-customer-managed-pipeline (274 PRs; see below) |

AWS Continuum, read-only check of production on 2026-12-16: 274 threads, one per pull request, from eight public repositories. All eight are personal repositories with 0 stars (one is a fork), not customer teams.

| Repository | PRs | Merged | Closed unmerged | Open |
| --- | --- | --- | --- | --- |
| zenttic-aws/sample-host-openclaw-on-amazon-bedrock-agentcore | 60 | 58 | 2 | 0 |
| joyanta79/miso-food-classifier-pipeline | 68 | 19 | 0 | 49 |
| ashwin-pc/pi-web | 50 | 0 | 49 | 1 |
| StockPilotProject/StockPilotBackend | 39 | 0 | 0 | 39 |
| dennisasilva/iam-customer-managed-pipeline | 36 | 4 | 0 | 32 |
| schumasc/s2n-tls | 12 | 0 | 0 | 12 |
| rohan-harness/doc-ingest-service | 8 | 0 | 0 | 8 |
| rohan-harness/user-service | 1 | 0 | 0 | 1 |
| Total | 274 | 81 | 51 | 142 |

How to read these numbers:
- They show that FindingTrail can measure the outcome of Continuum fix pull requests with real data. They do not show how Continuum performs for teams, and they are not evidence of Continuum quality.
- Outcomes came in batches. All 60 zenttic PRs were created on one day (2026-10-23) and 39 of them were merged within one clock hour. Of the 49 pi-web closures, 42 fall in one hour on 2026-10-28 and 6 in one hour on 2026-12-14. The median time to merge across the 77 merged PRs (about 11.6 hours) mostly reflects one person merging in a batch. It is not a review time and should not be quoted as one.
- Severity from the PR description: critical 19, high 19, medium 45, low 182 and unknown 9. The 9 unknown PRs use the repository's own commit-style titles and a free-form body without the risk assessment block. The parser reads severity only from the `Severity:` line and does not guess.
- The Insights AI report of 2026-12-16 rates Continuum "high", from zero false positives among 51 classified replies and a 61.4% merge rate among decided PRs. That rating rests on a few test repositories. It is shown only as an example of the report.
- Not verified: Continuum in team or customer settings, and a Continuum PR in a repository with real review practice. The beta bot `continuum-beta-iad[bot]` is read like the main bot (same description format), but it was seen in one forked repository only (12 open PRs, none merged or closed). Severity stays unknown for Continuum PRs without a risk block.

The "Verified against" repositories are the public GitHub repositories tracked in production today. The same parsers read GitLab merge request comments. On GitLab, a scanner that comments as a normal user (Snyk posts as `snyk`, and as a project service account for Merge Risk) must be added by exact username under Admin → Advanced options → **GitLab scanner accounts**; see [GitLab](gitlab.md#scanners-that-comment-as-a-normal-user). Parsed on GitLab: the Snyk "checks have passed" and Merge Risk comments were run through the parser from real public comments; the Snyk "checks are incomplete" comment is read as `scan_error` (a non-finding) when no engine lists issues, and like a failed scan when one does (the second case is tested with synthetic text only). In production, after an admin listed two Snyk accounts as GitLab scanner accounts (`snyk`, and the project service account `service_account_project_2090…` that posts Merge Risk comments), the public project gitlab.com/ternandsparrow/paratoo-fdcp holds 401 Snyk threads: 307 `scan_passed`/`info`, 88 `upgrade_risk`/`info`, 3 `dependencies`/`critical` and 3 `dependencies`/`medium`. The public project gitlab.com/snyk-fixtures/scm-ingress-blackbox-testing holds 1 `scan_error`/`info` thread (14 comments). So 6 real findings with a severity were read from GitLab, all Snyk dependency findings in one public project; the other 396 threads are non-findings. Other tools were not checked on GitLab.

Only the comment formats observed in those repositories are parsed. Summary comments from Snyk, SonarQube Cloud and Wiz carry counts, not individual findings.

How severity is derived when the comment has no severity label:

- **Aikido:** an AI code review comment has no bold title and no severity badge. It is recognized by an `AI Reasoning` section, or by a plain sentence followed by a `Feedback` block, and gets severity `info`.
- **SonarQube Cloud:** a failed rating condition maps its letter the way SonarQube defines it (E critical, D high, C medium, B low); Security Hotspots count as medium SAST; a gate that failed only on coverage or duplication is `info`. "The last analysis has failed" is a scan error, not a finding.
- **Snyk:** a `Merge Risk` badge rates how likely an upgrade is to break the build, not a vulnerability, so it becomes `upgrade_risk` (info) and is left out of the finding metrics.
- **AWS Continuum:** the PR description carries a `## Risk assessment` heading followed by a line `**Severity: High**` (Critical, High, Medium or Low, any case). That level is the severity and the type is always `sast`. A missing heading, a missing line or any other word gives `unknown`. Only the first 4096 characters are read, and the text is never executed.
- **Dependabot:** the Lambda reads the packages and versions from the PR description (or title) and asks the GitHub GraphQL API (`securityVulnerabilities`, filtered by the ecosystem from the `dependabot/<ecosystem>/...` branch) which advisories the update fixes. The highest fixed advisory sets the severity (type `dependencies`); an update that fixes none is a routine `dependency_update` outside the finding metrics. When the lookup fails, the thread keeps unknown severity.

## How tools are handled

- **Tool filter**: the explorer filter bar and the URL carry a `tool` filter. The dashboard has a "By tool" panel.
- **CSV**: the export has a `tool` column.
- **Threading**: an inline thread is rooted at a scanner comment and belongs to that tool. There is one conversation thread per PR and tool. A comment from a non-bot author goes to the latest preceding tool thread (a comment can belong to only one thread). Continuum is the exception: it posts no comments, so the sync lists the repository's pull requests and opens one `pull_request` thread per PR opened by `aws-continuum[bot]`, with the PR description as its first comment. Its id is `repo#pr:pull_request:continuum`, and it is resolved when the PR is merged (a closed PR that was not merged stays open and counts as rejected). Thread ids are `repo#pr:inline:<rootId>`, plus `repo#pr:conversation` for Aikido (so existing ids stay valid) or `repo#pr:conversation:<tool>` for the other tools.
- **`scan_passed`**: summaries that report a passing scan get the type `scan_passed`. Like `zen_update`, it is excluded from findings.
- **Admin**: Settings has a Scanner tools table to enable or disable each tool and edit its bot login pattern.
- **Stored values**: the role value `aikido` and `resolved_by_kind = 'aikido'` are kept as the generic "scanner bot" value (no data migration). The UI shows the tool name.
