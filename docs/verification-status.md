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
- GitLab: the connect, project and sync routes are deployed and answer in production, and the sync is covered by tests built on GitLab's documented API shapes. The owner then connected a live GitLab project in production and its sync runs without errors. After an admin listed `snyk` as a Snyk scanner account, one sync of the public project gitlab.com/snyk-fixtures/scm-ingress-blackbox-testing read 14 Snyk comments from one merge request and created 1 thread (tool `snyk`, type `scan_error`, severity `info`, a non-finding, open), so a real GitLab scanner comment goes end to end through the sync and the explorer. No real GitLab finding with a severity has been read yet. The scanner-accounts list for scanners that comment as a normal GitLab user is covered by unit and UI tests, and the Snyk parser was run on real public comments from two public GitLab projects (read-only, no token; table in [GitLab real comment check](#gitlab-real-comment-check)): `Snyk checks have passed` gives `scan_passed`/`info`, the Merge Risk badge gives `upgrade_risk`/`info`, and `Snyk checks are incomplete` gives `scan_error`/`info` (all 13 real comments list 0 issues in every engine row, so the branch for an incomplete scan that lists issues is covered by synthetic tests only; the real comments were re-parsed in memory after the change). The sync fix for large projects (cursor saved every 5 merge requests, waits and timeouts bound to the time budget, retries and waits reported in the result) is written and covered by tests, but not yet verified on a real large project: the owner has to deploy it and re-enable gitlab.com/ternandsparrow/paratoo-fdcp. Remaining limits: projects are still processed one after another in one invocation, and a single merge request with an enormous number of notes can still exceed one run.

- AWS Continuum, checked on 2026-12-14 against public repositories with read-only `gh` calls: 48 fix PRs in rohan-harness/user-service (1), rohan-harness/doc-ingest-service (8) and StockPilotProject/StockPilotBackend (39), all open and none merged. The parser read the severity of 11 of them correctly: Critical 6, High 2, Medium 1, Low 2. Not verified: a merged Continuum PR, so acceptance rate and time to merge have no real data; and the production sync of these repositories, which is not enabled.
Not verified: a real GitLab finding with a severity, the large-project sync fix on a real large project (not deployed yet), the weekly scheduled analysis (off by default), `verifyBackupCode` against the real backend, lockout and rate-limit messages, 360 px layouts on a phone, and `db lint` on the deployed database.

## GitLab real comment check
Read-only run against public GitLab projects with `curl` and no token. Comments came from each merge request page's `discussions.json` (the anonymous REST notes endpoint answers 401), then went through `parseToolComment('snyk', body)`. Raw bodies are not stored in this repository. Not an end-to-end sync: nothing was written to FindingTrail.

| Project | Merge requests read | Author | Comment kind | Parsed type / severity | Comments |
|---|---|---|---|---|---|
| snyk-fixtures/scm-ingress-blackbox-testing | !2 | `snyk` | conversation, "checks have passed" | `scan_passed` / `info` | 1 |
| snyk-fixtures/scm-ingress-blackbox-testing | !2 | `snyk` | conversation, "checks are incomplete" | `scan_error` / `info` (non-finding) | 13 |
| ternandsparrow/paratoo-fdcp | the 11 newest (!1915 to !1925) | project service account | conversation, Merge Risk badge | `upgrade_risk` / `info` | 5 |
| snyk/goof | !164 only | none | none | none | 0 |

No inline (diff) Snyk comments were found. Only MR !164 of snyk/goof was read, and it had no Snyk comment, so the single "checks have passed" comment mentioned for that project was not located. Author flags seen: `snyk` has `bot: false`, the service account has `bot: true`. Run date: 2026-12-14.
