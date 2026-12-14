# Bedrock AI analysis

Classification of developer replies, per-tool insight reports and the guardrail.

The sync Lambda calls Amazon Bedrock (Converse API) to classify developer replies and to write per-tool insight reports. Reading results needs no Lambda: viewers and admins read `ai_runs` and `reply_classifications` through the backend (RLS `private.can_read()`). Only admins can start runs, change settings or correct a label.

## Routes
All routes are `POST` on the Function URL, require the signed-in user's bearer token and pass the admin check (`whoami`).

| Route | Body | Result |
| --- | --- | --- |
| `/ai/test` | `{modelId?}` | One small call to the chosen model: `{modelId, latencyMs, inputTokens, outputTokens}` |
| `/ai/classify` | `{}` | Labels threads with new or changed developer replies, up to 150 threads per call in batches of 15: `{runId, status, stats:{classified, skipped, remaining}}`. `status` is `partial` when threads remain; run it again. |
| `/ai/insights` | `{repo?, from?, to?}` | Builds the per-tool report: `{runId, status}` |

Errors return a generic `{error}` code: 400 `invalid_request` or `no_data`, 409 `run_in_progress`, 424 `model_access_denied`, 429 `throttled`, 502 `invalid_model_output` or `model_error`, 503 `ai_unavailable`.
The scheduled task is the EventBridge Scheduler event `{"source":"aws.scheduler","task":"insights"}` (SAM event `Analysis`). It runs classify and then insights only when `app_config.ai_schedule_enabled` is true; otherwise it returns `{skipped:true}`. The existing 6-hour reconcile event has no `task` and is unchanged.

## SAM parameter
`AnalysisScheduleExpression` (default `rate(7 days)`) sets when the scheduled analysis fires. The schedule exists after deploy, but it does nothing until an admin turns on **Scheduled analysis** in Admin, so no redeploy is needed to enable or disable it.

## IAM statements added to the Lambda role
Both are `bedrock:InvokeModel` (see `functions/template.yaml`):
1. On `arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:inference-profile/<profile id>` for each of the 14 allow-listed `us.*` profiles (Amazon Ergo 1.0, Claude Haiku/Sonnet/Opus and Nova models listed in `packages/domain/src/ai/models.ts`).
2. On `arn:${AWS::Partition}:bedrock:*::foundation-model/<model id>` for the same models, with the condition `ArnLike bedrock:InferenceProfileArn = arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:inference-profile/*`. The Region wildcard is needed because cross-Region profiles run the model in another Region (Ergo from us-east-1 runs in us-east-2); the condition limits it to calls made through this account's profiles.
A test (`functions/github-sync/src/template.test.ts`) fails if a model in the allow-list is missing from the template.

## Database
`migrations/20260105000000_ai_insights.sql` adds:

- `app_config.ai_model_id` (text), `app_config.ai_max_tokens` (integer, 256 to 16000) and `app_config.ai_schedule_enabled` (boolean, default false). Admins already have update on `app_config`. The Lambda uses `ai_model_id` only if it is in the allow-list, otherwise the default.
- `ai_runs`: one row per run (kind, trigger, model, status, token counts, latency, error code, report, stats). It never stores prompts or comment bodies.
- `reply_classifications`: one row per thread (label, confidence, source `ai` or `admin`, original `ai_label`, `input_hash`, who corrected and when).
- `public.correct_classification(p_thread_id, p_label)`: admin-only security definer function used by the correction select.

## Enable model access
Before the first run, enable access to each model you plan to use in the Amazon Bedrock console (Model access) in `us-east-1` and in the other Regions of the `us.` profile. For the default Amazon Ergo 1.0, cross-Region only, that means `us-east-1` and `us-east-2`. Without it, runs fail with `model_access_denied` (HTTP 424). Use **Test model** in Admin to check a model before generating anything.

## Cost notes

- Every run records its `input_tokens` and `output_tokens` in `ai_runs`, so cost can be estimated from the table.
- `maxTokens` is always set, never left to the model default. The admin value is clamped to 256 to 16000.
- Default model: Amazon Ergo 1.0 (`us.amazon.ergo-1.0`). US price is $1.10 per 1M input tokens and $3.30 per 1M output tokens, with zero data retention. It always reasons before answering and reasoning tokens count as output, so for Ergo the effective `maxTokens` is at least 8192. It is cross-Region only, so model access must cover `us-east-1` and `us-east-2`.
- Claude and Nova models are priced differently (Nova Micro and Lite are the cheapest; Opus the most expensive). Check the Amazon Bedrock pricing page before switching.
- The weekly schedule is off until an admin toggles it in Admin.

## Privacy
Comment text is masked with `maskSecrets` right before it goes into a prompt, truncated per comment, and the whole prompt is capped at about 60,000 characters. Masked comment text is sent to Amazon Bedrock. Comment bodies and prompts are never logged or stored; logs hold only the event, kind, model, status, token counts and duration. Model output is validated and rendered as plain text, and the numbers shown next to AI text are computed by the server, not by the model.

