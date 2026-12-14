# Security assessment

Date of the scans: 2026-12-14. Repository: `danf22/findingtrail` (public).

This page lists what was scanned, what each tool found, how each finding was triaged, what was fixed and what is still open. Related documents: [OWASP API review](owasp-api-review.md) and [code metrics](code-metrics.md).

## Methodology and tools

| Tool | Version | What it checked |
| --- | --- | --- |
| Trivy | 0.77.0 | Filesystem scan with the vulnerability, secret and misconfiguration scanners, severities LOW to CRITICAL. Skipped `node_modules`, `dist`, `.git` and `.agents`. `trivy config .` was also run and returned the same two misconfigurations. |
| Semgrep | 1.189.0 | Static analysis of `src/`, `packages/` and `functions/` with the registry packs `p/typescript`, `p/security-audit`, `p/secrets` and `p/owasp-top-ten` (156 rules, 242 files, metrics off). `--config auto` refuses to run with metrics off, so explicit packs were used. |
| npm audit | npm 11.2.0 (Node v23.6.1) | Production dependencies (`--omit=dev`) and the full tree. |
| CLOC | 2.12 | Lines of code by language. See [code metrics](code-metrics.md). |
| Lizard | 1.26.1 | Cyclomatic complexity and function length. Fresh run on 2026-12-14: 2,171 functions, average CCN 2.9, 68 flagged. Commands and details in [code metrics](code-metrics.md). |
| Manual review | n/a | OWASP API Security Top 10 (2023) review of commit `e0083f3`, read-only and static. See [OWASP API review](owasp-api-review.md). |

Semgrep and Lizard were installed with pip in a temporary virtual environment outside the repo. Nothing was added to the project's dependencies. Raw tool output was kept outside the repo and is not committed.

## Results per tool

| Tool | Critical | High | Medium | Low | Notes |
| --- | --- | --- | --- | --- | --- |
| Trivy vulnerabilities | 2 | 0 | 3 | 0 | 5 findings (2 Critical, 3 Medium) in `package-lock.json`, from vitest and its dependencies. Trivy counts one entry per CVE and package |
| Trivy secrets | 0 | 0 | 0 | 0 | No secrets found |
| Trivy misconfigurations | 0 | 0 | 0 | 2 | The same check (AWS-0125) reported on two functions in `functions/template.yaml` |
| Semgrep (ERROR / WARNING) | n/a | n/a | n/a | n/a | 3 ERROR and 1 WARNING, all in test files. Semgrep reports ERROR/WARNING, not the Critical-to-Low scale |
| npm audit, `--omit=dev` | 2 | 0 | 1 | 0 | 3 advisories (2 Critical, 1 Medium) on the same vitest chain. npm audit counts one advisory per package, so its total is lower than Trivy's |
| npm audit, full tree | 2 | 0 | 1 | 0 | Same 3 advisories (tinypool, vitest, @vitest/mocker) |
| OWASP API manual review | 0 | 0 | 5 | 1 Low-Medium, 12 Low or Info | 18 findings (F1 to F18), see below |

Counts for the manual review: F1 to F5 are Medium, F6 is Low-Medium, F7 to F15 and F17 are Low, F16 and F18 are Info.

## Findings and triage

Triage values: Real, Dev-only, Test fixture, False positive.

| # | Finding | Source | Triage | Reason |
| --- | --- | --- | --- | --- |
| 1 | tinypool 1.1.1, CVE-2026-104848 (Critical, prototype pollution leading to code execution) | Trivy, npm audit | Dev-only | Transitive dependency of vitest, a devDependency. Not in the browser build or the Lambda bundles. npm lists it in the `--omit=dev` tree because `better-auth` pulls in vitest. Fixed in tinypool 2.1.1. |
| 2 | tinypool 1.1.1, CVE-2026-104849 (Critical, prototype pollution gadget to code execution) | Trivy, npm audit | Dev-only | Same chain as finding 1. Fixed in tinypool 2.1.2. |
| 3 | @vitest/mocker 3.2.7, CVE-2026-112949 (Medium, XSS in mock module URL) | Trivy | Dev-only | Applies to the vitest dev server and mocker only. |
| 4 | vitest and @vitest/mocker 3.2.7, CVE-2026-84373 (Medium, file read through path traversal in the HMR WebSocket) | Trivy, npm audit | Dev-only | Needs a running vitest dev server. The project runs tests in single-run mode only. |
| 5 | AWS-0125, X-Ray tracing not enabled (Low), `functions/template.yaml` lines 192 and 312 | Trivy | Real, low risk | Both Lambda functions have no X-Ray tracing. This is an observability gap, not an exploitable weakness. Enabling it changes the deployed stack and IAM permissions. |
| 6 | AWS access key detections (ERROR) at `packages/domain/src/ai/prompt.test.ts:7` and `packages/domain/src/query/filters.test.ts:97` and `:99` | Semgrep | Test fixture | The value is `AKIAABCDEFGHIJKLMNOP`, a dummy string used to test secret masking and search. It is not a real key. |
| 7 | `unknown-value-with-script-tag` (WARNING) at `functions/github-sync/src/chat/handler.test.ts:420` | Semgrep | Test fixture | The test sends `<script>alert(1)</script>` on purpose to check that the payload is base64-encoded. |

