# Chat assistant

The Assistant panel and its streaming Lambda.

The **Assistant** button in the top bar opens a chat panel on every page. Anyone who can read the data can use it (viewers, auditors and admins). It answers questions such as "Which critical findings were merged and are still unresolved?", "Which scanner is the noisiest?" or "What evidence can I show an auditor for SOC 2?", and explains how to use the app ("How do I connect GitHub?"). Answers link to the matching Threads, Metrics, Insights or Developers view. It never changes data, settings or GitHub. It can propose a dashboard for the Metrics page, but only a click on **Save to Metrics** stores it (see [Dashboards](dashboards.md#dashboards)).
How it works: a second Lambda, `ChatFunction`, runs a bounded Bedrock Converse tool loop (`ConverseStream`). The model does not see the database. It calls nine tools (metrics summary, thread search, thread detail, tool aggregates, developer tracking, latest insights, app help, link builder, dashboard proposal) that run over the rows the caller can read, and every number in an answer comes from a tool result. The tool executor lives in `packages/domain/src/chat` and is shared with the demo responder.

- **Model**: the one chosen in Admin under AI analysis (default Amazon Ergo 1.0). Ergo's `ConverseStream`, tool use and prompt caching are unverified until the first live test. If it misbehaves, pick a Claude or Nova model in Admin; no redeploy is needed.
- **Guardrails**: every model call and every tool result is checked, see [Guardrails](bedrock-ai.md#guardrails). A blocked turn shows "Blocked by guardrail".
- **Quota**: 30 messages per user per UTC day by default. An admin changes it under **Assistant** in Admin (1 to 500). Deleting a conversation does not give messages back.
- **Global ceiling**: all users together may send 1,000 messages per UTC day by default (`app_config.chat_global_daily_limit`, 1 to 10,000, set under **Assistant** in Admin). The reservation takes one unit from a shared daily counter in the same atomic step as the per-user quota; when the ceiling is reached the route answers 429 `capacity_exceeded` and nobody can ask until 00:00 UTC. Only admins can write that column (column grant, `migrations/20260121000000_chat_global_cap.sql`).
- **Refunds**: a failed turn gives its user and global quota back only when no model tokens were billed: it failed before the first model call, or Bedrock refused the call up front (`model_access_denied`, `throttled`, invalid request). Any failure after a model call ran (`model_error`, `invalid_tool_use`, `turn_limit`, a failed tool-result guardrail check, an empty answer) keeps the use. A guardrail-blocked turn also keeps it. Set an AWS Budgets alarm on Bedrock as a second line of defence.
- **Retention**: conversations and messages are kept 30 days (expired rows are hidden by RLS and purged daily by the `ChatCleanup` schedule). Users can delete their own conversations.
- **Streaming**: the answer arrives as it is written. The client reads the stream when the browser supports it and otherwise reads the whole response.
- **Demo mode**: answers are templated from the sample data, labelled "Sample answer (no model call)", and the limit works in memory. Bedrock is never called from the browser.

## Route
`POST {ChatFunctionUrl}/chat/message` with `Authorization: Bearer <session token>` and body `{message: string (1 to 2000 chars), conversationId?: uuid, draft?: {title, spec}}`. `draft` is the dashboard the user is refining; it is validated with the same strict parser as the tool (an invalid draft is a 400 `invalid_request`), appended to the guarded question and never stored. A successful answer is `application/x-ndjson`, one JSON event per line: `meta` (conversation id and quota), `tool` (which tool is running), `dashboard` (a validated dashboard draft, sent only after the guardrail passed the tool result), `delta` (answer text), `followups` (up to 3 suggested questions), `done` (message id, token usage, quota) or a terminal `error` (`model_access_denied`, `throttled`, `model_error`, `invalid_tool_use`, `turn_limit`, `internal_error`). Failures before streaming are one-line JSON: 400 `invalid_request`, 401 `unauthorized`, 403 `forbidden` (the read gate refuses the account), 404 `not_found`, 405 `method_not_allowed`, 429 `quota_exceeded` (with `used` and `limit`) or `capacity_exceeded` (global ceiling), 503 `ai_unavailable`, 500 `internal_error`.

## Why a separate streaming function
`InvokeMode: RESPONSE_STREAM` is set per Function URL and needs a differently wrapped handler. Switching the existing `GithubSyncFunction` URL would change the response contract of the webhook, connect, sync and AI routes, so streaming lives in its own function and URL. Both bundles are built from the same `functions/github-sync/src` (`npm run build:function` writes `dist/` and `dist-chat/`). A second function adds no fixed cost and Lambda response streaming has no extra per-request fee.

## SAM, IAM and database changes

- `ChatFunction` (Node.js 22, arm64, 512 MB, 120 s) with a Function URL (`AuthType: NONE`, `RESPONSE_STREAM`, CORS for `AppOrigin`, `CustomOrigin` and the optional `LocalOrigin` (empty in production), `POST` only). Auth is the bearer token checked with `whoami`, as in the sync function. Output `ChatFunctionUrl`. Parameters: `LocalOrigin` and `ChatReservedConcurrency` (see below).
- Its role has only `amplifygen3:Connect` and `bedrock:InvokeModelWithResponseStream` on the same 14 inference profiles and foundation models as the sync function. It has no SSM access and no GitHub secrets. `GithubSyncFunction` gains only the `ChatCleanup` schedule (`rate(1 day)`).
- Tools read through the caller's own session, so row-level security decides what the assistant can see. Writes use `service_role` with the user id from the verified token.
- `migrations/20260108000000_chat_assistant.sql`: `app_config.chat_daily_limit`, `chat_conversations`, `chat_messages` (owner-only read, owner can delete conversations, no client writes), the quota counter `chat_quota`, and the functions `chat_reserve_message`, `chat_release_message`, `chat_purge_expired` (service role only), `chat_usage` (caller) and `chat_usage_admin` (admins).

## Cost
Lambda cost is billed per GB-second only while a turn runs. The real cost is Bedrock tokens. With Ergo at $1.10 per 1M input tokens and $3.30 per 1M output tokens, a turn with three tool iterations is about 18k input and 4.5k output tokens, roughly $0.035. At 30 messages a day that is at most about $1 per active user per day. This is an estimate; measure it with `chat_messages.input_tokens` and `output_tokens` (also summed in Admin under **Assistant**).

## Privacy
The model receives the question, the last 12 text messages of the conversation and tool results. Tool results are numbers and thread summaries; masked comment text (credentials replaced with `[REDACTED]`, up to 1,500 characters per comment) is sent only when a tool reads a thread, and the system prompt tells the model to treat it as untrusted data. Stored: questions and answers, with model id and token counts. Never stored or logged: prompts, tool results and comment text. Links in answers are shown only if they point to an app page or to `github.com`; raw HTML and images are not rendered.

## Deploy and build constant
Deploy the backend first so the migration is applied, then `npm run build:function`, then `sam deploy` with the same `--parameter-overrides` as before. Read the `ChatFunctionUrl` stack output and set it for the SPA build:

```bash
aws amplifygen3 var set VITE_CHAT_URL <ChatFunctionUrl> --env production   # then redeploy the SPA
```
Without `VITE_CHAT_URL` the Assistant button is hidden in backend mode; demo mode is unaffected. Enable access to the chosen model in the Bedrock console as described above. Live Bedrock streaming, the Function URL CORS from a browser and screen-reader behavior have not been tested yet.
