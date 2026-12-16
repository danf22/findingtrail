# How false positives and resolution time are measured

Moved from the README. The README keeps a short summary and the table of other cost-benefit metrics.

This section describes what the code does today. Nothing here is a measurement of developer effort.

**What counts as a false positive.** A thread counts as a false positive when the reply label of its developer replies is `false_positive`.

- Only threads with at least one non-deleted developer reply get a label. A developer is any author who is neither a configured scanner nor a bot (`classifyAuthor` in `packages/domain/src/authors.ts`); see [What counts as a developer reply](#what-counts-as-a-developer-reply).
- Amazon Bedrock reads the masked developer replies, plus the first non-deleted scanner comment cut to 600 characters, and returns one label per thread with a confidence: `false_positive` (the developer says the finding is wrong or does not apply), `fixed`, `risk_accepted`, `question` or `other`. The instructions are in `packages/domain/src/ai/prompt.ts`; the run is `functions/github-sync/src/ai/classify.ts`. It labels threads that have no label yet or whose reply text changed (compared by hash), 150 threads per run.
- An admin can overwrite a label with the `correct_classification` function (`migrations/20260105000000_ai_insights.sql`). It stores the label with source `admin`, confidence 1 and keeps the original AI label in `ai_label`. The classify run skips threads with source `admin` and checks again right before each write, so the AI never overwrites a correction.
- A thread with no developer reply is never a false positive in the numbers, even if the finding is wrong. A developer who fixes the code without replying is not counted either.

**What counts as a developer reply.** A developer reply is a non-deleted comment whose author is not a scanner and not a bot. Every reply count, reply time and "with developer reply" number reads comments stored with the role `dev`. The role is decided per comment, in this order (`classifyAuthor`, `packages/domain/src/author-rules.ts`):
1. The author matches a configured scanner (the tool's login pattern, or on GitLab a listed scanner account): role `aikido`, the generic scanner role.
2. The author is a bot: GitHub type `Bot` or a login ending in `[bot]`, or GitLab's `bot` flag: role `other_bot`.
3. The login is in the admin list **Accounts that are not developers** (Admin → Advanced options, case-insensitive): role `other_bot`.
4. On GitLab only, the username has one of the reserved shapes GitLab uses for machine users, matched on the whole name and ignoring case: `project_<id>_bot...` (project access tokens), `group_<id>_bot...` (group access tokens) and `service_account_...` (service accounts): role `other_bot`.
5. Anyone else is `dev`.
A listed scanner account always stays a scanner of its tool, even when its name has a reserved shape. A thread whose only non-scanner comments come from `other_bot` authors has no developer reply, so it is not counted as replied and gets no reply label. The resolver of a thread follows the same check: a scanner, a bot, a listed login or a reserved GitLab name is `resolved_by_kind = 'aikido'`, a person is `person`.
**Earlier numbers.** Before the `other_bot` rules above, comments by GitLab project and group access-token bots, and by machine users on GitHub that are not flagged `Bot`, were stored as `dev`. Reply counts, "with developer reply", time to first reply, the Developers list and the reply labels computed before the re-role therefore counted some bots as developers. These metrics change once the re-role task has been run ([Re-role stored comments](github-sync.md#re-role-stored-comments)). Percentages from before that run should not be compared with the ones after it, and this repository does not publish new percentages until they are verified on the re-roled data ([verification status](verification-status.md#author-roles-and-the-re-role)).
**What counts as resolved and how long it takes.**

- Inline review threads and AWS Continuum pull-request threads can be resolved (`isResolvable` in `packages/domain/src/query/types.ts`). A Continuum thread is resolved when its PR is merged, and `resolved_at` is the merge time. A Continuum PR closed without a merge counts as rejected. When one person merges or closes many PRs in a batch, time to merge reflects the batch and not review time; see [Supported tools](supported-tools.md) for the Continuum data checked so far. Conversation threads, such as the single summary comments of Snyk or SonarQube Cloud, have no resolved state and stay out of the resolution rate and the resolution time.
- Resolved comes from the code host: GitHub `isResolved` and `resolvedBy` through GraphQL, GitLab `resolved` and `resolved_by` on the discussion (`functions/github-sync/src/sync/resolution.ts`, `functions/github-sync/src/gitlab/map.ts`). If someone reopens a thread, resolved and `resolved_at` are cleared.
- Time to resolve is `resolved_at` minus the creation time of the thread's first comment, and the dashboard shows the median (`packages/domain/src/metrics/snapshots.ts`, `aggregate.ts`). GitHub does not say when a thread was resolved, so `resolved_at` is the time of the sync or webhook that first saw it resolved. The time is therefore equal to or later than the real one (`applyResolution`). Time to first reply is measured the same way, up to the first developer reply.
- Resolved by a bot or by a person: the resolver's login goes through the same author check, and the result is stored as one of two values. A bot (a scanner tool or any other bot) is `resolved_by_kind = 'aikido'` (the generic bot value) and a human is `person`. The Insights table splits "bot · person" in `packages/domain/src/ai/aggregates.ts`. Rows an earlier version stored as `dev` are rewritten on the next sync, and the row mapper (`rows/map.ts`) reads `dev` as `person` meanwhile.
- Left out of all of these numbers: threads of the types `zen_update`, `scan_passed`, `upgrade_risk`, `dependency_update`, `scan_error` and `status_update` (`NON_FINDING_TYPES` in `packages/domain/src/parser.ts`). A passed scan, a routine Dependabot bump and an Aikido "closed, a new AutoFix has been created" notice are not findings. Pull requests that a bot replaced ("superseded by #123" and similar notices) stay in the thread counts; Insights lists them as their own outcome and does not count them as a rejection when it rates a scanner (`SUPERSEDED` in `aggregates.ts`).

**Cost formula.** `false positives × minutes per false positive ÷ 60 × hourly rate`, per scanner and in total (`falsePositiveCost` in `packages/domain/src/metrics/cost.ts`). The minutes (1 to 480, default 15), the hourly rate (0 to 2000, default 75) and the currency are columns of `app_config` that an admin sets (`migrations/20260118000000_false_positive_cost.sql`); values outside the range fall back to the default. These are estimates an admin enters, not measurements: nothing in GitHub or GitLab records how long anyone spent, and the app has no per-finding effort data. The Insights prompt requires the AI analysis to call the figure an estimate.

**Known limits.**
- Machine users on GitHub are only recognised when GitHub marks them as `Bot` or the login ends in `[bot]`. Any other machine user must be added by an admin under **Accounts that are not developers**; until then its comments count as developer replies.
- The Bedrock guardrail still blocks some reply text, so those threads stay unclassified and are shown as skipped. The author rules do not change that.
- Classification quality is unchanged. The re-role changes who counts as a developer, not how the model labels replies.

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
