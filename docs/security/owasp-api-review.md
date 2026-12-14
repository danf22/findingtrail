# FindingTrail API security review (OWASP API Security Top 10, 2023)

Read-only static review of commit `e0083f3`, kept here as written. For the current status of each finding, see the [Security assessment](assessment.md#previous-review). Nothing was run against production, no secrets were read, and no code was changed. File paths are relative to the repo root. Lambda sources are under `functions/github-sync/src` and are abbreviated `fn/`.

## 1. Summary answer

**BOLA (API1): not vulnerable.** I found no way for user A to read, change or delete user B's dashboards, chat conversations or messages by changing an id. Each object-by-id path is guarded in the database (RLS or `SECURITY DEFINER` functions) and, for the service-role Lambda paths, by an explicit `user_id` taken from the validated token. The assistant's tools cannot return data outside the caller's read scope.

Where it is "not vulnerable" is partly because FindingTrail has a flat data model. Every security finding, thread, comment and repo is readable by every user who passes `private.can_read()`. There is no per-tenant or per-repo scoping to break. Per-user objects are only dashboards, chat conversations, chat messages and chat quota. All four are isolated correctly.

No SQL injection or PostgREST filter injection was found. There is no dynamically built query on the client or the Lambdas. The dynamic SQL in `service_upsert_b64` and `service_update_b64` uses a table allow-list and `%I` identifier quoting, and is callable by `service_role` only.

**Confirmed issues that matter most** (details in section 3):

| # | Severity | Issue |
|---|---|---|
| F1 | Medium | MFA is enforced only in the browser. The data API, admin Lambda and chat Lambda accept a session that has not enrolled TOTP. |
| F2 | Medium | Admins can write any `app_config` column over PostgREST, including `gitlab_host`. The stored GitLab token is then sent to that host, skipping `normalizeGitlabHost`. |
| F3 | Medium | Scanner identity is decided only by a substring match on the comment author's login (`aikido` is unanchored, and there is no bot-type check). Any GitHub user with such a login can create fake findings. They also reach the AI prompts. |
| F4 | Medium | Both Function URLs are unauthenticated at the edge. There is no reserved concurrency and no throttle. Every request with a bad webhook signature writes a `sync_runs` row. |
| F5 | Medium | There is no global AI spend cap, and the chat quota is refunded after expensive failed turns. |
| F6 | Low-Medium | Every verified `@amazon.com` self sign-up is an "auditor". It can read `audit_log` (other users' export filters), `chat_usage_admin`, `ai_runs.requested_by` and the GET admin routes. |

No Critical or High issue was confirmed.

## 2. Evidence by question

### 2.1 API1 BOLA (verdict: Not vulnerable)

| Object | Access path | Evidence | Verdict |
|---|---|---|---|
| Dashboards (own/shared) | Direct PostgREST from browser (`src/data/dashboardsClient.ts:70,75,79`) | RLS `dashboards_select` (`migrations/20260111000000_dashboards.sql:40-42`, rewritten in `20260117000000_rls_initplan.sql:15-16`) allows own rows or `published`. `dashboards_update`/`dashboards_delete` (`:50-57`) require `owner_id = auth.uid()`. A foreign id updates or deletes 0 rows. `dashboards_insert` (`:44-46`) forces `owner_id = auth.uid()`. The trigger `dashboards_before_update` (`:83-121`) makes `owner_id`, `id` and `created_at` immutable and restricts `published` to admins, own rows only. `unpublish_dashboard` (`:127-136`) checks `is_admin` and can only turn `published` off. The trigger also blocks title or spec edits on foreign rows. | Not vulnerable |
| Chat conversations | Browser select/delete over PostgREST. Chat Lambda for writes. | `chat_conversations_select/delete` filter on `user_id = auth.uid()` (`20260108000000_chat_assistant.sql:44-47`). No insert or update grant exists (`:42-43`). `chat_messages` has select only, with the same filter (`:48-49`). | Not vulnerable |
| Chat `conversationId` in `POST /chat/message` | `fn/chat/handler.ts:90,144-152`, `fn/chat/store.ts:42-55,79-90` | The id must match the UUID regex (`handler.ts:71,90`). `chat_reserve_message` checks `c.id = v_conv and c.user_id = p_user_id and c.expires_at > now()` (`20260108000000_chat_assistant.sql:70-74`). If the check fails, nothing is written and the answer is `not_found`. A foreign id and a nonexistent id give the same 404, so ids cannot be enumerated. `loadHistory` filters `conversation_id` and `user_id` (`store.ts:85-86`). `p_user_id` is `sub` from a token the backend has accepted (`handler.ts:131-136`). | Not vulnerable |
| Chat store RPCs taking a `p_user_id` | `chat_reserve_message`, `chat_release_message`, `chat_reserve_message_b64`, `service_update_b64`, `service_upsert_b64`, `chat_purge_expired` | All have `REVOKE ... FROM public, anon, authenticated` and `GRANT ... TO service_role` (`20260108...:90-91,107-108,125-126`, `20260112...:56-57`, `20260113...:95-96,107-108`). A browser cannot call them with a forged `p_user_id`. | Not vulnerable |
| Chat tools / assistant data scope | `fn/chat/handler.ts:164,289-293`, `fn/ai/load.ts:49-56`, `packages/domain/src/chat/execute.ts`, `chat/tools.ts` | `deps.data` passes the caller's own client (`userDb`, publishable key plus the user's token). RLS therefore decides the rows. All tools filter that in-memory set (`get_thread` is `ctx.rows.find(...)`, `execute.ts:143-146`). No tool takes a user id or conversation id. Tool inputs are strictly parsed (`tools.ts:120-150`, `additionalProperties:false`). | Not vulnerable |
| Saved views | None server-side. `src/ui/Explorer.tsx:15,28` stores a table/cards preference in `localStorage`. | n/a | Not vulnerable |
| Labels / classification | `reply_classifications` is select-only for users. Writes go through `correct_classification` (`20260105000000_ai_insights.sql:51-75`), which requires `is_admin` and `can_read`. Corrections are never overwritten by AI (trigger `20260106000000_protect_admin_classification.sql`, and `fn/ai/classify.ts:128-129`). `threads.classification` has no update grant. | Not vulnerable |
| Settings (`app_config`) | `20260101000200_rls_policies.sql:28-31` | Update policy requires `is_admin() and can_read()`. See F2 for the column-scope problem. | Not vulnerable for BOLA, see F2 |
| Repos (`repos.included`) | `20260102000000_github_sync.sql:38-42` | Column-level `grant update (included)` plus an admin-only policy. No other column is writable. | Not vulnerable |
| Repo name in `/repos/public`, `/repos/public/remove` | `fn/routes/repos.ts:90-99,104-143,147-159` | Admin only (`handler.ts:159-160`). `parsePublicRepo` is anchored with strict owner and name regexes. Removal refuses non-external GitHub repos (`:153`). | Not vulnerable |
| Webhook object ids | `fn/routes/webhook.ts` | Rows are looked up from the signed payload. See F8. | Not vulnerable (signature-gated) |

Test coverage: `fn/chat/handler.test.ts:28,162` covers the foreign-conversation 404 against a fake. The repo has no SQL or RLS tests (no pgTAP). The RLS conclusions above come from reading the migrations only. See "Needs manual test" in section 5.

### 2.2 API2 Broken Authentication

* **Token validation: not vulnerable.** The Lambda does not parse JWTs for authentication. It calls `whoami` through a client built with the user's token (`fn/handler.ts:153-156`, `fn/db.ts:35-38`; `fn/chat/handler.ts:126-132`), so the backend verifies signature and expiry. `tokenSubject` (`fn/auth.ts:2-9`) decodes without verification, but it runs only after `whoami` has accepted the same token (`handler.ts:161`, `chat/handler.ts:135`).
* **Admin determination: not vulnerable.** `is_admin === true` (strict) is read from `whoami`, which is `SECURITY DEFINER` and reads the `admins` table (`20260101000300_export_audit.sql:36-40`). `handler.ts:159` allows auditors on GET routes only.
* **Webhook signature: not vulnerable.** `fn/signature.ts:6-12` checks the prefix, requires a 64-hex digest, computes HMAC-SHA256 over the raw bytes (base64-decoded when `isBase64Encoded`, `handler.ts:130`) and compares with `timingSafeEqual` on equal-length buffers. An empty secret is rejected. The check runs before any parsing (`handler.ts:134`). The install `state` uses an HMAC with a separate context prefix, `timingSafeEqual`, a 10-minute TTL and a bound user id (`signature.ts:14-44`).
* **Replay:** see F8.
* **MFA:** see F1.
* **Sign-up and sign-in hardening:** see F15.

### 2.3 API3 Broken Object Property Level Authorization

* **Mass assignment: not vulnerable.**
  * `is_admin`, `auditor`, `member` and `mfa_exempt` live in separate tables with no grants for `authenticated` (`20260101000100...:7-11`, `20260107...:9-10`, `20260110...:9-10`, `20260114...:12-13`).
  * `repos.external`, `source` and `access_state` cannot be written by users (only `included`). The Lambda sets them. `/repos/public` takes only a validated `repo` string and never reads client-supplied `external` or `included` (`repos.ts:104-143`).
  * `dashboards.published*` is trigger-controlled.
  * `chat_*` has no write grant.
* **Excessive data exposure:**
  * Every reader receives all of `app_config` through `select('*')` (policy `app_config_select`). That includes `gitlab_host`, `gitlab_account`, `parser_rules`, `repos` and the cost settings. None of it is a secret. The GitLab token is in SSM and `gitlabStatus` never returns it (`routes/gitlab.ts:19-22`).
  * `dashboards` list returns `owner_id` of other users' published boards.
  * `github_installations.connected_by`, `ai_runs.requested_by` and `audit_log.user_id` expose internal user ids to readers or auditors. Low.
  * See F6 for the auditor scope.
* **Confirmed gap: F2.** `grant select, update on public.app_config to authenticated` (`20260101000200_rls_policies.sql:10`) is table-wide. The later columns, including `gitlab_host`, inherit the update grant for admins. `repos` shows the right pattern (a column-level grant).

### 2.4 API4 Unrestricted Resource Consumption

| Control | Evidence | Assessment |
|---|---|---|
| Chat daily limit | Atomic per-user advisory lock and counter (`20260108...:65-87`). Default 30, DB check 1 to 500 (`:5`). Blocked turns keep their quota use (`chat/handler.ts:204-205`). | Good |
| Chat message and draft size | 2000 chars (`packages/domain/src/chat/types.ts:27`). The draft goes through `parseDashboardDraft`, limited to 12 widgets and 32768 chars (`dashboards/validate.ts:111,124`; DB `dashboard_spec_ok` `20260111...:7-18`). | Good |
| Per-turn bounds | 6 tool iterations, 60k-token budget checked before each call, 100 s turn cap, 12-message history (`chat/turn.ts:17-19`, `chat/handler.ts:70,166`). | Good, with caveat F5 |
| Pagination caps | Chat tools: 25 and 20 (`chat/tools.ts:11-12`). Client PostgREST pages are bounded (`.range(0,199)` for dashboards, `.range(0,49)` for runs). | Good |
| Dashboards per user | 20 (`dashboards_before_insert`, `20260111...:66`). | Good |
| Request body size | Only the Function URL limit (6 MB). `parseBody` and `readBody` run `JSON.parse` before any size check (`handler.ts:59-66`, `chat/handler.ts:80-101`). | Low risk, fix cheaply |
| Admin AI routes | `hasRecentRunning` lock (`routes/ai.ts:51,72`). `/ai/test` has no lock (`:22-47`, tiny request). The lock is check-then-insert, not atomic. | F10 |
| Reparse | Not reachable over HTTP (see 2.5). Time-budgeted with a cursor. | Good |
| Sync/backfill | Admin only, deadline-aware (`routes/sync.ts`, `sync/repo.ts`). No lock against two concurrent backfills. | F10 |
| Unauthenticated floor | No `ReservedConcurrentExecutions` or throttle in `functions/template.yaml`. Both URLs are `AuthType NONE` (`:253,358`). | F4 |

### 2.5 API5 Broken Function Level Authorization (verdict: Not vulnerable)

* Every POST route is admin-only (`handler.ts:159-160`). The GET routes `/connect/status`, `/ai/guardrail` and `/gitlab/status` allow auditors, because `expected === 'GET'` (`handler.ts:150,159`). They return metadata only.
* The scheduler and admin event types are matched on top-level event fields (`handler.ts:110-126`). A Function URL request cannot set those fields. AWS builds the event envelope (`requestContext`, `headers`, `body`), and the caller controls only the body string. The `source: 'findingtrail.admin'` reparse path is reachable only by an IAM principal with `lambda:InvokeFunction`. `reparse.ts:33-34` documents this. A forged JSON body cannot reach those branches. The one-line comment at `handler.ts:109` states the assumption. A regression test that posts `{"source":"findingtrail.admin","task":"reparse"}` as a body through the URL envelope would lock it in.
* The chat function has a single route (`/chat/message`, POST) (`chat/handler.ts:123-124`).
* Database RPCs: `correct_classification`, `unpublish_dashboard` and `chat_usage_admin` check admin (or auditor for read-only usage) inside the function. `log_export` and `chat_usage` require sign-in.
* One caveat: `private.is_admin()` does not include `can_read()`. An admin who was never added to `members` and has no verified amazon address would be an admin but not a reader. This is an edge case with no security impact.

### 2.6 API6 Sensitive Business Flows

* **Adding public repos** (`/repos/public`): admin only, repo must be public, verified through GitHub, parsed with a strict regex, `already_exists` guard (`repos.ts:104-143`). The per-request rate is bounded only by admin trust.
* **GitLab token set** (`/gitlab/connect`): admin only. Host must be https with no userinfo, query or fragment, and a strict path (`gitlab/client.ts:30-44`). The token is validated with `GET /user`, refused if it has the `api` write scope (`routes/gitlab.ts:42`), stored as an SSM SecureString, and never returned. See F2 for the bypass.
* **Sync triggers**: admin only. No cooldown (F10).
* **GitHub install connect** (`/connect/complete`): see F7.
* **Sign-up and verification email flow**: F15.

### 2.7 API7 SSRF

* No endpoint fetches a user-supplied URL directly. Outbound hosts are `api.github.com` (constant, `fn/github/client.ts:35`), the admin-configured GitLab host, and AWS services.
* GitLab: `normalizeGitlabHost` allows only https and a strict path (`gitlab/client.ts:30-44`). `redirect: 'error'` prevents the token following a redirect (`:58`). `parseGitlabProject` requires the same host as the connected one and URL-encodes the project path (`routes/gitlab.ts:109-128,138`). Verdict: Not vulnerable to user-driven SSRF from non-admins. Residual (F9): no IP/hostname blocklist, and F2 bypasses validation.
* Repo-name parsing: `parsePublicRepo` and `GITLAB_NAME` are anchored and exclude `..` (`repos.ts:90-99,146-148`). Names that reach `/repos/${repo}` URLs come from the DB, which stores names returned by GitHub (`info.full_name`) or GitLab.

### 2.8 API8 Security Misconfiguration

* **CORS** (`functions/template.yaml:254-260,360-366`): explicit origin list (`AppOrigin`, `CustomOrigin`), `authorization` and `content-type` only, GET/POST (chat POST only), no credentials. Fine. It includes `http://localhost:5173` in production (F13). CORS is not an authorization control here, since auth is a bearer header.
* **Better Auth `trustedOrigins`** (`amplify.jsonc`, `backend.auth.trustedOrigins`): contains `http://localhost:5173` in the production config (F13).
* **Error messages**: both handlers return a fixed `internal_error` and log only an error code (`handler.ts:100-104`, `chat/handler.ts:248-260`). Upstream messages are never kept (`ai/bedrock.ts` comments, `GitlabError`). The Function URL JSON handler sets only `content-type`. No `x-content-type-options` or `cache-control`. Info.
* **Logging**: JSON logs hold counts and ids, not tokens, prompts or comment text (`chat/handler.ts:208-218,246`, `ai/runs.ts:70-81`). Admin actions log the target but not the actor (`gitlab_connected` logs the host only, `public_repo_added` the repo only). Attribution gap, Info (F16).
* **SSM**: `ssm:GetParameter` only on the four named parameters. `ssm:PutParameter` only on `/gitlab-token` (`template.yaml:186-195`). SecureString with default key. The chat function has no SSM access (`:281-355`). Good.
* **IAM / Bedrock**: model ARNs are an explicit allow-list. `bedrock:ApplyGuardrail` is scoped to the guardrail ARN. An explicit `Deny` on any invoke without the numbered guardrail version (`:240-249,346-355`). This is strong. Residual: both functions get `amplifygen3:Connect` on the branch ARN, which is full `service_role`. The chat function needs only a few RPCs and table reads, but the platform grants one role, so least privilege cannot be narrowed further in IAM. Info.
* **CSP** (`csp.ts`): `default-src 'self'`, script hash-only, `connect-src` limited to the app, backend and two Function URLs, `img-src 'self' data:` (blocks tracking pixels from comments), `object-src 'none'`. It ships as a `<meta>` tag, so `frame-ancestors`, HSTS and `X-Content-Type-Options` are absent. A JS frame check stands in (`src/main.tsx:6-9`). Low.
* **Secrets in repo**: pattern scan found only fixtures in tests (`*.test.ts`). No real keys.

### 2.9 API9 Improper Inventory Management

* The admin Lambda exposes 15 routes plus `/webhook`, all listed in one array (`handler.ts:148`). The chat Lambda exposes one. No debug, health or legacy route exists. Unknown paths return 404 and wrong methods 405 before auth.
* `/ai/test` is a deliberate admin connectivity check.
* `public.chat_reserve_message` (non-b64) still exists beside the `_b64` wrapper. Both are service-role only. Info.
* No API inventory or OpenAPI document exists. The route list in `handler.ts:148` and `README.md` serve that purpose. Info.

### 2.10 API10 Unsafe Consumption of APIs

* **Parsers over scanner and developer text**: static regexes in `packages/domain/src/parser.ts`, `tool-parsers.ts`, `dependabot.ts`. `parser.ts:62` builds `new RegExp(r.pattern, 'i')` from `app_config.parser_rules` (admin-set) and runs it on comment bodies (F11).
* **Scanner identity**: F3.
* **Prompt injection into Bedrock**:
  * *Insights and classify*: the system prompt marks the DATA block as untrusted (`packages/domain/src/ai/prompt.ts:25-26`). Comment text goes in a `guardContent` block (`fn/ai/bedrock.ts:122`). The model's JSON is strictly validated, with unknown thread ids, tools, logins and labels dropped (`ai/validate.ts:41-56,61-114`). Samples are screened one by one with ApplyGuardrail (`fn/ai/insights.ts:47-80`). Secrets are masked first (`masking.ts`).
  * *Chat*: the system prompt tells the model to treat tool results as untrusted (`chat/prompt.ts`). `get_thread` flags `commentsAreUntrustedData` and clips and masks comments (`execute.ts:154-158`). Every successful tool result goes through `ApplyGuardrail` before the model sees it, and fails closed (`chat/turn.ts:243-255`). The guardrail has `PROMPT_ATTACK` input strength HIGH (`template.yaml:61-63`). `OutputStrength NONE` is required by AWS for that filter.
  * *Tool-call authorization from model output*: no confused-deputy path. The tools are read-only over the caller's RLS-scoped rows. `propose_dashboard` only returns a draft that the user saves. `make_app_link` builds hash links. In dashboard mode non-dashboard tools are refused (`chat/handler.ts:177-180`). Verdict: Not vulnerable.
  * *Residuals*: F17.
* **Output rendering / XSS**: `ChatMarkdown` uses `skipHtml`, `rehype-sanitize`, no images and a link allow-list (app routes or `https://github.com` only) (`src/ui/chat/ChatMarkdown.tsx:18-55`, `domain/chat/help.ts:93-107`). `Markdown` (used for scanner and developer comment bodies in `ThreadDetail`) uses `skipHtml` plus `rehype-sanitize` and opens links with `noopener noreferrer` (`src/ui/Markdown.tsx`). External URLs from the DB pass `safeUrl` (http/https only) (`src/ui/labels.ts:50`). No `dangerouslySetInnerHTML` or `innerHTML` exists in `src/`. CSP adds `script-src 'self'` plus hashes. Verdict: Not vulnerable. Residual: arbitrary http(s) links in comment markdown are clickable (phishing only, Info).
* **GitHub `Link: next`** is followed without an origin check (`github/client.ts:82,98,110`). The bearer token is attached to every request. Only api.github.com sends this header over TLS, so this is defence in depth (F9).

### 2.11 SQL / PostgREST injection (verdict: Not vulnerable)

* The client uses only `.eq`, `.order` and `.range` with values passed by the SDK (`src/data/postgrestSource.ts`, `fn/db.ts` interface exposes only those). The grep for `.or(`, `.ilike(` and `.filter(` found no dynamic filter strings.
* `service_upsert_b64`, `service_update_b64`: allow-listed table names, column names filtered against `information_schema.columns` and quoted with `%I`, conflict columns checked as a subset of those columns, values bound through `jsonb_populate_recordset` (`20260112...:22-50`, `20260113...:21-90`). `service_role` only.

## 3. Findings

### Confirmed issues

| ID | Severity | OWASP | Where | Exploit scenario | Fix |
|---|---|---|---|---|---|
| F1 | Medium | API2 | `migrations/20260101000100_admins_and_read_gate.sql:22-26` (author's own known-limitation note), `src/auth/authClient.ts:188`, `src/config/auth.ts` | A verified `@amazon.com` self sign-up (or an existing member who has not yet enrolled TOTP) signs in with a password. The browser then forces enrollment, but the session token already works. The user can call PostgREST directly and `POST /chat/message` (Bedrock spend), skipping the TOTP step. For users who have enabled TOTP, Better Auth issues no session before the second factor, so those are safe. The exposure is the not-yet-enrolled window and any user an admin lets skip MFA. | Make the read gate depend on server-visible MFA state. Options: (a) a trigger or hook that copies `twoFactorEnabled` into a table `private.can_read()` can read, since SQL cannot read `auth."user"` directly; (b) have `whoami` or `can_read` consult a `mfa_enrolled` flag that a service-side hook sets. Also gate `/chat/message` and the admin Lambda on the same flag. Until then, keep new-account reads closed by requiring an admin to add `members` rows. |
| F2 | Medium | API3 / API7 | `migrations/20260101000200_rls_policies.sql:10` (table-wide `grant update` on `app_config`) plus `20260119000000_gitlab.sql:9-12`; `fn/handler.ts:83-89`; `fn/gitlab/client.ts:56` | An admin (or a stolen admin session) runs `PATCH /app_config` and sets `gitlab_host` to `https://attacker.example`, skipping `normalizeGitlabHost` and the token check in `gitlabConnect`. The next `POST /gitlab/projects/sync` (or the 6-hour scheduler sync) builds a client with the stored SSM token and sends it in the `private-token` header to the attacker host. The admin gains a secret they could not read before. The same unrestricted write also reaches `parser_rules`, `bot_pattern`, `tools`, `demo_mode`, `history_start`. | Replace the whole-table grant with a column grant that excludes `gitlab_host`, `gitlab_account` and `gitlab_connected_at` (`revoke update on app_config from authenticated; grant update (chat_daily_limit, ai_model_id, ai_max_tokens, ai_schedule_enabled, cost_*, demo_mode, tools, ...) ...`). Add defence in depth: call `normalizeGitlabHost` inside `ctx.gitlab()` (`handler.ts:85-88`) and refuse a host that differs from the one stored in SSM next to the token, or store host and token together in SSM. |
| F3 | Medium | API10 | `packages/domain/src/tools.ts:~48` (`botPattern: 'aikido'`, unanchored), `tools.ts:63-75` (`loginMatches`/`matchTool`), `packages/domain/src/threads.ts:29,65`; `fn/sync/ingest.ts:61` (author type only informs `authorType`, not tool matching) | Anyone who can comment on a monitored repo (public repos added through `/repos/public` accept comments from any GitHub user) and whose login contains `aikido` (or matches `^sonarqube?cloud`, `^sonarcloud`, `wiz.*\[bot\]$`) is treated as that scanner. They can open fake "findings" with chosen severity and type, drown real ones, skew metrics, and place attacker text in the comments that feed the AI prompts and the assistant. | Require the comment author to be a bot account (`user.type === 'Bot'` and login ending in `[bot]`, or the GitHub App id/slug) before `matchTool` applies. Anchor the default patterns (`^aikido-security(\[bot\])?$`, etc.). Store the allowed app slug or id per tool. |
| F4 | Medium | API4 / API8 | `functions/template.yaml:253,358` (`AuthType: NONE`), no `ReservedConcurrentExecutions` anywhere in the template; `fn/handler.ts:134-143` | An unauthenticated client sends unlimited `POST /webhook` with bad signatures. Each request runs the Lambda, and each one inserts a `sync_runs` row (best effort, `handler.ts:139`). That bloats a table that every reader selects (`sync_runs_select`), and costs money. The same flood on any route spends Lambda time and `whoami` calls. Concurrency is unbounded, so it can also starve other Lambdas in the account. | Do not write a DB row per rejected webhook. Log it and count it with a CloudWatch metric filter instead. Set `ReservedConcurrentExecutions` on both functions. Add a CloudWatch alarm on invocations and 401/403 rate. For a hard control, front the URLs with CloudFront and an AWS WAF rate-based rule, with the Function URL set to `AWS_IAM` plus CloudFront OAC (keep `/webhook` reachable for GitHub). |
| F5 | Medium | API4 | `fn/chat/handler.ts:241,252`, `fn/chat/turn.ts:17-19,220,264-274`; limit up to 500 in `20260108...:5` | There is no global spend cap. The worst case per user is `limit × up to ~7 model calls × input tokens`. The 60k budget is checked before each call, so the last call can exceed it. Any account the read gate lets in (every verified address at an allowed domain) counts separately. A failed turn is refunded (`released()` runs on any error, including `turn_limit` and `model_error` that are raised after tokens were already spent), so a user who can trigger late failures can pay nothing for expensive turns. | Add a global daily token or message ceiling in `chat_reserve_message` (a counter table across all users), and an AWS Budgets alarm on Bedrock. Refund only when the failure happened before the first model call or when no tokens were billed. Consider lowering the cap (500 to 100) and defaulting to a cheaper model. |
| F6 | Low-Medium | API3 / API5 | `migrations/20260114000000_amazon_signup.sql:45-50` (`is_auditor` is true for any verified address at an allowed domain), `20260110000000_auditor_role.sql:19-23`, `20260110...:25-42`, `fn/handler.ts:159` | Any verified `@amazon.com` self sign-up can read `audit_log` (every user's export filters and ids), `chat_usage_admin` (usage of everyone), and call `GET /connect/status`, `/gitlab/status`, `/ai/guardrail`. This is a design decision for hackathon judges, but it grants staff-level read to a large population. | Limit `is_auditor` to rows in `public.auditors` and stop mapping the whole domain to auditor. If judges must see these, add them to `auditors` explicitly. Otherwise remove `audit_log` and usage from the domain-wide path. |

### Lower severity and defence in depth

| ID | Severity | OWASP | Where | Issue and fix |
|---|---|---|---|---|
| F7 | Low (Needs manual test) | API1 / API6 | `fn/routes/connect.ts:22-56` | `/connect/complete` accepts any `installationId` the App JWT can read (`GET /app/installations/{id}`). The signed `state` binds only the admin user, not the installation. If the GitHub App is public and other orgs installed it, an admin could attach a foreign installation by guessing an id and ingest that org's private repos. Fix: keep the App private, or verify through the user-to-server OAuth flow that the installing GitHub user owns the installation. |
| F8 | Low | API2 | `fn/routes/webhook.ts:50-65` | Replay: the delivery id comes from an unsigned header (`x-github-delivery`). A captured signed body replayed with a new id is processed again. Handlers are mostly idempotent upserts, but an old `edited` comment payload could overwrite newer text. Fix: also dedupe on a hash of the body, and ignore events whose `updated_at` is older than the stored row. |
| F9 | Low | API7 | `fn/gitlab/client.ts:30-44`, `fn/github/client.ts:82,98` | The GitLab host may be any public https host, including internal-looking DNS names, and there is no IP check. The Lambda has no VPC in `template.yaml`, so internal reach is limited, and only `username` is echoed back. The GitHub `Link: next` URL is followed without checking that it stays on `api.github.com`, and the bearer token is attached. Fix: resolve and refuse private, link-local and metadata IPs for the GitLab host; verify `new URL(next).origin === api` before following. |
| F10 | Low | API4 / API6 | `fn/routes/ai.ts:51,72`, `fn/ai/runs.ts:83-87`, `fn/routes/sync.ts` | `hasRecentRunning` is check-then-insert, so two concurrent admin calls both start a Bedrock run. `/ai/test` and `/sync/backfill` have no lock. Fix: insert the `running` row first with a partial unique index on `(kind) where status='running'`. |
| F11 | Low | API10 | `packages/domain/src/parser.ts:62`, `tools.ts:66` | Admin-supplied regexes (`parser_rules`, `botPattern`) run against attacker-influenced comment text and logins. A catastrophic pattern would stall the webhook and sync Lambdas (ReDoS). Fix: validate patterns on save (length cap, safe-regex check or RE2) and cap input length. |
| F12 | Low | API3 | `src/data/postgrestSource.ts:453`, `20260101000300_export_audit.sql:18-33` | The export audit is client-side. A reader can pull all rows through PostgREST and never call `log_export`. The log is therefore a courtesy record, not a control. Fix: describe it that way in the docs, or move exports to a server-side endpoint. |
| F13 | Low | API8 | `functions/template.yaml:258,364`, `amplify.jsonc` `trustedOrigins` | `http://localhost:5173` is allowed in production for CORS and Better Auth trusted origins. A malicious page served on a victim's `localhost:5173` could be accepted as a trusted origin for auth flows. Fix: remove it from the production config and keep it for preview or local only. |
| F14 | Low | API2 | `fn/chat/handler.ts:134` | The read gate fails open: `can_read === false` is refused, but `undefined` passes. Fix: require `can_read === true`. |
| F15 | Low (Needs manual test) | API2 / API6 | `amplify.jsonc` (`disableSignUp:false`, `requireEmailVerification:false`) | Open sign-up with no verification means an attacker can register `victim@amazon.com` with their own password. If the victim later clicks the verification email, the attacker's account becomes a verified reader (pre-hijack). Open sign-up also allows verification-email spam and unlimited accounts. Auth endpoint rate limiting and TOTP attempt limits cannot be confirmed from the repo. Fix: require verification before a password can be used, and confirm the Better Auth rate-limit settings. |
| F16 | Info | API8 | `fn/routes/gitlab.ts:57,148`, `routes/repos.ts:141,158` | Admin actions log the object but not the actor. Add `userId` to those log lines for incident response. `signup_email_allowed` (granted to `anon`, `20260115...:34`) answers yes or no per address and so acts as a domain oracle. No CSP `frame-ancestors`, HSTS or `nosniff` on the static site (platform limit). |
| F17 | Low (hypothesis) | API10 | `fn/chat/turn.ts:87-97,159`, `packages/domain/src/ai/prompt.ts` | Chat history replays earlier assistant answers as plain text, not `guardContent`. Text quoted from a comment that survived masking persists across turns without a second screen. Separately, developer replies steer the AI reply labels (`false_positive` and so on), which feed metrics. Admin correction exists (`correct_classification`). Fix: replay history as guarded content, or strip links and quoted comment text from stored answers. |
| F18 | Info | API1 | `migrations/20260111000000_dashboards.sql:50-57` | `dashboards_update` and `dashboards_delete` do not require `can_read()`. A user who loses read access can still edit their own boards. No data impact. |

## 4. Verified safe

* Dashboards, chat conversations and messages are isolated per user (RLS plus service-role functions, section 2.1).
* No client-writable path to `is_admin`, `members`, `auditors`, `mfa_exempt_users`, `repos.external`, `repos.source`, `access_state`, `threads.classification`, or the dashboard `published*` columns without the admin and own-row rules.
* Webhook HMAC check: prefix, hex format, raw-byte HMAC, constant-time compare, empty secret rejected. Install `state` signed, bound to the user, expiring.
* Admin gating for every POST route is server-side and uses the backend-verified `whoami`. Function URL requests cannot spoof the `findingtrail.admin` or `aws.scheduler` event branches.
* Chat tools: read-only, strict input parsing, RLS-scoped data, every result guardrail-checked and failing closed, model output cannot trigger a write.
* Bedrock access: guardrail enforced by an IAM `Deny` for any invoke without the numbered guardrail, model allow-list in both IAM and code (`isAllowedModel`, `resolveModelId`).
* SSM and secrets: scoped parameters, GitLab token never returned or logged, no secrets in tracked source.
* Dynamic SQL is limited to two service-role-only functions with allow-listed tables and quoted identifiers.
* UI rendering: sanitized Markdown, no raw HTML, no images, link allow-list in chat, `safeUrl` on stored URLs, CSP with hash-only scripts and a narrow `connect-src`.
* Error handling: generic bodies, error codes only in logs.

## 5. Needs manual test

These cannot be settled from the repo.

1. **RLS regression tests.** Create two users and confirm with the publishable key that user B gets 0 rows or 403 on user A's `dashboards` (unpublished), `chat_conversations`, `chat_messages`, and that `PATCH`/`DELETE` by id affects 0 rows. Confirm `rpc/chat_reserve_message_b64` returns 403 to an `authenticated` token. Add these as pgTAP or an integration test, because none exist.
2. **F1:** sign in as a new verified user before enrolling TOTP and check that `GET /threads` and `POST /chat/message` succeed.
3. **F2:** as an admin in a test environment, `PATCH app_config {gitlab_host}` to a host you control and trigger a GitLab sync. Confirm the `private-token` header arrives.
4. **F7:** check whether the GitHub App is public, and try `/connect/complete` with an installation id of another account.
5. **F15:** check Better Auth rate limits on sign-in, sign-up, resend-verification and TOTP verify. Test the pre-registration flow with an address you own.
6. **Function URL envelope:** post a body of `{"source":"findingtrail.admin","task":"reparse"}` to the admin URL and confirm it returns 401 or 404 and never reaches `reparseThreads`.
7. **Email claim:** confirm that the `email_verified` JWT claim becomes true only after the emailed link is used, and that users cannot change their email address.

## 6. Recommendations (priority order)

1. Lock `app_config` writes to a column list (F2). It is a single migration.
2. Fix scanner identity matching, to require bot accounts and anchored patterns (F3). It protects metrics and the AI inputs.
3. Reserve concurrency, stop the per-request `sync_runs` insert on bad webhooks, add alarms and a WAF or CloudFront rate limit (F4).
4. Add a global AI spend ceiling and refund only pre-model failures (F5).
5. Move MFA state into the read gate, or accept and document the limitation (F1).
6. Narrow the auditor role to explicit `auditors` rows (F6).
7. Clean up the Low items: F7 to F15 and the production `localhost` origins.
8. Add SQL-level RLS tests so the BOLA result above stays true after future migrations.
