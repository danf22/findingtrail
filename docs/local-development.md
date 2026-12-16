# Local development

Scripts, demo mode and running the real backend locally.

## Scripts

| Command | What it does |
| --- | --- |
| `npm install` | Installs dependencies (Node >= 22.12, see `.nvmrc`) |
| `npm run dev` | Vite dev server |
| `npm test` | Vitest tests |
| `npm run typecheck` | Type-checks `src`, `packages` and `scripts` |
| `npm run build` | Type-checks and produces `dist/` |
| `npm run perf` | Measures the listing with 50,000+ synthetic comments (see [docs/performance.md](performance.md)) |
| `npx tsx scripts/gen-seed.ts > seed.sql` | Regenerates `seed.sql` from the synthetic dataset. Run it and commit the result whenever the demo dataset changes. |

## Demo mode

`npm run dev` with no `AMPLIFY_BACKEND_*` variables opens the app in demo mode: synthetic data in memory (6 repos including 2 synthetic GitLab projects, 88 PRs and merge requests, about 450 threads), no sign-in, and a "Demo mode: synthetic data" banner. To force it when a backend is configured, set `VITE_DATA_MODE=demo`. `npm run build && npx vite preview` serves the production bundle locally. Use the sun/moon button in the top bar to switch between the light and dark themes.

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
