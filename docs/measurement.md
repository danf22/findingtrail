# How false positives and resolution time are measured

Moved from the README. The README keeps a short summary and the table of other cost-benefit metrics.

This section describes what the code does today. Nothing here is a measurement of developer effort.

**What counts as a false positive.** A thread counts as a false positive when the reply label of its developer replies is `false_positive`.

- Only threads with at least one non-deleted developer reply get a label. A developer is any author who is neither a configured scanner bot nor another bot (`classifyAuthor` in `packages/domain/src/authors.ts`).
- Amazon Bedrock reads the masked developer replies, plus the first non-deleted scanner comment cut to 600 characters, and returns one label per thread with a confidence: `false_positive` (the developer says the finding is wrong or does not apply), `fixed`, `risk_accepted`, `question` or `other`. The instructions are in `packages/domain/src/ai/prompt.ts`; the run is `functions/github-sync/src/ai/classify.ts`. It labels threads that have no label yet or whose reply text changed (compared by hash), 150 threads per run.
- An admin can overwrite a label with the `correct_classification` function (`migrations/20260105000000_ai_insights.sql`). It stores the label with source `admin`, confidence 1 and keeps the original AI label in `ai_label`. The classify run skips threads with source `admin` and checks again right before each write, so the AI never overwrites a correction.
- A thread with no developer reply is never a false positive in the numbers, even if the finding is wrong. A developer who fixes the code without replying is not counted either.

**What counts as resolved and how long it takes.**

- Inline review threads and AWS Continuum pull-request threads can be resolved (`isResolvable` in `packages/domain/src/query/types.ts`). A Continuum thread is resolved when its PR is merged, and `resolved_at` is the merge time. A Continuum PR closed without a merge counts as rejected. Conversation threads, such as the single summary comments of Snyk or SonarQube Cloud, have no resolved state and stay out of the resolution rate and the resolution time.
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