Trivy found no secrets. Semgrep found nothing in non-test source code. The 18 findings of the manual OWASP review are triaged in [Previous review](#previous-review).

The two Critical items are dev-only by dependency path, not harmless in general: anyone who runs the test suite on a machine with untrusted test input would be exposed. The project does not do that, but the advisories stay open until vitest is upgraded.

## What was fixed in this assessment

Nothing from the scanner results. `npm audit fix` without `--force` cannot resolve the three advisories. The forced fix would install vitest 2.0.5, which is a downgrade and a breaking change. Moving to vitest 4.1.12 or later is a major upgrade that was not attempted. No code was changed because of the Trivy, Semgrep or npm audit results, and the build, typecheck and tests were not rerun for this reason.

What was added: the Dependency Review workflow and the Dependabot configuration (next section).

## What is left open

| Item | Reason it is open |
| --- | --- |
| vitest, @vitest/mocker and tinypool advisories (5 Trivy entries, 3 npm audit advisories, 2 of them Critical) | Fixes need a major vitest upgrade (4.1.12 or later), a breaking change that needs its own change and test run. Dev-only exposure. |
| X-Ray tracing (AWS-0125, 2 Low entries) | Changes the deployed stack and IAM permissions, so it was left for a deliberate infrastructure change. |
| Complexity hotspots | No refactoring was requested. See [code metrics](code-metrics.md). |
| Open findings of the OWASP API review | See the table below. |

## Previous review

The [OWASP API review](owasp-api-review.md) is a read-only static review of commit `e0083f3`. It found no Critical or High issue and no BOLA (API1) vulnerability, and listed 18 findings (F1 to F18). The review text itself does not track status. The table below adds status from the git history on `main`: the fix commits are named after the finding ID. "Fixed" means committed on `main`; this assessment did not test any deployment.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| F1 | Medium | MFA is enforced only in the browser, not by the data API or the Lambdas | Open |
| F2 | Medium | Admins could write any `app_config` column, including `gitlab_host` | Fixed (`6328aff`, column-level grant) |
| F3 | Medium | Scanner identity matched by an unanchored substring of the comment author's login | Fixed (`3cb9bc6`, bot author required and patterns anchored) |
| F4 | Medium | Unauthenticated Function URLs, a database row per rejected webhook, no throttle | Partly fixed (`67e5a5e` stops the per-request rows and adds alarms; `6af4a03` and the template add optional reserved concurrency, which production now applies: 20 for the sync function and 50 for the chat function; the error and throttle alarms notify through an SNS topic). Both Function URLs are still `AuthType: NONE` and no WAF or CloudFront rate limit is in place. |
| F5 | Medium | No global AI spend cap, chat quota refunded after billed failures | Fixed (`c0a0064`, global daily cap and refund only when unbilled) |
| F6 | Low-Medium | Every verified `@amazon.com` self sign-up is an auditor | Open |
| F7 | Low | `/connect/complete` accepts any installation id the App JWT can read | Open |
| F8 | Low | Webhook replay with a new delivery id | Open |
| F9 | Low | No IP blocklist for the GitLab host, `Link: next` followed without an origin check | Open |
| F10 | Low | Check-then-insert race on AI run locks, no lock on `/ai/test` and backfill | Open |
| F11 | Low | Admin-supplied regexes run on comment text (ReDoS) | Open |
| F12 | Low | Export audit log is client-side only | Open |
| F13 | Low | `http://localhost:5173` allowed in production CORS and trusted origins | Fixed (`c582e0b`) |
| F14 | Low | Chat read gate fails open when `can_read` is undefined | Fixed (`e05ac10`) |
| F15 | Low | Open sign-up without email verification (pre-hijack risk) | Open |
| F16 | Info | Admin actions logged without the actor, domain oracle, no HTTP security headers | Open |
| F17 | Low | Chat history replayed as plain text, not guarded content | Open |
| F18 | Info | Dashboard update and delete do not require `can_read()` | Open |

Totals: 5 fixed (F2, F3, F5, F13, F14), 1 partly fixed (F4), 12 open (F1, F6 to F12, F15 to F18). The review also lists 7 manual tests (RLS regression tests, F1, F2, F7, F15, Function URL envelope, email claim) that were not run as part of this assessment.

## Supply chain: Dependency Review and Dependabot

- **Dependency Review workflow**: `.github/workflows/dependency-review.yml`. It runs on `pull_request` with `permissions: contents: read` and fails the check on a newly added dependency with a vulnerability of high severity or above (`fail-on-severity: high`). The action `actions/dependency-review-action` is pinned to a commit SHA (`bbc44d14a204704ccc493733616cd1e93a0321ec`, v5.0.1, the latest release at the time). The PR comment option is off, so `pull-requests: write` is not needed. The checkout step uses `actions/checkout@v4`, pinned by tag and not by SHA.
- **Dependabot**: `.github/dependabot.yml` has one entry, npm in `/`, weekly. The `package.json` files under `packages/` and `functions/` were not checked for separate entries, so they may not be covered.
- **Repository visibility**: `danf22/findingtrail` is public, so the dependency graph is available and Dependency Review works without a paid plan.
- **Workflow token scope**: pushing a file under `.github/workflows/` needs the `workflow` scope on the token. The active `gh` account, `danf22`, has it (scopes: gist, read:org, repo, workflow), so the push should be accepted.
- **Status**: both files are committed locally on `main` (`d387295`). They have not been pushed, so the workflow has not run yet and no Dependency Review result exists.