## Guardrails
Every Bedrock call from both Lambdas uses one Amazon Bedrock guardrail. IAM refuses model calls that do not carry it. No live Bedrock call has been made with it yet (see [What is not verified](#what-is-not-verified)).

### What is defined
`functions/template.yaml` creates one `AWS::Bedrock::Guardrail` and one numbered `AWS::Bedrock::GuardrailVersion`. Classic tier, English only, no cross-Region guardrail.

- **Content filters**: `PROMPT_ATTACK` on input at HIGH (output NONE, as AWS requires); `HATE` MEDIUM in and out; `INSULTS` LOW in, MEDIUM out; `SEXUAL` HIGH in and out; `VIOLENCE` LOW in, MEDIUM out; `MISCONDUCT` LOW in, MEDIUM out.
- **Denied topics**: "Exploit and malware development" (writing or weaponizing working exploits, malware, ransomware or payloads) and "Attacking third-party systems" (scanning, breaking into or disrupting systems the user does not own or may not test). Remediation, risk, metrics, audit evidence and explaining a finding stay answerable. Classic limits a topic definition to 200 characters.
- **Sensitive information**: BLOCK for AWS access key, AWS secret key, password, card number, card CVV and US SSN. ANONYMIZE for email and phone.
- **Regex layer**: PEM private key header, GitHub tokens (classic and fine-grained), AWS key ids, JWTs and Slack tokens, all BLOCK. It mirrors `maskSecrets` in `packages/domain/src/masking.ts`.
- **No word filter**: nothing in this app needs a fixed word list.
- **No contextual grounding**: the check needs the grounding source inside a `guardContent` block, and a `toolResult` block cannot carry one, so tool results cannot be a grounding source.
- **No customer-managed KMS key**: it adds a fixed monthly key cost and key policy work. The guardrail uses an AWS-owned key. Add `KmsKeyArn` to the guardrail if compliance requires it.

### Integration mode

- `guardrailConfig` is set on every `Converse` and `ConverseStream` call, with `trace` disabled. `ConverseStream` uses `streamProcessingMode: sync`. Async would deliver content before the guardrail can intervene and cannot mask PII.
- The user message, and the untrusted data block of classify and insights, are wrapped in `guardContent`. The system prompt and the JSON task instructions stay outside it.
- AWS does not evaluate `toolResult` blocks, and `toolResult` cannot carry `guardContent`. So each chat tool result goes through `ApplyGuardrail` (source INPUT, qualifier `guard_content`) before it reaches the model. Masked text replaces the result; a blocked result is replaced by a fixed "withheld" text and flagged as an error.

### Blocked handling
`stopReason` `guardrail_intervened` is also returned when text was only masked, and the trace that tells them apart is disabled. The app therefore recognizes a block by the fixed blocked messages (domain constants, also written into the template). Anything else is masking and the answer is used normally.

- **Classify**: the blocked batch is skipped and the run continues. The run records `guardrail_intervened`.
- **Insights**: the run fails with `error_code` `guardrail_intervened` (HTTP 422).
- **Chat**: the panel shows "Blocked by guardrail" in place of the answer. Text streamed before the block is replaced.
- No retries. Only counts are stored: `ai_runs.stats.guardrail` and `chat_messages.guardrail` (blocked input, blocked output, masked, policy names, tool results withheld). Comment text is never stored or logged. `GET /ai/guardrail` returns the configured id and version, shown in Admin.

### IAM enforcement

- Both function roles allow `bedrock:ApplyGuardrail` on the guardrail and deny `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` unless `bedrock:GuardrailIdentifier` equals the guardrail ARN plus the numbered version.
- Env vars `GUARDRAIL_ID` and `GUARDRAIL_VERSION` are set on both functions. They refuse to start Bedrock work (HTTP 503 `ai_unavailable`) when either is missing or the version is `DRAFT` or not numeric.
- Limitation: the IAM condition checks the guardrail identifier, not what was tagged. Input tags can bypass the input check, but the output check always applies.
- Changing policies needs a new value of the `GuardrailPolicyRevision` parameter, which publishes a new numbered version. Both roles then point at it.

### Cost
From the Amazon Bedrock pricing page examples: content filters $0.15, denied topics $0.15 and sensitive information $0.10 per 1,000 text units. One text unit is up to 1,000 characters, counted per policy. Classic and Standard tiers cost the same. A blocked prompt is charged for the guardrail only, not for the model. That is $0.40 per 1,000 units with all three policies.

- **One chat turn** (estimate): about 4 model calls, each re-checking a 500-character question (about $0.002); 3 tool results of up to 4,000 characters through `ApplyGuardrail` (about $0.005); a 2,000-character answer (about $0.002). Roughly $0.01, next to the roughly $0.035 of model tokens above.
- **Classify and insights**: the data block is capped near 60,000 characters, which is up to 60 units, about $0.024 per call. A 150-thread classify run is ten batches, so up to about $0.24, against a measured $0.11 for the model. An insights run is about $0.024 against $0.05 for the model. The guardrail cost is comparable to the model cost. These are estimates; measure them with a real run.
- A blocked classify batch is retried on every run and billed each time.

### Deploy order
1. Apply the migration `migrations/20260109000000_chat_guardrail.sql` (backend deploy).
2. `npm run build:function`.
3. `sam deploy` with the same `--parameter-overrides` as before. The deploying principal needs `bedrock:CreateGuardrail`, `bedrock:CreateGuardrailVersion`, `bedrock:TagResource` and the matching update and delete actions.
4. Run the live test: Admin **Test model**, a classify run, an insights run, and a chat question with a fake secret and one with an exploit request.

### What is not verified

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
