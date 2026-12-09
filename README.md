# FindingTrail

FindingTrail tracks every security finding that scanners post on pull requests and what developers answered. Web app for the AWS "Amplify Your Ideas" hackathon (category `#workplace-efficiency`). It collects the comments that security scanner bots leave on GitHub pull requests, groups them into threads with the developers' replies, classifies them by tool, finding type and severity, and shows resolution and response metrics. The UI is in English.

Formerly "Aikido PR Insights"; see [Names kept until after the hackathon](#names-kept-until-after-the-hackathon).

## Supported tools
| Tool | Status | What is parsed | Verified against |
| --- | --- | --- | --- |
| Aikido | Verified | Inline findings (type, severity) and conversation comments | The original target of the app |
| Wiz Code | Verified | Inline findings and the summary comment; bot logins are per tenant, so set the login pattern in Admin | wiz-demo/sorcery-solutions-frontend, m0n7i-Labs/insecure-java-app, mrichardson-wiz/juice-shop, Andrew-Klaas/juice-shop, sunnyg-ux/Vulnerabilities, aluiziod/juice-shop-test-sast, maheshwarigithub/testmahijuiceshop |
| Snyk | Verified | Summary comment only, with counts per engine | kt-npm-modules/svelte-adapter-azure-swa, Astainba/juice-shop, AfikApprisk/juiceshop15.3.0, didik-snyk/juice-shop-16, GoogleChrome/lighthouse |
| SonarQube Cloud | Verified | Quality Gate summary only | timothe/demo-java-security, ansible/ansible-ui, plus private repositories |
| Dependabot | **Unverified** | Rule-based only: no severity or CVE text was observed in its comments. Off by default | Aikido-demo-apps/vulnerable-demo-app-1 |

Only the comment formats observed in those repositories are parsed. Summary comments from Snyk, SonarQube Cloud and Wiz carry counts, not individual findings.

### How tools are handled
- **Tool filter**: the explorer filter bar and the URL carry a `tool` filter. The dashboard has a "By tool" panel.
- **CSV**: the export has a `tool` column.
- **Threading**: an inline thread is rooted at a scanner comment and belongs to that tool. There is one conversation thread per PR and tool. A comment from a non-bot author goes to the latest preceding tool thread (a comment can belong to only one thread). Thread ids are `repo#pr:inline:<rootId>`, plus `repo#pr:conversation` for Aikido (so existing ids stay valid) or `repo#pr:conversation:<tool>` for the other tools.
- **`scan_passed`**: summaries that report a passing scan get the type `scan_passed`. Like `zen_update`, it is excluded from findings.
- **Admin**: Settings has a Scanner tools table to enable or disable each tool and edit its bot login pattern.
- **Stored values**: the role value `aikido` and `resolved_by_kind = 'aikido'` are kept as the generic "scanner bot" value (no data migration). The UI shows the tool name.

Live URL: https://aikido-review-tracker.amplify.app (sign-in requires an account created by an admin, see [Pending decision](#pending-decision-judge-access)).

## Features
- Multi-tool: Aikido, Wiz Code, Snyk, SonarQube Cloud and Dependabot (see [Supported tools](#supported-tools)).

- Thread explorer with filters: repo, date range, finding type, severity, resolved or not, with or without a developer reply, PR author, PR state, free text.
- Thread detail: chronological conversation, sanitized Markdown, links to the comment and the PR on GitHub, credential masking.
- Metrics dashboard: findings by type, severity and repo, weekly trend, reply and resolution rates, median time to first reply and to resolution, open backlog, merged PRs with open findings. Every metric drills down into the explorer.
- CSV export of the active filters (UTF-8 with BOM, formula neutralization, credential masking). The audit row is written before the file is produced.
- Sign-in with email and password plus mandatory TOTP (authenticator app) and backup codes; roles `admin` and `viewer`.
- Light and dark themes with a persisted toggle.
- Demo mode with synthetic data and no sign-in.

## Architecture

- Frontend: React 19 + Vite + TypeScript single-page app on Amplify Hosting.
- Backend: the new AWS Amplify backend (`aws amplifygen3`): PostgreSQL 17, a PostgREST-style data API (`<url>/rest/<table>`) and Better Auth with the `twoFactor` plugin (`<url>/auth`). It is defined by `amplify.jsonc`, `migrations/*.sql` (tables, grants, row-level security) and `seed.sql`.
- Data access: `src/data` has a swappable `DataSource` (in-memory demo source or the PostgREST source). The app calls the backend with `@aws-amplifygen3/backend-client-js`; the URL and publishable key are inlined at build time from `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, which each deployment sets.
- Pure domain logic: `packages/domain` (parser, threads, masking, filters, metrics, CSV) with no AWS dependencies and Vitest tests.
- Authorization: signed-in users read all tables through RLS (`private.can_read()`); admins are the rows of `public.admins`; nothing is granted to `anon`. Sign-up is closed (`disableSignUp`), so an admin creates every user.
- Spec: `.kiro/specs/aikido-pr-insights/` (requirements, design, tasks; written in Spanish).

### Known limitation: MFA is enforced in the client

Better Auth's two-factor is opt-in per user, and this environment found no setting that requires it. The backend also does not expose the two-factor flag to SQL (`permission denied for column twoFactorEnabled` on `auth."user"`) and the session JWT has no MFA claim. So MFA is enforced by the app: after sign-in the user must pass a TOTP or backup-code challenge, and a user without two-factor is blocked on an enrollment screen. The Data API alone does not stop a signed-in user whose two-factor is disabled; this was confirmed locally. Mitigations: sign-up is closed and only admin-created users exist. The setting lives in `src/config/auth.ts` (`MFA_POLICY`).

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

Notes: `local reset --yes` does not drop the `private` schema, so a replay fails with `is_admin already exists`; use `aws amplifygen3 local destroy --yes` and then `local run` for a clean start. Do not run `local init` or `local backend add`: they rewrite `amplify.jsonc`.

What was validated with `local run`: `amplify.jsonc` accepted, the seven migrations applied (including `20260104000000_multi_tool.sql`, which adds `threads.tool` and `app_config.tools`), `local backend seed` run twice with unchanged counts, `db lint --level error` returned no findings, anonymous requests got 401, a signed-in non-admin read the data but not `audit_log`, `whoami` and `log_export` worked, and the SDK flow sign-in, `twoFactor.enable`, `verifyTotp` and a TOTP challenge worked from a Node script. What was **not** validated: the React screens in a real browser against a backend, `verifyBackupCode` against a real backend, lockout and rate-limit messages, and anything on a deployed backend.

## Deploy

The existing Amplify app `aikido-review-tracker` was created without a backend. These commands change AWS resources, so run them yourself with an IAM identity for account `524419233997`:

```bash
export AWS_REGION=us-east-1

# 1. Do not run preview deployments for pull requests from forks
aws amplifygen3 env edit --app aikido-review-tracker --env preview --deploy-on-fork-pull-request disable

# 2. Create the backend for the existing app (either command)
aws amplifygen3 app edit --app aikido-review-tracker --backend add
# or:
aws amplifygen3 deploy --env preview

# 3. Deploy production
aws amplifygen3 deploy --env production
```

Check the exact flags with `aws amplifygen3 <subcommand> help`; none of the commands above were run or validated here.

Console build settings (the console settings are used, not an `amplify.yml`): install `npm install --no-audit --no-fund`, build `npm run build`, output directory `dist`. `amplify.jsonc` carries the same values. The SDK requires Node >= 22.12; if the default build image has an older Node, set the version in the console.

The free plan pauses an unused backend after 7 days; resume it with `aws amplifygen3 backend resume` (check `aws amplifygen3 backend resume help` for the flags).

## GitHub sync
The admin connects the app to GitHub through a read-only GitHub App, then chooses in the **Admin** screen which repositories to track. Nothing is read from a repository until it is included. Demo data keeps working: the seeded repos are marked `source='demo'`, are shown by default, and are hidden with the **Show demo data** switch once real data exists.

Architecture: the SPA calls the `github-sync` Lambda (`functions/github-sync`, deployed with SAM, Function URL) with the signed-in user's token. The Lambda checks `whoami().is_admin`, then talks to GitHub as the App and writes to the backend as `service_role`. GitHub webhooks hit the same URL at `/webhook` and are authenticated only by the `X-Hub-Signature-256` HMAC. A scheduled run (`rate(6 hours)`) reconciles included repos. Amplify has no documented way to give a backend secret to a SAM Lambda, so the three App secrets live in SSM Parameter Store as SecureString parameters (standard tier, no fixed monthly cost; do not use Secrets Manager). `aws amplifygen3 var set --secret` does not apply to them. See `.kiro/specs/aikido-pr-insights/design.md` section 13.

### 1. Create the GitHub App
In GitHub, go to Settings > Developer settings > GitHub Apps > New GitHub App (use the organization's settings if the repos belong to an organization):
- GitHub App name: for example `FindingTrail <your-org>` (an existing app may keep its old name and slug). The URL slug (`github.com/apps/<slug>`) becomes `GithubAppSlug` below.
- Homepage URL: `https://aikido-review-tracker.amplify.app`
- Callback URL: leave empty. Expire user authorization tokens and Request user authorization: off.
- Setup URL: `https://aikido-review-tracker.amplify.app/` (the site root, not a `#/` route). Enable **Redirect on update**. The app detects `installation_id` in the query string on load and moves to `#/admin`.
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
aws amplifygen3 deploy --env production                 # backend and migrations
aws amplifygen3 backend info --env production           # BackendUrl, PublishableKey, BranchArn
npm run build:function                                  # bundles functions/github-sync/dist/index.mjs
sam deploy --template-file functions/template.yaml --stack-name aikido-github-sync --capabilities CAPABILITY_IAM \
  --parameter-overrides BackendUrl=<url> PublishableKey=<key> BranchArn=<arn> GithubAppSlug=<slug>
aws amplifygen3 var set VITE_GITHUB_SYNC_URL <FunctionUrl> --env production   # FunctionUrl is a stack output
aws amplifygen3 deploy --env production                 # rebuild the SPA so it knows the Function URL
```
Then set the GitHub App webhook URL to `<FunctionUrl>webhook`. Check exact flags with `aws amplifygen3 <subcommand> help`; none of these commands were run here. If the backend was paused (free plan, 7 days idle), resume it with `aws amplifygen3 backend resume` before using Admin.

### 4. Use it
Sign in as an admin, open **Admin**, press **Connect GitHub**, install the App on the account and return to the app. Press **Sync repository list**, tick the repositories to track, then **Run backfill**. Repos the App can no longer see show "No access" and cannot be included. Under Settings, the **Scanner tools** table lets you enable or disable each tool (Aikido, Snyk, Wiz Code, SonarQube Cloud, Dependabot) and edit its bot login pattern (a regular expression). Dependabot is marked Unverified and is off by default. Parser rules stay per tool in the stored config (`app_config.tools`) and are not edited in the UI. Without `VITE_GITHUB_SYNC_URL` the Connect button is disabled and the rest of the app, including demo data, is unaffected. A backfill that runs out of time stops with a "paused" message; run it again to continue.

### Multi-tool migration and production backfill
`migrations/20260104000000_multi_tool.sql` adds `threads.tool` (`not null default 'aikido'`) and `app_config.tools` (jsonb; null means the code defaults, and the legacy `bot_pattern` and `parser_rules` still feed the Aikido tool). The column default already tags every existing production row as `aikido`, so no data migration is needed. To re-derive threads for other tools from comments already stored, run a backfill from the Admin screen.
## Names kept until after the hackathon
These identifiers still use the old product name and are intentionally unchanged, so nothing deployed breaks. Do not rename them before the hackathon ends:
- Amplify app name and URL: `aikido-review-tracker` / https://aikido-review-tracker.amplify.app
- GitHub App slug (the `GithubAppSlug` parameter)
- SSM parameter prefix `/aikido-pr-insights/production/github`
- The browser localStorage key
- The GitHub repository name and the local directory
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

The last query confirms that `twoFactorEnabled` exists on `auth."user"`. The app reads that flag from the sign-in response and `getSession()`, not from SQL. No database function depends on it (an earlier `private.mfa_ok()` gate was dropped because SQL cannot read the column). Then sign in to https://aikido-review-tracker.amplify.app with an admin user, complete TOTP enrollment, and open the explorer, a thread, the dashboard and the CSV export; the export should add a row visible to admins in `audit_log`.

## Unverified

Not run in this environment: any deploy, sign-in and MFA in a browser against a real or local backend, seed on a deployed database, the public URL smoke test, dark theme and 360 px layouts in a real browser, and the commands in the Deploy, Create users, Seed and Verify sections. The GitHub sync (see "GitHub sync") ran only against mocked GitHub responses and the local backend: no real GitHub App, SigV4 writes to a deployed backend, SAM deploy, Function URL CORS, real bot login or browser run of the Admin screen with TOTP was done.

## Pending decision: judge access

Judges need to sign in, but MFA is mandatory. Options:

- (a) Publish a demo user, password and TOTP secret (or backup codes) in the submission.
- (b) A demo account without MFA while all other accounts require it.
- (c) Let judges self-register and set up MFA (needs `emailAndPassword.disableSignUp` set to `false` in `amplify.jsonc`).

Until this is decided, MFA stays mandatory and sign-up stays closed. The single config point is `src/config/auth.ts`, together with `private.can_read()` in `migrations/20260101000100_admins_and_read_gate.sql` (change it in a new migration, never edit an applied one).
